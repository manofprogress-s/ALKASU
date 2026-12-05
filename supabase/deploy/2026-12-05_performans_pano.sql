-- PF-01..PF-03 / D-131: performans panoları (salt okunur RPC'ler + bayi_performans yetki anahtarı)
begin;
-- Performans panoları (D-131, PF-01..PF-05): satış performansı (yönetici + sevkiyat), bayi performansı (yönetici;
-- kişiye özel 'bayi_performans' yetkisiyle açılabilir), finansal katman (yalnızca yönetici).
-- Kaynak gelir-gider raporuyla aynı (GG-02, M-06): satır tutarı = sale_items.line_net (KDV dahil, indirim düşülmüş,
-- depozito hariç), iptal satış sayılmaz, iade İADE TARİHİNDE eksi yazılır (tutar refund_amount, miktar base_qty,
-- maliyet orijinal satış maliyeti). Maliyet satış anındaki ağırlıklı ortalama (sale_item_costs, F-04/M-04).
-- Miktar ürünün temel biriminde (B-03); birimler istemcide ayrı tutulur. Dönem: Europe/Istanbul yerel günü.

-- 1) Bayi performansı kişiye özel yetkisi (geçici kapatma/açma Ayarlar → Kullanıcılar'dan)
alter table public.member_grants drop constraint if exists member_grants_grant_key_check;
alter table public.member_grants add constraint member_grants_grant_key_check
  check (grant_key in ('stok', 'gecmis_kayit', 'siparis_duzeltme', 'bayi_tum_musteri', 'bayi_performans'));

create or replace function public.set_member_dealer_perf(p_membership uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare m record;
begin
  select * into m from public.memberships where id = p_membership;
  if m.id is null then raise exception 'Kullanıcı bulunamadı'; end if;
  perform app.require_role(m.business_id, 'yonetici');
  if m.role not in ('satis', 'sevkiyat', 'depo') then raise exception 'Bu yetki yalnızca personele verilebilir'; end if;
  if p_on then
    insert into public.member_grants(membership_id, business_id, grant_key, valid_until)
    values (m.id, m.business_id, 'bayi_performans', 'infinity') on conflict (membership_id, grant_key) do update set valid_until = 'infinity';
  else
    delete from public.member_grants where membership_id = m.id and grant_key = 'bayi_performans';
  end if;
  perform app.audit(m.business_id, 'yetki_bayi_performans', 'memberships', m.id::text, null, jsonb_build_object('on', p_on));
end $$;

-- 2) Ekranlara erişim: aynı kural arayüzde (roles.ts) ve burada
create or replace function app.can_dealer_perf(p_business uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(app.role_in(p_business) = 'yonetici', false) or coalesce(app.has_grant(p_business, 'bayi_performans'), false)
$$;

create or replace function app.perf_guard(p_business uuid, p_from timestamptz, p_to timestamptz, p_bucket text, p_scope text) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_scope = 'bayi' then
    if auth.uid() is null or not app.can_dealer_perf(p_business) then
      raise exception 'Bu işlem için yetkiniz yok' using errcode = '42501';
    end if;
  elsif p_scope = 'all' then
    perform app.require_role(p_business, 'yonetici', 'sevkiyat');
  else
    raise exception 'Geçersiz kapsam';
  end if;
  if p_bucket not in ('day', 'week', 'month') then raise exception 'Geçersiz dönem'; end if;
  if p_to <= p_from or p_to - p_from > interval '400 days' then raise exception 'Geçersiz tarih aralığı'; end if;
end $$;

-- 3) Miktar ve ciro (maliyet yok): grup, marka, ürün, birim; bayi kapsamında bayi bazında
create or replace function public.sales_performance(
  p_business uuid, p_from timestamptz, p_to timestamptz, p_bucket text, p_scope text default 'all')
returns table(bucket date, dealer_id uuid, grp text, brand text, product_id uuid, product text, unit text, qty bigint, revenue numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.perf_guard(p_business, p_from, p_to, p_bucket, p_scope);
  return query
  with lines as (
    select s.sold_at as at, s.customer_id, si.product_id, si.base_qty::bigint as q, si.line_net as amount
      from public.sales s join public.sale_items si on si.sale_id = s.id
     where s.business_id = p_business and s.status = 'tamamlandi' and s.sold_at >= p_from and s.sold_at < p_to
    union all
    select r.created_at, s.customer_id, ri.product_id, -ri.base_qty::bigint, -ri.refund_amount
      from public.returns r join public.return_items ri on ri.return_id = r.id join public.sales s on s.id = r.sale_id
     where r.business_id = p_business and r.created_at >= p_from and r.created_at < p_to)
  select date_trunc(p_bucket, l.at at time zone 'Europe/Istanbul')::date,
         case when p_scope = 'bayi' then l.customer_id end,
         coalesce(g.grp, 'diger'), coalesce(b.name, 'Markasız'), p.id, p.name, p.base_unit_name,
         sum(l.q)::bigint, sum(l.amount)::numeric(14, 2)
    from lines l
    join public.products p on p.id = l.product_id
    left join public.brands b on b.id = p.brand_id
    left join public.sales_groups g on g.business_id = p.business_id and g.category_id = p.category_id
    left join public.customers c on c.id = l.customer_id
   where p_scope = 'all' or c.channel = 'bayi'
   group by 1, 2, 3, 4, 5, 6, 7;
end $$;

-- 4) Finansal katman (yalnızca yönetici): ciro, satılan malın maliyeti, maliyeti eksik satırlar
create or replace function public.sales_profit(
  p_business uuid, p_from timestamptz, p_to timestamptz, p_bucket text, p_scope text default 'all')
returns table(bucket date, dealer_id uuid, grp text, revenue numeric, cogs numeric, missing_lines bigint, missing_products text[])
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.perf_guard(p_business, p_from, p_to, p_bucket, p_scope);
  perform app.require_role(p_business, 'yonetici');
  return query
  with lines as (
    select s.sold_at as at, s.customer_id, si.product_id, si.line_net as amount, coalesce(c.total_cost, 0) as cost,
           (c.sale_item_id is null or not c.has_cost) as missing
      from public.sales s join public.sale_items si on si.sale_id = s.id
      left join public.sale_item_costs c on c.sale_item_id = si.id
     where s.business_id = p_business and s.status = 'tamamlandi' and s.sold_at >= p_from and s.sold_at < p_to
    union all
    select r.created_at, s.customer_id, ri.product_id, -ri.refund_amount, -coalesce(rc.total_cost, 0), false
      from public.returns r join public.return_items ri on ri.return_id = r.id join public.sales s on s.id = r.sale_id
      left join public.return_item_costs rc on rc.return_item_id = ri.id
     where r.business_id = p_business and r.created_at >= p_from and r.created_at < p_to)
  select date_trunc(p_bucket, l.at at time zone 'Europe/Istanbul')::date,
         case when p_scope = 'bayi' then l.customer_id end,
         coalesce(g.grp, 'diger'),
         sum(l.amount)::numeric(14, 2), sum(l.cost)::numeric(14, 2),
         count(*) filter (where l.missing),
         coalesce(array_agg(distinct p.name) filter (where l.missing), '{}')
    from lines l
    join public.products p on p.id = l.product_id
    left join public.sales_groups g on g.business_id = p.business_id and g.category_id = p.category_id
    left join public.customers cu on cu.id = l.customer_id
   where p_scope = 'all' or cu.channel = 'bayi'
   group by 1, 2, 3;
end $$;

-- 5) Karşılaştırma için: kayıtların başladığı an (önceki dönem verisi eksikse yüzde gösterilmez)
create or replace function public.sales_performance_meta(p_business uuid, p_scope text default 'all') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.perf_guard(p_business, now() - interval '1 day', now(), 'day', p_scope);
  return jsonb_build_object(
    'first_at', (select min(s.sold_at) from public.sales s left join public.customers c on c.id = s.customer_id
                  where s.business_id = p_business and s.status = 'tamamlandi' and (p_scope = 'all' or c.channel = 'bayi')),
    'dealer_share_rule', false);   -- bayi kâr payı için kayıtlı anlaşma/kural yok (uydurulmaz)
