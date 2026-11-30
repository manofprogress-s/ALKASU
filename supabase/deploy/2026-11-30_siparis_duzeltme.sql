-- 30.11 (D-122): teslim edilmiş sipariş düzeltme, güncel bakiye düzeltme, firmaya özel fiyat onayı (0055)
-- + Hüseyin Topaloğlu'na kişisel, süresiz 'siparis_duzeltme' yetkisi.
begin;

-- 0055: teslim edilmiş sipariş düzeltme, güncel bakiye düzeltme, firmaya özel fiyat onayı (kullanıcı 30.11, D-122, O-34, Y-12, Y-13)
-- Kararlar (kullanıcı): faturası kesilmemiş siparişler düzeltilebilir (kesilmişse önce fatura iptali); teslimde alınan
-- tahsilat aynen kalır, yalnızca tutar farkı cariye yansır; bayi adına kapatılan siparişler dahil; özel fiyatlar bugünden
-- sonra onaya gider; geçmiş bakiye için müşterinin güncel borcunu düzeltmek yeterli.

-- 1) Kalıcı kişiye özel yetki: teslim edilmiş sipariş düzeltme (valid_until = infinity)
alter table public.member_grants drop constraint if exists member_grants_grant_key_check;
alter table public.member_grants add constraint member_grants_grant_key_check
  check (grant_key in ('stok', 'gecmis_kayit', 'siparis_duzeltme'));

