-- R-08/D-130: bayi performansı (grup eşleştirme tablosu + miktar RPC'leri; salt okunur raporlama)
begin;
-- Bayi performansı (D-130, R-08): bayi bazında, ürün grubuna göre MİKTAR (tutar yok).
-- Ürün grubu merkezi eşleştirme tablosundan gelir: kategori → grup (damacana / pet / soda). Eşleşmeyen
-- kategoriler (boş kap, tüp, pompa, sarf/sebil parçası, meşrubat) sayılmaz; depozito ayrı tabloda olduğu için
-- zaten dahil değildir. Miktar temel birimdedir (B-01..B-03: miktar × birim çarpanı); birimler karıştırılmaz.
-- İki ölçü:
--   alim     = bayinin bizden alımı: kanalı 'bayi' olan müşteriye tamamlanmış satış (iptal hariç), iade düşülür,
--              tarih = satış anı (sold_at)
--   teslimat = bayinin son müşteriye teslimatı (O-09/O-14): bayiye verilmiş ve 'teslim_edildi' sipariş,
--              tarih = teslim anı (delivered_at); açık, onay bekleyen ve iptal siparişler sayılmaz
-- Dönemler Europe/Istanbul yerel gününe göre (gün sınırında kayıt yanlış güne düşmez).
-- Yetki: yönetici, satış, sevkiyat (sipariş onay/atama yapan personel). Bu kişiler bayinin cari ekstresinde
-- bu satışları zaten görür; burada yalnızca toplam miktar döner. Bayi ve müşteri hesapları çağıramaz.

create table if not exists public.sales_groups (
  business_id uuid not null references public.businesses(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  grp text not null check (grp in ('damacana', 'pet', 'soda')),
  primary key (business_id, category_id)
);
alter table public.sales_groups enable row level security;
drop policy if exists sales_groups_select on public.sales_groups;
create policy sales_groups_select on public.sales_groups for select using (
  business_id in (select unnest(app.role_businesses(array['yonetici', 'satis', 'sevkiyat']::member_role[]))));
drop policy if exists sales_groups_write on public.sales_groups;
create policy sales_groups_write on public.sales_groups for all using (
  business_id in (select unnest(app.role_businesses(array['yonetici']::member_role[]))))
  with check (business_id in (select unnest(app.role_businesses(array['yonetici']::member_role[]))));

-- Mevcut kategori kuralı: Damacana → damacana, Su → PET su, Maden suyu → soda (B-22'de "sade soda" = maden suyu)
insert into public.sales_groups(business_id, category_id, grp)
select c.business_id, c.id, case lower(c.name) when 'damacana' then 'damacana' when 'su' then 'pet' else 'soda' end
  from public.categories c where lower(c.name) in ('damacana', 'su', 'maden suyu')
on conflict do nothing;

create or replace function public.dealer_performance(
  p_business uuid, p_from timestamptz, p_to timestamptz, p_bucket text, p_measure text, p_dealer uuid default null)
returns table(dealer_id uuid, bucket date, grp text, unit text, qty bigint)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.require_role(p_business, 'yonetici', 'satis', 'sevkiyat');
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
end $$;

-- Ekranda ayrıca gösterilen durumlar: sayılmayan / atanmamış kayıtlar ve verinin başladığı gün
create or replace function public.dealer_performance_notes(p_business uuid, p_from timestamptz, p_to timestamptz, p_measure text)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v jsonb;
begin
  perform app.require_role(p_business, 'yonetici', 'satis', 'sevkiyat');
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
end $$;

select app.apply_grants();
select 'SONUC: gruplar=' || (select string_agg(c.name || '→' || g.grp, ', ' order by g.grp) from public.sales_groups g join public.categories c on c.id = g.category_id)
    || ' | alim_30g=' || coalesce((select string_agg(x, ', ') from (
         select cu.code || ':' || d.grp || '/' || d.unit || '=' || sum(d.qty) x
           from public.memberships m
           cross join lateral (select set_config('request.jwt.claims', json_build_object('sub', m.user_id)::text, true)) s
           cross join lateral public.dealer_performance(m.business_id, now() - interval '30 days', now(), 'month', 'alim') d
           join public.customers cu on cu.id = d.dealer_id
          where m.username = 'eka' group by cu.code, d.grp, d.unit order by 1) y), '-');
commit;