end $$;

-- 6) Bayi performansı eski RPC'leri: yalnızca yönetici veya kişiye özel yetki (sevkiyat/satış rolüne kapandı)
create or replace function app.require_dealer_perf(p_business uuid) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not app.can_dealer_perf(p_business) then
    raise exception 'Bu işlem için yetkiniz yok' using errcode = '42501';
  end if;
end $$;

CREATE OR REPLACE FUNCTION public.dealer_performance(p_business uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_bucket text, p_measure text, p_dealer uuid DEFAULT NULL::uuid)
 RETURNS TABLE(dealer_id uuid, bucket date, grp text, unit text, qty bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform app.require_dealer_perf(p_business);   -- D-131: yönetici veya 'bayi_performans' yetkisi
  if p_bucket not in ('day', 'week', 'month') or p_measure not in ('alim', 'teslimat') then
    raise exception 'Geçersiz dönem veya ölçü';
  end if;
  if p_to <= p_from or p_to - p_from > interval '400 days' then raise exception 'Geçersiz tarih aralığı'; end if;
  if p_measure = 'alim' then
    return query
      select s.customer_id, date_trunc(p_bucket, s.sold_at at time zone 'Europe/Istanbul')::date, g.grp, p.base_unit_name,
             sum(si.base_qty - coalesce((select sum(ri.base_qty) from public.return_items ri where ri.sale_item_id = si.id), 0))::bigint
        from public.sales s
        join public.customers c on c.id = s.customer_id and c.channel = 'bayi'
        join public.sale_items si on si.sale_id = s.id
        join public.products p on p.id = si.product_id and not p.is_container
        join public.sales_groups g on g.business_id = s.business_id and g.category_id = p.category_id
       where s.business_id = p_business and s.status = 'tamamlandi'
         and s.sold_at >= p_from and s.sold_at < p_to
         and (p_dealer is null or s.customer_id = p_dealer)
       group by 1, 2, 3, 4;
  else
    return query
      select o.dealer_customer_id, date_trunc(p_bucket, o.delivered_at at time zone 'Europe/Istanbul')::date, g.grp, p.base_unit_name,
             sum(oi.qty * u.factor)::bigint
        from public.orders o
        join public.order_items oi on oi.order_id = o.id
        join public.product_units u on u.id = oi.unit_id
        join public.products p on p.id = oi.product_id and not p.is_container
        join public.sales_groups g on g.business_id = o.business_id and g.category_id = p.category_id
       where o.business_id = p_business and o.status = 'teslim_edildi' and o.dealer_customer_id is not null
         and o.delivered_at >= p_from and o.delivered_at < p_to
         and (p_dealer is null or o.dealer_customer_id = p_dealer)
       group by 1, 2, 3, 4;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.dealer_performance_notes(p_business uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_measure text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v jsonb;
begin
  perform app.require_dealer_perf(p_business);   -- D-131: yönetici veya 'bayi_performans' yetkisi
  if p_measure = 'alim' then
    select jsonb_build_object(
      'first_at', (select min(s.sold_at) from public.sales s join public.customers c on c.id = s.customer_id and c.channel = 'bayi'
                    where s.business_id = p_business and s.status = 'tamamlandi'),
      -- Gruba girmeyen ürün satırları (kategori bazında): bilerek hariç tutulanlar görünür kalsın
      'excluded', coalesce((select jsonb_agg(jsonb_build_object('category', x.cat, 'lines', x.n) order by x.n desc) from (
         select coalesce(cg.name, 'Kategorisiz') cat, count(*) n
           from public.sales s join public.customers c on c.id = s.customer_id and c.channel = 'bayi'
           join public.sale_items si on si.sale_id = s.id join public.products p on p.id = si.product_id
           left join public.categories cg on cg.id = p.category_id
           left join public.sales_groups g on g.business_id = s.business_id and g.category_id = p.category_id
          where s.business_id = p_business and s.status = 'tamamlandi' and s.sold_at >= p_from and s.sold_at < p_to
            and (g.grp is null or p.is_container)
          group by 1) x), '[]'::jsonb),
      'unassigned', 0,
      'cancelled', (select count(*) from public.sales s join public.customers c on c.id = s.customer_id and c.channel = 'bayi'
                     where s.business_id = p_business and s.status <> 'tamamlandi' and s.sold_at >= p_from and s.sold_at < p_to))
    into v;
  else
    select jsonb_build_object(
      'first_at', (select min(o.delivered_at) from public.orders o
                    where o.business_id = p_business and o.status = 'teslim_edildi' and o.dealer_customer_id is not null),
      'excluded', coalesce((select jsonb_agg(jsonb_build_object('category', x.cat, 'lines', x.n) order by x.n desc) from (
         select coalesce(cg.name, 'Kategorisiz') cat, count(*) n
           from public.orders o join public.order_items oi on oi.order_id = o.id join public.products p on p.id = oi.product_id
           left join public.categories cg on cg.id = p.category_id
           left join public.sales_groups g on g.business_id = o.business_id and g.category_id = p.category_id
          where o.business_id = p_business and o.status = 'teslim_edildi' and o.dealer_customer_id is not null
            and o.delivered_at >= p_from and o.delivered_at < p_to and (g.grp is null or p.is_container)
          group by 1) x), '[]'::jsonb),
      -- Bayi kaynaklı (bayinin girdiği / bayi adına) ama bayiye bağlı olmadan teslim edilmiş siparişler: hiçbir bayiye yazılmaz
      'unassigned', (select count(*) from public.orders o
                      where o.business_id = p_business and o.status = 'teslim_edildi' and o.dealer_customer_id is null
                        and o.source in ('bayi', 'bayi_adina') and o.delivered_at >= p_from and o.delivered_at < p_to),
      'cancelled', (select count(*) from public.orders o
                     where o.business_id = p_business and o.status = 'iptal' and o.dealer_customer_id is not null
                       and o.cancelled_at >= p_from and o.cancelled_at < p_to))
    into v;
  end if;
  return v;
end $function$;

select app.apply_grants();
select 'SONUC: fn=' || (select count(*) from pg_proc where proname in ('sales_performance', 'sales_profit', 'sales_performance_meta', 'set_member_dealer_perf') and pronamespace = 'public'::regnamespace)
    || ' bayi_perf_yetkisi=' || (select count(*) from public.member_grants where grant_key = 'bayi_performans');
commit;