-- 2) Fiyat onayı: firmaya özel fiyat istekleri aynı tabloda (customer_id dolu)
alter table public.price_change_requests add column if not exists customer_id uuid references public.customers(id) on delete cascade;
drop index if exists public.price_change_one_pending;
create unique index if not exists price_change_one_pending2 on public.price_change_requests
  (unit_id, coalesce(customer_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'bekliyor';

create or replace function app.price_or_request(p_unit uuid, p_price numeric) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u public.product_units; v_old numeric; v_id uuid;
begin
  select * into u from public.product_units where id = p_unit;
  if u.id is null then return; end if;
  if app.role_in(u.business_id) = 'yonetici' then
    perform app.set_unit_price(p_unit, p_price);
    return;
  end if;
  if u.price is not distinct from p_price then return; end if;   -- değişiklik yok (bekleyen istek varsa korunur)
  if p_price is not null and p_price < 0 then raise exception 'Fiyat negatif olamaz' using errcode = '22023'; end if;
  select new_price into v_old from public.price_change_requests where unit_id = p_unit and customer_id is null and status = 'bekliyor';
  if found and v_old is not distinct from p_price then return; end if;
  insert into public.price_change_requests(business_id, product_id, unit_id, old_price, new_price, requested_by)
  values (u.business_id, u.product_id, p_unit, u.price, p_price, auth.uid())
  on conflict (unit_id, coalesce(customer_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'bekliyor'
  do update set new_price = excluded.new_price, old_price = excluded.old_price, requested_by = excluded.requested_by, requested_at = now()
  returning id into v_id;
  perform app.audit(u.business_id, 'fiyat_onay_istegi', 'price_change_requests', v_id::text,
                    jsonb_build_object('unit_id', p_unit, 'price', u.price), jsonb_build_object('unit_id', p_unit, 'price', p_price));
end $$;

create or replace function app.customer_price_request(p_customer uuid, p_unit uuid, p_old numeric, p_price numeric) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u public.product_units; v_id uuid; v_pending numeric;
begin
  select * into u from public.product_units where id = p_unit;
  select new_price into v_pending from public.price_change_requests where unit_id = p_unit and customer_id = p_customer and status = 'bekliyor';
  if found and v_pending is not distinct from p_price then return; end if;
  insert into public.price_change_requests(business_id, product_id, unit_id, customer_id, old_price, new_price, requested_by)
  values (u.business_id, u.product_id, p_unit, p_customer, p_old, p_price, auth.uid())
  on conflict (unit_id, coalesce(customer_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'bekliyor'
  do update set new_price = excluded.new_price, old_price = excluded.old_price, requested_by = excluded.requested_by, requested_at = now()
  returning id into v_id;
  perform app.audit(u.business_id, 'ozel_fiyat_onay_istegi', 'price_change_requests', v_id::text,
                    jsonb_build_object('customer_id', p_customer, 'unit_id', p_unit, 'price', p_old),
                    jsonb_build_object('customer_id', p_customer, 'unit_id', p_unit, 'price', p_price));
end $$;

create or replace function public.decide_price_request(p_id uuid, p_approve boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.price_change_requests; u public.product_units; v_cur numeric;
begin
  select * into r from public.price_change_requests where id = p_id for update;
  if r.id is null then raise exception 'Onay isteği bulunamadı' using errcode = 'P0002'; end if;
  perform app.require_role(r.business_id, 'yonetici');
  if r.status <> 'bekliyor' then raise exception 'Bu istek zaten sonuçlandı' using errcode = 'P0001'; end if;
  select * into u from public.product_units where id = r.unit_id;
  if r.customer_id is null then v_cur := u.price;
  else select price into v_cur from public.customer_prices where customer_id = r.customer_id and unit_id = r.unit_id; end if;
  if p_approve then
    if u.id is null or not u.active then raise exception 'Birim artık kullanılmıyor; isteği reddedin' using errcode = 'P0001'; end if;
    if r.customer_id is null then
      perform app.set_unit_price(r.unit_id, r.new_price, 'manuel');
    elsif r.new_price is null then
      delete from public.customer_prices where customer_id = r.customer_id and unit_id = r.unit_id;
    else
      insert into public.customer_prices(customer_id, unit_id, business_id, price, updated_by)
      values (r.customer_id, r.unit_id, r.business_id, r.new_price, r.requested_by)
      on conflict (customer_id, unit_id) do update set price = excluded.price, updated_at = now(), updated_by = excluded.updated_by;
    end if;
  end if;
  update public.price_change_requests
     set status = case when p_approve then 'onaylandi' else 'reddedildi' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '')
   where id = p_id;
  perform app.audit(r.business_id, case when p_approve then 'fiyat_onay' else 'fiyat_red' end, 'price_change_requests', p_id::text,
                    jsonb_build_object('price', r.old_price, 'current', v_cur, 'customer_id', r.customer_id),
                    jsonb_build_object('price', case when p_approve then r.new_price else v_cur end, 'onerilen', r.new_price,
                                       'isteyen', r.requested_by, 'istek_zamani', r.requested_at, 'not', p_note));
  return jsonb_build_object('status', case when p_approve then 'onaylandi' else 'reddedildi' end);
end $$;

-- 3) Güncel bakiye düzeltme (Y-12): müşterinin bugünkü borcu verilen tutara getirilir; fark satırı eklenir
create or replace function public.set_current_balance(p_customer uuid, p_amount numeric, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_bid uuid; v_cur numeric; v_diff numeric;
begin
  select business_id into v_bid from public.customers where id = p_customer for update;
  if v_bid is null then raise exception 'Müşteri bulunamadı' using errcode = 'P0002'; end if;
  if not (app.role_in(v_bid) = 'yonetici' or app.has_grant(v_bid, 'gecmis_kayit')) then
    raise exception 'Bu işlem için yetkiniz yok' using errcode = '42501';
  end if;
  if p_amount is null or abs(p_amount) > 100000000 then raise exception 'Geçersiz tutar' using errcode = '22023'; end if;
  v_cur := app.customer_balance(p_customer);
  v_diff := round(p_amount, 2) - v_cur;
  if v_diff <> 0 then
    insert into public.customer_ledger(business_id, customer_id, type, amount, ref_type, note, created_by)
    values (v_bid, p_customer, 'acilis', v_diff, 'bakiye_duzeltme',
            coalesce(nullif(trim(coalesce(p_note, '')), ''), 'Bakiye düzeltmesi'), auth.uid());
    perform app.audit(v_bid, 'bakiye_duzeltme', 'customers', p_customer::text,
                      jsonb_build_object('bakiye', v_cur), jsonb_build_object('bakiye', round(p_amount, 2), 'fark', v_diff, 'not', p_note));
  end if;
  return jsonb_build_object('previous', v_cur, 'current', round(p_amount, 2));
end $$;

-- 4) Teslim edilmiş sipariş düzeltme (O-34)
--    Satışlı sipariş: eski satış ters kayıtlarla geri alınır (stok, kap, cari; kasa tahsilatı KALIR), düzeltilmiş kalemlerle
--    yeni satış yazılır (tamamı veresiye) ve teslimde alınan nakit/POS müşteriye alacak yazılır → cariye yalnızca fark yansır.
--    Bayi adına kapatılan (satışsız) sipariş: yalnızca kalemler/bilgiler güncellenir. Her durumda eski/yeni değer audit.log'da.
create or replace function public.correct_delivered_order(p_order uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.orders; s public.sales; v_role public.member_role; u public.product_units;
  v_items jsonb := '[]'; it jsonb; v_old_items jsonb; v_at timestamptz; v_cust uuid;
  v_paid numeric := 0; v_res jsonb; v_new uuid := null; v_deps jsonb := '[]'; r record; v_line int := 0;
  v_old_total numeric; v_new_total numeric;
begin
  select * into o from public.orders where id = p_order for update;
  if o.id is null then raise exception 'Sipariş bulunamadı' using errcode = 'P0002'; end if;
  v_role := app.require_role(o.business_id, 'yonetici', 'satis');
  if v_role <> 'yonetici' and not app.has_grant(o.business_id, 'siparis_duzeltme') then
    raise exception 'Teslim edilmiş siparişi düzeltme yetkiniz yok' using errcode = '42501';
  end if;
  if o.status <> 'teslim_edildi' then
    raise exception 'Yalnızca teslim edilmiş sipariş düzeltilir; açık siparişi Düzenle ile değiştirin' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'En az bir ürün satırı olmalı' using errcode = '22023';
  end if;
  v_at := coalesce(o.delivered_at, now());
  v_cust := coalesce(nullif(p->>'customer_id', '')::uuid, o.customer_id);
  if not exists (select 1 from public.customers where id = v_cust and business_id = o.business_id) then
    raise exception 'Müşteri bulunamadı' using errcode = 'P0002';
  end if;
  if o.sale_id is null and v_cust <> o.customer_id then
    raise exception 'Bayi adına kapatılan siparişin müşterisi değiştirilemez' using errcode = 'P0001';
  end if;
  for it in select * from jsonb_array_elements(p->'items') loop
    select * into u from public.product_units where id = (it->>'unit_id')::uuid and business_id = o.business_id;
    if u.id is null then raise exception 'Ürün birimi bulunamadı' using errcode = 'P0002'; end if;
    if coalesce((it->>'qty')::int, 0) <= 0 then raise exception 'Miktar sıfırdan büyük olmalı' using errcode = '22023'; end if;
    if nullif(it->>'unit_price', '') is null or (it->>'unit_price')::numeric < 0 then raise exception 'Fiyat geçersiz' using errcode = '22023'; end if;
    v_items := v_items || jsonb_build_object('product_id', u.product_id, 'unit_id', u.id, 'qty', (it->>'qty')::int,
                                             'unit_price', round((it->>'unit_price')::numeric, 2));
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('product_id', product_id, 'unit_id', unit_id, 'qty', qty, 'unit_price', unit_price) order by line_no), '[]'),
         coalesce(sum(round(qty * unit_price, 2)), 0)
    into v_old_items, v_old_total from public.order_items where order_id = o.id;

  if o.sale_id is not null then
    select * into s from public.sales where id = o.sale_id for update;
    if s.status <> 'tamamlandi' then raise exception 'Bu siparişin satışı iptal edilmiş; düzeltilemez' using errcode = 'P0001'; end if;
    if exists (select 1 from public.invoices i where i.sale_id = s.id and i.status <> 'iptal')
       or exists (select 1 from public.invoice_sales x join public.invoices i on i.id = x.invoice_id
                   where x.sale_id = s.id and x.active and i.status <> 'iptal') then
      raise exception 'Bu siparişin faturası kesilmiş; önce faturayı iptal edin (O-34)' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.returns where sale_id = s.id)
       or exists (select 1 from public.return_requests where sale_id = s.id and status = 'bekliyor') then
      raise exception 'İadesi olan siparişin satışı düzeltilemez' using errcode = 'P0001';
    end if;
    v_paid := coalesce((select sum(amount) from public.sale_payments where sale_id = s.id and method in ('nakit', 'pos')), 0);
    -- Boş kap / depozitosuz bilgisi eski satıştan taşınır (istenirse p.deposits ile değiştirilir)
    if jsonb_typeof(p->'deposits') = 'array' then
      v_deps := p->'deposits';
    else
      select coalesce(jsonb_agg(jsonb_build_object('product_id', sd.product_id, 'empty_returned', sd.empty_returned,
               'deposit_free', coalesce((select sum(cl.free_qty) from public.container_ledger cl
                                          where cl.ref_type = 'sale' and cl.ref_id = s.id and cl.product_id = sd.product_id), 0))), '[]')
        into v_deps from public.sale_deposits sd where sd.sale_id = s.id
         and exists (select 1 from jsonb_array_elements(v_items) x where (x->>'product_id')::uuid = sd.product_id);
    end if;

    -- Ters kayıtlar eski teslim tarihiyle (ekstre sırası korunur); kasa hareketine dokunulmaz
    perform set_config('alkasu.effective_at', s.sold_at::text, true);
    for r in select product_id, location_id, sum(qty)::int as q from public.stock_movements
              where ref_type = 'sale' and ref_id = s.id group by product_id, location_id order by product_id loop
      perform app.post_stock(s.business_id, r.location_id, r.product_id, -r.q, 'satis_iptal', 'order_correction', s.id);
    end loop;
    insert into public.container_ledger(business_id, customer_id, product_id, qty, amount, type, ref_type, ref_id, created_by, free_qty)
    select business_id, customer_id, product_id, -qty, -amount, 'iptal', 'order_correction', s.id, auth.uid(), -coalesce(free_qty, 0)
      from public.container_ledger where ref_type = 'sale' and ref_id = s.id;
    insert into public.customer_ledger(business_id, customer_id, type, amount, ref_type, ref_id, created_by, note)
    select business_id, customer_id, 'iptal', -amount, 'order_correction', s.id, auth.uid(), 'Sipariş #' || o.no || ' düzeltildi'
      from public.customer_ledger where ref_type = 'sale' and ref_id = s.id;
    update public.sales set status = 'iptal', cancelled_at = now(), cancelled_by = auth.uid(),
           cancel_reason = 'Sipariş #' || o.no || ' düzeltildi (O-34)' where id = s.id;

    -- Yeni satış (tamamı cariye), teslim tarihiyle
    perform set_config('alkasu.effective_at', v_at::text, true);
    v_new := gen_random_uuid();
    v_res := app.complete_sale_core(o.business_id, jsonb_build_object(
      'id', v_new, 'customer_id', v_cust, 'location_id', s.location_id, 'items', v_items, 'deposits', v_deps,
      'all_credit', true, 'note', 'Sipariş #' || o.no || ' (düzeltme)', 'deposit_list', o.price_list), v_role, true);
    if v_paid > 0 then
      insert into public.customer_ledger(business_id, customer_id, type, amount, ref_type, ref_id, created_by, note)
      values (o.business_id, v_cust, 'tahsilat', -v_paid, 'order_correction', v_new, auth.uid(),
              'Sipariş #' || o.no || ' teslimde alınan tahsilat (düzeltme)');
    end if;
    perform set_config('alkasu.effective_at', '', true);
    update public.sales set sold_at = v_at, created_by = coalesce(s.created_by, auth.uid()) where id = v_new;
  end if;

  delete from public.order_items where order_id = o.id;
  for it in select * from jsonb_array_elements(v_items) loop
    v_line := v_line + 1;
    insert into public.order_items(order_id, business_id, line_no, product_id, unit_id, qty, unit_price)
    values (o.id, o.business_id, v_line, (it->>'product_id')::uuid, (it->>'unit_id')::uuid, (it->>'qty')::int, (it->>'unit_price')::numeric);
  end loop;
  select coalesce(sum(round(qty * unit_price, 2)), 0) into v_new_total from public.order_items where order_id = o.id;
  update public.orders set customer_id = v_cust, sale_id = coalesce(v_new, sale_id),
         address = case when p ? 'address' then nullif(trim(p->>'address'), '') else address end,
         note = case when p ? 'note' then nullif(trim(p->>'note'), '') else note end,
         updated_at = now()
   where id = o.id;
  perform app.audit(o.business_id, 'siparis_duzeltme', 'orders', o.id::text,
    jsonb_build_object('items', v_old_items, 'total', v_old_total, 'customer_id', o.customer_id, 'sale_id', o.sale_id,
                       'address', o.address, 'note', o.note),
    jsonb_build_object('items', v_items, 'total', v_new_total, 'customer_id', v_cust, 'sale_id', coalesce(v_new, o.sale_id),
                       'teslimde_tahsilat', v_paid, 'teslim_zamani', v_at));
  return jsonb_build_object('order_id', o.id, 'sale_id', coalesce(v_new, o.sale_id), 'old_total', v_old_total,
                            'new_total', v_new_total, 'paid_kept', v_paid);
end $$;

-- complete_sale_core: all_credit (yalnızca güvenilir çağrı)
CREATE OR REPLACE FUNCTION app.complete_sale_core(p_business uuid, p jsonb, p_role member_role, p_trusted boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role    public.member_role := p_role;          -- çağıran fonksiyon yetkiyi doğrular
  v_list    text := 'perakende';
  v_cur     numeric;
  v_id      uuid := (p->>'id')::uuid;
  v_loc     uuid := coalesce(nullif(p->>'location_id', '')::uuid, app.default_location(p_business));
  v_set     public.app_settings;
  v_sess    public.cash_sessions;
  v_cust    public.customers;
  v_offline boolean := coalesce((p->>'offline')::boolean, false);
  v_client  timestamptz := coalesce(nullif(p->>'client_created_at', '')::timestamptz, now());
  v_sold_at timestamptz;
  v_no      bigint;
  it        jsonb;
  pr        public.products;
  u         public.product_units;
  v_line    int := 0;
  v_qty     int;
  v_price   numeric;
  v_ldisc   numeric;
  v_gross   numeric := 0;
  v_ldisc_total numeric := 0;
  v_bill    numeric := coalesce(nullif(p->>'bill_discount', '')::numeric, 0);
  v_net_before_bill numeric;
  v_share   numeric;
  v_share_left numeric;
  v_goods_net numeric := 0;
  v_dep_total numeric := 0;
  v_grand   numeric;
  v_pay_total numeric := 0;
  v_cash    numeric := 0; v_pos numeric := 0; v_credit numeric := 0;
  v_given   numeric := nullif(p->>'cash_given', '')::numeric;
  v_balance numeric;
  v_limit_override boolean := false;
  v_offline_limit boolean := false;
  d         record;
  v_ret     int;
  v_free    int;
  v_cb      record;
  v_amt     numeric;
  rec       record;
  v_item_id uuid;
begin
  if v_id is null then raise exception 'Satış kimliği eksik' using errcode = '22023'; end if;

  -- S-02: aynı kimlikle tekrar gönderim
  if exists (select 1 from public.sales where id = v_id) then
    return (select jsonb_build_object('id', s.id, 'no', s.no, 'grand_total', s.grand_total,
                                      'change', s.change_given, 'duplicate', true)
              from public.sales s where s.id = v_id and s.business_id = p_business);
  end if;

  select * into v_set from public.app_settings where business_id = p_business;
  if jsonb_array_length(coalesce(p->'items', '[]')) = 0 then
    raise exception 'Sepet boş' using errcode = '22023';
  end if;
  if v_bill < 0 then raise exception 'İndirim negatif olamaz' using errcode = '22023'; end if;

  if nullif(p->>'customer_id', '') is not null then
    select * into v_cust from public.customers where id = (p->>'customer_id')::uuid and business_id = p_business;
    if v_cust.id is null then raise exception 'Müşteri bulunamadı' using errcode = 'P0002'; end if;
    if not v_cust.active then raise exception 'Müşteri pasif durumda' using errcode = 'P0001'; end if;
    v_list := coalesce(v_cust.price_list, 'perakende');   -- F-10: müşterinin fiyat listesi
  end if;

  v_sess := app.ensure_session(p_business, v_loc);
  v_sold_at := case when v_offline then least(v_client, now()) else now() end;
  v_no := app.next_number(p_business, 'satis');

  if to_regclass('pg_temp._sale_lines') is null then
  create temp table _sale_lines (
    line_no int, product_id uuid, unit_id uuid, unit_name text, factor int, qty int, base_qty int,
    unit_price numeric, line_gross numeric, line_discount numeric, share numeric default 0,
    line_net numeric, vat_rate smallint, deposit_amount numeric, empty_product_id uuid
  ) on commit drop;
  end if;
  truncate _sale_lines;

  -- 1) Kalemleri doğrula
  for it in select * from jsonb_array_elements(p->'items') loop
    v_line := v_line + 1;
    pr := app.product_in_business(p_business, (it->>'product_id')::uuid);
    if not pr.active then raise exception 'Pasif ürün satılamaz: % (S-06)', pr.name using errcode = 'P0001'; end if;
    if pr.is_container then raise exception 'Boş kap ürünü satılamaz: %', pr.name using errcode = 'P0001'; end if;
    select * into u from public.product_units where id = (it->>'unit_id')::uuid and product_id = pr.id;
    if u.id is null then raise exception 'Ürün birimi geçersiz: %', pr.name using errcode = '22023'; end if;
    if not u.active and not v_offline then raise exception 'Bu birim artık kullanılmıyor: % %', pr.name, u.name using errcode = 'P0001'; end if;

    v_qty   := (it->>'qty')::int;
    v_price := round((it->>'unit_price')::numeric, 2);
    v_ldisc := round(coalesce(nullif(it->>'line_discount', '')::numeric, 0), 2);
    if v_qty is null or v_qty <= 0 then raise exception 'Miktar geçersiz: %', pr.name using errcode = '22023'; end if;
    if v_price is null or v_price < 0 then raise exception 'Fiyat geçersiz: %', pr.name using errcode = '22023'; end if;

    if v_role <> 'yonetici' and not p_trusted then
      -- Satış personeli fiyatı değiştiremez; müşterinin fiyat listesi geçerlidir (F-10).
      -- Çevrimdışında satış anındaki fiyat da kabul edilir (C-02)
      v_cur := app.customer_unit_price(v_cust.id, u.id, v_list);   -- F-13: firmaya özel fiyat önce
      if v_cur is null and app.unit_price_at(u.id, v_client, v_list) is null then
        raise exception 'Bu birim için satış fiyatı tanımlı değil: % %', pr.name, u.name using errcode = 'P0001';
      end if;
      if v_price is distinct from v_cur
         and not (v_offline and v_price = app.unit_price_at(u.id, v_client, v_list)) then
        raise exception 'Fiyat güncel değil: % % (güncel: %)', pr.name, u.name, v_cur using errcode = 'P0001';
      end if;
      if v_price = 0 then raise exception 'Sıfır fiyatlı satışı yalnızca yönetici yapabilir (F-07)' using errcode = '42501'; end if;
    end if;

    if v_ldisc < 0 or v_ldisc > round(v_qty * v_price, 2) then
      raise exception 'Satır indirimi geçersiz: %', pr.name using errcode = '22023';
    end if;

    insert into _sale_lines values (v_line, pr.id, u.id, u.name, u.factor, v_qty, v_qty * u.factor, v_price,
      round(v_qty * v_price, 2), v_ldisc, 0, null, pr.vat_rate,
      app.deposit_for(v_cust.id, pr.id, p->>'deposit_list'),   -- F-37: müşteriye özel depozito > eve teslim (F-16) > normal
      pr.empty_product_id);
    v_gross := v_gross + round(v_qty * v_price, 2);
    v_ldisc_total := v_ldisc_total + v_ldisc;
  end loop;

  -- 2) Fiş indirimini satırlara dağıt (F-05)
  v_net_before_bill := v_gross - v_ldisc_total;
  if v_bill > v_net_before_bill then raise exception 'Fiş indirimi tutarı aşıyor' using errcode = '22023'; end if;
  if v_bill > 0 then
    v_share_left := v_bill;
    for rec in select line_no, line_gross - line_discount as net from _sale_lines order by line_no loop
      if rec.line_no = v_line then
        v_share := v_share_left;
      else
        v_share := round(v_bill * rec.net / v_net_before_bill, 2);
        v_share_left := v_share_left - v_share;
      end if;
      update _sale_lines set share = v_share where line_no = rec.line_no;
    end loop;
  end if;
  update _sale_lines set line_net = line_gross - line_discount - share where true;  -- pg_safeupdate: WHERE zorunlu
  select coalesce(sum(line_net), 0) into v_goods_net from _sale_lines;

  -- F-06: indirim limiti
  if v_role <> 'yonetici' and not p_trusted and (v_ldisc_total + v_bill) > round(v_gross * v_set.max_discount_pct_satis / 100, 2) then
    raise exception 'İndirim limitinizi aşıyor (en fazla %%%). Yönetici onayı gerekir (F-06)',
      v_set.max_discount_pct_satis using errcode = '42501';
  end if;

  -- 3) Satış kaydı
  insert into public.sales(id, business_id, location_id, no, session_id, customer_id, goods_gross, discount_total,
                           goods_net, deposit_total, grand_total, sold_at, created_by, offline, late_sync, note)
  values (v_id, p_business, v_loc, v_no, v_sess.id, v_cust.id, v_gross, v_ldisc_total + v_bill,
          v_goods_net, 0, v_goods_net, v_sold_at, auth.uid(), v_offline,
          v_offline and v_client < v_sess.opened_at, nullif(trim(p->>'note'), ''));

  for rec in select l.*, coalesce(pc.avg_cost, 0) as avg_cost, coalesce(pc.has_cost, false) as has_cost
               from _sale_lines l left join public.product_costs pc on pc.product_id = l.product_id
              order by l.line_no loop
    insert into public.sale_items(sale_id, business_id, line_no, product_id, unit_id, unit_name, factor, qty, base_qty,
                                  unit_price, line_gross, line_discount, bill_discount_share, line_net, vat_rate)
    values (v_id, p_business, rec.line_no, rec.product_id, rec.unit_id, rec.unit_name, rec.factor, rec.qty, rec.base_qty,
            rec.unit_price, rec.line_gross, rec.line_discount, rec.share, rec.line_net, rec.vat_rate)
    returning id into v_item_id;
    insert into public.sale_item_costs(sale_item_id, business_id, unit_cost, total_cost, has_cost)
    values (v_item_id, p_business, rec.avg_cost, round(rec.avg_cost * rec.base_qty, 2), rec.has_cost);
  end loop;

  -- 4) Stok hareketleri (ürün sırasıyla: kilit sırası sabit, T-008)
  for rec in select product_id, sum(base_qty)::int as q from _sale_lines group by product_id order by product_id loop
    perform app.post_stock(p_business, v_loc, rec.product_id, -rec.q, 'satis', 'sale', v_id);
  end loop;

  -- 5) Depozito ve boş kap (D-03..D-06)
  for d in select product_id, sum(base_qty)::int as sold, max(deposit_amount) as dep, max(empty_product_id::text)::uuid as empty_id
             from _sale_lines where deposit_amount is not null group by product_id order by product_id loop
    select coalesce(max((x->>'empty_returned')::int), d.sold) into v_ret
      from jsonb_array_elements(coalesce(p->'deposits', '[]')) x where (x->>'product_id')::uuid = d.product_id;
    v_ret := coalesce(v_ret, d.sold);
    if v_ret < 0 then raise exception 'Boş kap sayısı geçersiz' using errcode = '22023'; end if;

    -- F-40: müşteride kalan kaplardan bir kısmı depozitosuz bırakılabilir (yönetici / özel fiyat yetkilisi)
    select coalesce(max((x->>'deposit_free')::int), 0) into v_free
      from jsonb_array_elements(coalesce(p->'deposits', '[]')) x where (x->>'product_id')::uuid = d.product_id;
    if v_free <> 0 then
      if v_free < 0 or v_free > greatest(d.sold - v_ret, 0) then
        raise exception 'Depozitosuz kap sayısı müşteride kalan kap sayısını aşamaz' using errcode = '22023';
      end if;
      if not app.can_price(p_business) then
        raise exception 'Depozitosuz kap bırakmayı yalnızca yönetici veya özel fiyat yetkisi olan kişi yapabilir (F-40)' using errcode = '42501';
      end if;
    end if;
    if d.sold - v_ret > 0 then
      v_amt := (d.sold - v_ret - v_free) * d.dep;            -- müşteriden depozito alınır (depozitosuz kaplar hariç)
    elsif d.sold - v_ret < 0 then
      v_amt := -app.deposit_refund_amount(p_business, v_cust.id, d.product_id, v_ret - d.sold);  -- fazla boş: depozito iadesi
    else
      v_amt := 0;
    end if;

    insert into public.sale_deposits(sale_id, business_id, product_id, sold_qty, empty_returned, net_containers, amount)
    values (v_id, p_business, d.product_id, d.sold, v_ret, d.sold - v_ret, v_amt);
    if d.sold - v_ret <> 0 then
      insert into public.container_ledger(business_id, customer_id, product_id, qty, amount, type, ref_type, ref_id, created_by, free_qty)
      values (p_business, v_cust.id, d.product_id, d.sold - v_ret, v_amt, 'satis', 'sale', v_id, auth.uid(),
              case when d.sold - v_ret > 0 then v_free end);   -- iadede (eksi) tetikleyici önce depozitosuz kapları düşer
    end if;
    if v_ret > 0 then
      perform app.post_stock(p_business, v_loc, d.empty_id, v_ret, 'bos_kap_giris', 'sale', v_id);
    end if;
    v_dep_total := v_dep_total + v_amt;
  end loop;
  -- Satılmayan ürün için gönderilmiş depozito satırı kabul edilmez
  if exists (select 1 from jsonb_array_elements(coalesce(p->'deposits', '[]')) x
              where not exists (select 1 from _sale_lines l where l.product_id = (x->>'product_id')::uuid
                                  and l.deposit_amount is not null)) then
    raise exception 'Boş kap bilgisi yalnızca satılan depozitolu ürünler için girilebilir' using errcode = '22023';
  end if;

  v_grand := v_goods_net + v_dep_total;
  -- D-07: fazla boş kap iadesi ürün tutarını aşarsa fark müşterinin cari hesabına ALACAK yazılır (ödeme alınmaz)
  if v_grand < 0 and v_cust.id is null then
    raise exception 'Fazla boş kap iadesi için müşteri seçilmelidir' using errcode = '22023';
  end if;

  -- O-34: teslim edilmiş sipariş düzeltmesi — tutarın tamamı cariye; teslimde alınan tahsilat ayrıca alacak yazılır
  if p_trusted and coalesce((p->>'all_credit')::boolean, false) then
    p := jsonb_set(p, '{payments}', case when v_grand > 0
           then jsonb_build_array(jsonb_build_object('method', 'veresiye', 'amount', v_grand)) else '[]'::jsonb end);
  end if;
  -- 6) Ödemeler (S-03)
  for it in select * from jsonb_array_elements(coalesce(p->'payments', '[]')) loop
    v_amt := round((it->>'amount')::numeric, 2);
    if v_amt is null or v_amt <= 0 then raise exception 'Ödeme tutarı geçersiz' using errcode = '22023'; end if;
    case it->>'method'
      when 'nakit' then v_cash := v_cash + v_amt;
      when 'pos' then v_pos := v_pos + v_amt;
      when 'veresiye' then v_credit := v_credit + v_amt;
      else raise exception 'Ödeme şekli geçersiz: %', it->>'method' using errcode = '22023';
    end case;
  end loop;
  v_pay_total := v_cash + v_pos + v_credit;
  if v_grand < 0 then
    if v_pay_total <> 0 then
      raise exception 'Fiş toplamı eksi: ödeme girilmez, fark müşterinin hesabına alacak yazılır' using errcode = '22023';
    end if;
    insert into public.customer_ledger(business_id, customer_id, type, amount, ref_type, ref_id, created_by)
    values (p_business, v_cust.id, 'depozito_mahsup', v_grand, 'sale', v_id, auth.uid());
  elsif v_pay_total <> v_grand then
    raise exception 'Ödemeler toplamı (%) fiş toplamına (%) eşit değil (S-03)', v_pay_total, v_grand using errcode = '22023';
  end if;
  if v_given is not null and v_given < v_cash then
    raise exception 'Alınan nakit, nakit ödeme tutarından az olamaz' using errcode = '22023';
  end if;

  -- V-01..V-02: veresiye
  if v_credit > 0 then
    if v_cust.id is null then raise exception 'Veresiye için müşteri seçilmelidir (V-01)' using errcode = '22023'; end if;
    perform 1 from public.customers where id = v_cust.id for update;   -- aynı müşteriye eşzamanlı veresiye
    v_balance := app.customer_balance(v_cust.id);
    if not v_cust.unlimited_credit and v_balance + v_credit > v_cust.credit_limit then
      if v_offline or p_trusted then
        v_offline_limit := true;                    -- C-03 / teslimat: satış kaydedilir, yöneticiye uyarı
      elsif coalesce((p->>'limit_override')::boolean, false) and v_role = 'yonetici' then
        v_limit_override := true;
      else
        raise exception 'Veresiye limiti aşılıyor. Bakiye: %, limit: %, bu satış: % (V-02)',
          v_balance, v_cust.credit_limit, v_credit using errcode = 'P0001';
      end if;
    end if;
    insert into public.customer_ledger(business_id, customer_id, type, amount, ref_type, ref_id, created_by)
    values (p_business, v_cust.id, 'satis', v_credit, 'sale', v_id, auth.uid());
  end if;

  if v_cash > 0 then insert into public.sale_payments(sale_id, business_id, method, amount) values (v_id, p_business, 'nakit', v_cash); end if;
  if v_pos > 0 then insert into public.sale_payments(sale_id, business_id, method, amount) values (v_id, p_business, 'pos', v_pos); end if;
  if v_credit > 0 then insert into public.sale_payments(sale_id, business_id, method, amount) values (v_id, p_business, 'veresiye', v_credit); end if;
  perform app.post_cash(p_business, v_sess.id, 'satis', v_cash, 'sale', v_id);

  update public.sales set deposit_total = v_dep_total, grand_total = v_grand,
         cash_given = v_given, change_given = case when v_given is not null then v_given - v_cash end,
         limit_override = v_limit_override, offline_limit_exceeded = v_offline_limit
   where id = v_id;

  perform app.audit(p_business, case when v_limit_override then 'satis_limit_asimi' else 'satis' end,
                    'sales', v_id::text, null,
                    jsonb_build_object('no', v_no, 'grand_total', v_grand, 'customer_id', v_cust.id,
                                       'offline', v_offline, 'limit_override', v_limit_override,
                                       'offline_limit_exceeded', v_offline_limit));

  return jsonb_build_object('id', v_id, 'no', v_no, 'grand_total', v_grand, 'goods_net', v_goods_net,
                            'deposit_total', v_dep_total,
                            'change', case when v_given is not null then v_given - v_cash end,
                            'session_id', v_sess.id, 'duplicate', false,
                            'limit_override', v_limit_override, 'offline_limit_exceeded', v_offline_limit);
