-- 30.11 (D-125): bayi hızlı sipariş (0057) + Sağlam Ticaret/İbrahim'e 'bayi_tum_musteri' kişisel yetkisi
begin;

-- 0057: bayi hızlı sipariş (kullanıcı 30.11, D-125, B-20..B-23)
-- • 'bayi_tum_musteri' kişisel yetkisi: bayi tüm ev/kurumsal müşterileri arar ve onlara sipariş girer (yalnızca Sağlam Ticaret/İbrahim).
-- • Yönetici bayi adına sipariş girer: orders.source = 'bayi_adina' (bayinin kendi girdiği 'bayi'); kaynak sonradan değişmez.
-- • dealer_quick_order: aynı kimlikle tekrar gönderim ve 15 dk içindeki aynı sipariş mükerrer olarak bildirilir.
-- • Sipariş kaydı ve bayinin teslim kapatması denetim kaydına yazılır.

alter table public.member_grants drop constraint if exists member_grants_grant_key_check;
alter table public.member_grants add constraint member_grants_grant_key_check
  check (grant_key in ('stok', 'gecmis_kayit', 'siparis_duzeltme', 'bayi_tum_musteri'));
alter table public.orders drop constraint if exists orders_source_check;
alter table public.orders add constraint orders_source_check check (source in ('ofis', 'online', 'bayi', 'bayi_adina'));

-- Bayi müşteri araması: ad, telefon, adres. Yetkili bayi tüm ev/kurumsal müşteriler; diğer bayi kendi müşterileri.
-- Döner: sipariş için gereken bilgiler + müşterinin son siparişlerindeki farklı teslimat adresleri.
create or replace function public.dealer_search_customers(p_business uuid, p_q text, p_limit int default 8)
returns table(id uuid, code text, name text, phone text, address text, district text, channel text, price_list text,
              brand_pref text, special_prices jsonb, addresses jsonb, match_rank int, total bigint)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_role public.member_role := app.require_role(p_business, 'yonetici', 'satis', 'bayi');
  v_me uuid := case when v_role = 'bayi' then app.my_customer(p_business) end;
  v_all boolean := v_role <> 'bayi' or app.has_grant(p_business, 'bayi_tum_musteri');
  v_k text := app.search_norm(p_q);
  v_w text[] := string_to_array(nullif(app.search_norm(p_q), ''), ' ');
  v_d text := regexp_replace(regexp_replace(coalesce(p_q, ''), '\D', '', 'g'), '^(90|0)', '');
begin
  if v_k = '' and length(v_d) < 4 then return; end if;
  return query
  with c as (
    select cu.*, app.search_norm(concat_ws(' ', cu.name, cu.code, cu.address, cu.district, cu.area)) as hay
      from public.customers cu
     where cu.business_id = p_business and cu.active and cu.channel in ('perakende', 'kurumsal')
       and (v_all or cu.owner_dealer_id = v_me)),
  m as (
    select c.*, case when c.name_norm = v_k then 0 when c.name_norm like v_k || '%' then 1 else 2 end as r
      from c
     where (v_w is not null and (select bool_and(c.hay like '%' || x || '%') from unnest(v_w) x))
        or (length(v_d) >= 4 and regexp_replace(coalesce(c.phone, ''), '\D', '', 'g') like '%' || v_d || '%')),
  t as (select m.*, count(*) over () as cnt from m order by m.r, m.name limit least(greatest(coalesce(p_limit, 8), 1), 20))
  select t.id, t.code, t.name, t.phone, t.address, t.district, t.channel::text, t.price_list::text, t.brand_pref,
         coalesce((select jsonb_object_agg(cp.unit_id, cp.price) from public.customer_prices cp where cp.customer_id = t.id), '{}'::jsonb),
         coalesce((select jsonb_agg(a.address) from (
             select o.address, max(o.created_at) as last from public.orders o
              where o.customer_id = t.id and o.address is not null and trim(o.address) <> ''
                and lower(trim(o.address)) <> lower(trim(coalesce(t.address, '')))
              group by o.address order by last desc limit 3) a), '[]'::jsonb),
         t.r, t.cnt
    from t order by t.r, t.name;
end $$;

-- Hızlı sipariş (bayi): mükerrer koruması + kendi teslimatı. Kayıt save_order kurallarıyla yapılır.
create or replace function public.dealer_quick_order(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_role public.member_role := app.require_role(p_business, 'bayi');
  v_me uuid := app.my_customer(p_business);
  o public.orders; v_sig text; v_res jsonb;
begin
  if nullif(p->>'id', '') is null then raise exception 'Sipariş kimliği eksik' using errcode = '22023'; end if;
  select * into o from public.orders where id = (p->>'id')::uuid;
  if o.id is not null then
    if o.business_id <> p_business or o.created_by is distinct from auth.uid() then raise exception 'Sipariş bulunamadı' using errcode = 'P0002'; end if;
    return jsonb_build_object('id', o.id, 'no', o.no, 'status', o.status, 'duplicate', true);   -- aynı gönderim tekrarlandı
  end if;
  -- 15 dakika içinde aynı müşteriye aynı kalemlerle açık sipariş varsa onay iste
  select string_agg((x->>'unit_id') || ':' || (x->>'qty'), ',' order by x->>'unit_id') into v_sig from jsonb_array_elements(p->'items') x;
  if not coalesce((p->>'confirm_duplicate')::boolean, false) then
    select * into o from public.orders x
     where x.business_id = p_business and x.customer_id = (p->>'customer_id')::uuid and x.dealer_customer_id = v_me
       and x.status in ('acik', 'onay_bekliyor') and x.created_at > now() - interval '15 minutes'
       and (select string_agg(oi.unit_id || ':' || oi.qty, ',' order by oi.unit_id::text) from public.order_items oi where oi.order_id = x.id) = v_sig
     order by x.created_at desc limit 1;
    if o.id is not null then
      return jsonb_build_object('id', o.id, 'no', o.no, 'status', o.status, 'similar', true);
    end if;
  end if;
  v_res := public.save_order(p_business, (p - 'confirm_duplicate') || jsonb_build_object('deliver_by', 'self'));
  return v_res || jsonb_build_object('duplicate', false);
end $$;

-- save_order: bayi tüm müşteri yetkisi, bayi adına, denetim
CREATE OR REPLACE FUNCTION public.save_order(p_business uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role  public.member_role := app.require_role(p_business, 'yonetici', 'satis', 'bayi', 'musteri');
  v_self  boolean := v_role in ('bayi', 'musteri');
  v_me    uuid := case when v_role in ('bayi', 'musteri') then app.my_customer(p_business) end;
  v_id    uuid := (p->>'id')::uuid;
  o       public.orders;
  c       public.customers;
  it      jsonb;
  pr      public.products;
  u       public.product_units;
  v_price numeric;
  v_list  numeric;
  v_special int := 0;
  v_line  int := 0;
  v_assignee uuid := nullif(p->>'assignee', '')::uuid;
  v_date  date := coalesce(nullif(p->>'delivery_date', '')::date, app.local_date(now()));
  v_cust  uuid;
  v_by    text := coalesce(nullif(p->>'deliver_by', ''), 'self');
  v_status text;
  v_dealer uuid;      -- hemen teslim edecek bayi (bayinin kendi teslimatı)
  v_req    uuid;      -- onaydan sonra teslim edecek bayi
begin
  if v_id is null then raise exception 'Sipariş kimliği eksik' using errcode = '22023'; end if;
  if v_self and v_me is null then raise exception 'Hesabınız bir müşteri kartına bağlı değil' using errcode = '42501'; end if;
  -- Müşteri: personel seçer; müşteri kendisi; bayi kendisi (alım) veya kendi müşterisi
  v_cust := case
    when v_role = 'musteri' then v_me
    when v_role = 'bayi' then coalesce(nullif(p->>'customer_id', '')::uuid, v_me)
    else nullif(p->>'customer_id', '')::uuid end;
  select * into c from public.customers where id = v_cust and business_id = p_business;
  if c.id is null then raise exception 'Müşteri seçilmelidir' using errcode = '22023'; end if;
  -- B-20: kişisel 'bayi_tum_musteri' yetkisi olan bayi (Sağlam Ticaret) tüm ev ve kurumsal müşterilere sipariş girer
  if v_role = 'bayi' and c.id <> v_me and c.owner_dealer_id is distinct from v_me
     and not (app.has_grant(p_business, 'bayi_tum_musteri') and c.channel in ('perakende', 'kurumsal')) then
    raise exception 'Bu müşteri size ait değil' using errcode = '42501';
  end if;
  if not c.active then raise exception 'Müşteri pasif durumda' using errcode = 'P0001'; end if;
  if jsonb_array_length(coalesce(p->'items', '[]')) = 0 then raise exception 'Siparişte ürün yok' using errcode = '22023'; end if;
  if jsonb_array_length(p->'items') > 50 then raise exception 'Siparişte en fazla 50 kalem olabilir' using errcode = '22023'; end if;
  if v_self then
    v_assignee := null;                                     -- bayi/müşteri personel atayamaz
    if v_date < app.local_date(now()) then v_date := app.local_date(now()); end if;
  end if;
  -- O-30: personel geçmiş tarihli siparişi yalnızca geriye dönük kayıt yetkisiyle ve en fazla 14 gün geriye girer
  if not v_self and v_date < app.local_date(now())
     and v_date is distinct from (select x.delivery_date from public.orders x where x.id = v_id) then
    if not app.can_backdate(p_business) then
      raise exception 'Geçmiş tarihli siparişi yalnızca geriye dönük kayıt yetkisi olan kişi girebilir (O-30)' using errcode = '42501';
    end if;
    if v_date < app.local_date(now()) - 14 then
      raise exception 'En fazla 14 gün geriye sipariş girilebilir (O-30)' using errcode = '22023';
    end if;
  end if;
  if v_assignee is not null and not exists (select 1 from public.memberships where business_id = p_business
                                              and user_id = v_assignee and active and role in ('yonetici', 'satis', 'sevkiyat')) then
    raise exception 'Atanan kişi geçersiz' using errcode = '22023';
  end if;

  -- Durum ve teslim eden
  if v_role = 'musteri' then
    v_status := case when c.approved then 'acik' else 'onay_bekliyor' end;
  elsif v_role = 'bayi' then
    if c.id = v_me then
      v_status := 'onay_bekliyor';                          -- bayinin bizden alımı: merkez teslim eder, onay gerekir
    elsif v_by = 'self' then
      v_status := 'acik'; v_dealer := v_me;                 -- kendi müşterisine kendisi teslim eder
    elsif v_by = 'merkez' then
      v_status := 'onay_bekliyor';
    else
      v_req := nullif(v_by, '')::uuid;
      if v_req = v_me then
        v_status := 'acik'; v_dealer := v_me; v_req := null;
      elsif not exists (select 1 from public.customers where id = v_req and business_id = p_business and channel = 'bayi' and active) then
        raise exception 'Teslim edecek bayi bulunamadı' using errcode = '22023';
      else
        v_status := 'onay_bekliyor';
      end if;
    end if;
  else
    v_status := 'acik';
    -- B-21: yönetici/personel bayi adına sipariş girer (teslim eden bayi seçilir, kayıtta 'bayi_adina' kalır)
    if nullif(p->>'dealer_customer_id', '') is not null then
      v_dealer := (p->>'dealer_customer_id')::uuid;
      if not exists (select 1 from public.customers where id = v_dealer and business_id = p_business and channel = 'bayi' and active) then
        raise exception 'Bayi bulunamadı' using errcode = '22023';
      end if;
      v_assignee := null;
    end if;
  end if;

  select * into o from public.orders where id = v_id for update;
  if o.id is null then
    insert into public.orders(id, business_id, no, customer_id, delivery_date, assignee, address, note, price_list, created_by,
                              status, source, dealer_customer_id, requested_dealer_id)
    values (v_id, p_business, app.next_number(p_business, 'siparis'), c.id, v_date,
            case when v_self or v_dealer is not null then null else coalesce(v_assignee, c.default_assignee) end,
            coalesce(nullif(trim(p->>'address'), ''), c.address), nullif(trim(p->>'note'), ''), app.order_list(c.price_list), auth.uid(),
            v_status, case when v_role = 'musteri' then 'online' when v_role = 'bayi' then 'bayi'
                           when v_dealer is not null then 'bayi_adina' else 'ofis' end,
            v_dealer, v_req)
    returning * into o;
  else
    if o.business_id <> p_business then raise exception 'Sipariş bulunamadı' using errcode = 'P0002'; end if;
    if o.status not in ('acik', 'onay_bekliyor') then raise exception 'Kapanmış sipariş değiştirilemez' using errcode = 'P0001'; end if;
    if v_self and o.customer_id <> c.id then raise exception 'Bu sipariş size ait değil' using errcode = '42501'; end if;
    if v_self and o.dealer_customer_id is not null and o.dealer_customer_id is distinct from v_me then
      raise exception 'Sipariş teslimata çıktı; değişiklik için bizi arayın' using errcode = 'P0001';
    end if;
    -- Teslim eden ve durum güncellemede değişmez
    update public.orders set customer_id = c.id, price_list = app.order_list(c.price_list), delivery_date = v_date,
      assignee = case when v_self or dealer_customer_id is not null then assignee else v_assignee end,
      address = nullif(trim(p->>'address'), ''), note = nullif(trim(p->>'note'), '')
     where id = v_id returning * into o;
    delete from public.order_items where order_id = v_id;
  end if;

  for it in select * from jsonb_array_elements(p->'items') loop
    v_line := v_line + 1;
    pr := app.product_in_business(p_business, (it->>'product_id')::uuid);
    if not pr.active then raise exception 'Pasif ürün siparişe eklenemez: %', pr.name using errcode = 'P0001'; end if;
    select * into u from public.product_units where id = (it->>'unit_id')::uuid and product_id = pr.id and active;
    if u.id is null then raise exception 'Ürün birimi geçersiz: %', pr.name using errcode = '22023'; end if;
    if coalesce((it->>'qty')::int, 0) <= 0 or (it->>'qty')::int > 10000 then raise exception 'Miktar geçersiz: %', pr.name using errcode = '22023'; end if;
    -- O-20: personel (yönetici, satış, sevkiyat) siparişte özel fiyat verebilir; bayi/müşteri veremez.
    v_list := app.customer_unit_price(c.id, u.id, app.order_list(c.price_list));   -- F-13
    v_price := case when not v_self and nullif(it->>'unit_price', '') is not null
                    then round((it->>'unit_price')::numeric, 2) else v_list end;
    if v_price is null then raise exception 'Bu birimin fiyatı tanımlı değil: % %', pr.name, u.name using errcode = 'P0001'; end if;
    if v_price < 0 or v_price > 1000000 then raise exception 'Fiyat geçersiz: %', pr.name using errcode = '22023'; end if;
    if v_price is distinct from v_list then v_special := v_special + 1; end if;
    insert into public.order_items(order_id, business_id, line_no, product_id, unit_id, qty, unit_price, list_price)
    values (v_id, p_business, v_line, pr.id, u.id, (it->>'qty')::int, v_price, v_list);
  end loop;

  if v_special > 0 then
    perform app.audit(p_business, 'siparis_ozel_fiyat', 'orders', o.id::text, null,
                      jsonb_build_object('kalem', v_special, 'kalemler',
                        (select jsonb_agg(jsonb_build_object('urun', p2.name, 'liste', oi.list_price, 'ozel', oi.unit_price))
                           from public.order_items oi join public.products p2 on p2.id = oi.product_id
                          where oi.order_id = o.id and oi.unit_price is distinct from oi.list_price)));
  end if;
  -- B-23: her kayıt denetimde (kullanıcı, bayi, kaynak, kalemler, tutar)
  perform app.audit(p_business, 'siparis_kayit', 'orders', o.id::text, null,
    jsonb_build_object('no', o.no, 'kaynak', o.source, 'bayi', o.dealer_customer_id, 'musteri', o.customer_id, 'adres', o.address,
                       'durum', o.status, 'kalemler', (select jsonb_agg(jsonb_build_object('unit_id', unit_id, 'qty', qty, 'fiyat', unit_price) order by line_no)
                                                       from public.order_items where order_id = o.id),
                       'tutar', (select sum(round(qty * unit_price, 2)) from public.order_items where order_id = o.id)));
  return jsonb_build_object('id', o.id, 'no', o.no, 'status', o.status, 'special_prices', v_special);
end $function$
;

-- dealer_complete_order: denetim
CREATE OR REPLACE FUNCTION public.dealer_complete_order(p_order uuid, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order for update;
  if o.id is null then raise exception 'Sipariş bulunamadı' using errcode = 'P0002'; end if;
  perform app.require_role(o.business_id, 'bayi');
  if o.dealer_customer_id is distinct from app.my_customer(o.business_id) then
    raise exception 'Bu sipariş size atanmamış' using errcode = '42501';
  end if;
  if o.status <> 'acik' then raise exception 'Sipariş açık değil' using errcode = 'P0001'; end if;
  update public.orders set status = 'teslim_edildi', delivered_by = auth.uid(), delivered_at = now(),
         dealer_note = nullif(trim(p_note), '')
   where id = p_order;
  perform app.audit(o.business_id, 'bayi_teslim', 'orders', p_order::text, jsonb_build_object('durum', o.status),
                    jsonb_build_object('durum', 'teslim_edildi', 'no', o.no, 'bayi', o.dealer_customer_id, 'not', p_note));
end $function$
;

select app.apply_grants();

do $$
declare m public.memberships;
begin
  select mb.* into m from public.memberships mb join public.customers c on c.id = mb.customer_id
   where mb.username = 'ibrahim' and mb.role = 'bayi' and mb.active and c.code = 'B001';
  if m.id is null then raise exception 'İbrahim (Sağlam Ticaret B001) bayi üyeliği bulunamadı'; end if;
  insert into public.member_grants(membership_id, business_id, grant_key, valid_until, note)
  values (m.id, m.business_id, 'bayi_tum_musteri', 'infinity', 'Kullanıcı isteği 30.11.2026: tüm ev/kurumsal müşterilere hızlı sipariş')
  on conflict (membership_id, grant_key) do update set valid_until = excluded.valid_until, note = excluded.note;
  perform app.audit(m.business_id, 'kisisel_yetki', 'memberships', m.id::text, null, jsonb_build_object('bayi_tum_musteri', 'süresiz'));
end $$;

select 'SONUC: ' || string_agg(m.display_name || '=' || g.grant_key, ' ; ' order by m.display_name, g.grant_key)
    || ' | fn=' || (select count(*) from pg_proc where proname in ('dealer_search_customers', 'dealer_quick_order'))
  from public.member_grants g join public.memberships m on m.id = g.membership_id;
commit;