end $function$
;

-- set_customer_prices: yönetici dışı → onay (Y-13)
CREATE OR REPLACE FUNCTION public.set_customer_prices(p_customer uuid, p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_bid uuid; it jsonb; v_unit uuid; v_price numeric; v_old numeric; v_n int := 0;
begin
  select business_id into v_bid from public.customers where id = p_customer;
  if v_bid is null then raise exception 'Müşteri bulunamadı' using errcode = 'P0002'; end if;
  perform app.require_role(v_bid, 'yonetici', 'satis');
  if not app.can_price(v_bid) then
    raise exception 'Özel fiyatı yalnızca yönetici veya özel fiyat yetkisi olan kişi girebilir (F-39)' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Geçersiz liste' using errcode = '22023'; end if;
  if jsonb_array_length(p_items) > 500 then raise exception 'Tek seferde en fazla 500 değişiklik' using errcode = '22023'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_unit := (it->>'unit_id')::uuid;
    v_price := case when it->>'price' is null or it->>'price' = '' then null else round((it->>'price')::numeric, 2) end;
    if not exists (select 1 from public.product_units where id = v_unit and business_id = v_bid) then
      raise exception 'Ürün birimi bulunamadı' using errcode = 'P0002';
    end if;
    if v_price is not null and v_price < 0 then raise exception 'Fiyat negatif olamaz' using errcode = '22023'; end if;
    select price into v_old from public.customer_prices where customer_id = p_customer and unit_id = v_unit;
    continue when v_old is not distinct from v_price;
    -- Y-13: yönetici dışındaki özel fiyat değişikliği kurucu onayına gider (30.11'den itibaren)
    if app.role_in(v_bid) <> 'yonetici' then
      perform app.customer_price_request(p_customer, v_unit, v_old, v_price);
      v_n := v_n + 1;
      continue;
    end if;
    if v_price is null then
      delete from public.customer_prices where customer_id = p_customer and unit_id = v_unit;
    else
      insert into public.customer_prices(customer_id, unit_id, business_id, price, updated_by)
      values (p_customer, v_unit, v_bid, v_price, auth.uid())
      on conflict (customer_id, unit_id) do update set price = excluded.price, updated_at = now(), updated_by = auth.uid();
    end if;
    perform app.audit(v_bid, 'ozel_fiyat', 'customer_prices', p_customer::text,
                      jsonb_build_object('unit_id', v_unit, 'price', v_old), jsonb_build_object('unit_id', v_unit, 'price', v_price));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $function$
;

select app.apply_grants();

do $$
declare m public.memberships;
begin
  select * into m from public.memberships where username = 'htopal' and role = 'sevkiyat' and active;
  if m.id is null then raise exception 'Hüseyin (htopal) bulunamadı'; end if;
  insert into public.member_grants(membership_id, business_id, grant_key, valid_until, note)
  values (m.id, m.business_id, 'siparis_duzeltme', 'infinity', 'Kullanıcı isteği 30.11.2026: teslim edilmiş/kapatılmış siparişi düzeltme (faturası kesilmemişse)')
  on conflict (membership_id, grant_key) do update set valid_until = excluded.valid_until, note = excluded.note;
  perform app.audit(m.business_id, 'kisisel_yetki', 'memberships', m.id::text, null, jsonb_build_object('siparis_duzeltme', 'süresiz'));
end $$;

select 'SONUC: ' || string_agg(g.grant_key || '=' || case when g.valid_until = 'infinity' then 'süresiz' else to_char(g.valid_until at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI') end, ' ; ' order by g.grant_key)
    || ' | fn=' || (select count(*) from pg_proc where proname in ('correct_delivered_order', 'set_current_balance', 'customer_price_request'))
    || ' | bekleyen_istek=' || (select count(*) from public.price_change_requests where status = 'bekliyor')
  from public.member_grants g join public.memberships m on m.id = g.membership_id where m.username = 'htopal';
commit;
