-- 30.11 (D-123): kap/ambalaj ürünlerinin satışı ve siparişi; marka/kategori yetkisi (0056). Veri değişmez.
begin;

-- 0056: kap/ambalaj ürünlerinin satışı ve siparişi; marka/kategori yetkisi (kullanıcı 30.11, D-123, D-01a, F-43)
-- Kök neden: "Kap / ambalaj" türündeki ürünler (FARKLI DAMACANA FD-101, boş damacanalar) D-01 gereği hiç satılamıyordu.
-- Kural 5 katmanda uygulanıyordu: ürün formu fiyatı boşaltıyor, upsert_product/set_unit_price fiyatı reddediyor,
-- sipariş/satış ekranı ürün listesi is_container ürünleri süzüyor, save_order ve complete_sale_core reddediyor.
-- Yeni kural (D-01a): fiyatı tanımlı, aktif her ürün (kap/ambalaj dahil) siparişe eklenir ve satılır; satışta stoğu düşer.
-- Fiyatı olmayan kap ürünleri eskisi gibi yalnızca stok takibindedir (fiyat kontrolü durdurur).

-- Marka / kategori: yönetici veya ürün düzenleme yetkilisi; aynı ad (büyük/küçük harf, baştaki/sondaki boşluk fark etmez) tekrar açılmaz
create or replace function public.upsert_brand(p_business uuid, p_name text, p_id uuid default null, p_active boolean default true)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'); v_dup text;
begin
  if not app.can_product(p_business) then raise exception 'Marka eklemek için yetkiniz yok (ürün düzenleme yetkisi gerekir)' using errcode = '42501'; end if;
  if v_name = '' then raise exception 'Marka adı boş olamaz' using errcode = '22023'; end if;
  if length(v_name) > 60 then raise exception 'Marka adı en fazla 60 karakter olabilir' using errcode = '22023'; end if;
  select name into v_dup from public.brands
   where business_id = p_business and lower(name) = lower(v_name) and id is distinct from p_id limit 1;
  if v_dup is not null then raise exception 'Bu adla bir marka zaten var: % — listeden seçebilirsiniz', v_dup using errcode = '23505'; end if;
  if p_id is null then
    insert into public.brands(business_id, name, active) values (p_business, v_name, p_active) returning id into v_id;
    perform app.audit(p_business, 'marka_ekle', 'brands', v_id::text, null, jsonb_build_object('name', v_name));
  else
    if app.role_in(p_business) <> 'yonetici' then raise exception 'Markayı yalnızca yönetici değiştirebilir' using errcode = '42501'; end if;
    update public.brands set name = v_name, active = p_active where id = p_id and business_id = p_business returning id into v_id;
    if v_id is null then raise exception 'Marka bulunamadı' using errcode = 'P0002'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'Bu adla bir marka zaten var: %', v_name using errcode = '23505';
end $$;

create or replace function public.upsert_category(p_business uuid, p_name text, p_id uuid default null, p_active boolean default true)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'); v_dup text;
begin
  if not app.can_product(p_business) then raise exception 'Kategori eklemek için yetkiniz yok (ürün düzenleme yetkisi gerekir)' using errcode = '42501'; end if;
  if v_name = '' then raise exception 'Kategori adı boş olamaz' using errcode = '22023'; end if;
  if length(v_name) > 60 then raise exception 'Kategori adı en fazla 60 karakter olabilir' using errcode = '22023'; end if;
  select name into v_dup from public.categories
   where business_id = p_business and lower(name) = lower(v_name) and id is distinct from p_id limit 1;
  if v_dup is not null then raise exception 'Bu adla bir kategori zaten var: % — listeden seçebilirsiniz', v_dup using errcode = '23505'; end if;
  if p_id is null then
    insert into public.categories(business_id, name, active) values (p_business, v_name, p_active) returning id into v_id;
    perform app.audit(p_business, 'kategori_ekle', 'categories', v_id::text, null, jsonb_build_object('name', v_name));
  else
    if app.role_in(p_business) <> 'yonetici' then raise exception 'Kategoriyi yalnızca yönetici değiştirebilir' using errcode = '42501'; end if;
    update public.categories set name = v_name, active = p_active where id = p_id and business_id = p_business returning id into v_id;
    if v_id is null then raise exception 'Kategori bulunamadı' using errcode = 'P0002'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'Bu adla bir kategori zaten var: %', v_name using errcode = '23505';
end $$;

-- upsert_product: kap ürününe fiyat
CREATE OR REPLACE FUNCTION public.upsert_product(p_business uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_id      uuid := nullif(p->>'id', '')::uuid;
  v_old     public.products;
  v_base    uuid;
  v_unit    jsonb;
  v_uid     uuid;
  v_ex      public.product_units;
  v_keep    uuid[] := '{}';
  v_bc      jsonb;
  v_empty   public.products;
  v_is_cont boolean := coalesce((p->>'is_container')::boolean, false);
  v_dep     numeric := nullif(p->>'deposit_amount', '')::numeric;
  v_emp_id  uuid := nullif(p->>'empty_product_id', '')::uuid;
begin
  -- Yönetici veya ürün düzenleme yetkilisi (F-42, D-118). Kap/ambalaj ürününe de satış fiyatı verilebilir (D-01a)
  if not app.can_product(p_business) then
    raise exception 'Ürün düzenleme yetkiniz yok' using errcode = '42501';
  end if;

  if coalesce(trim(p->>'code'), '') = '' or coalesce(trim(p->>'name'), '') = '' then
    raise exception 'Ürün kodu ve adı zorunludur' using errcode = '22023';
  end if;
  if v_emp_id is not null then
    select * into v_empty from public.products where id = v_emp_id and business_id = p_business;
    if v_empty.id is null or not v_empty.is_container then
      raise exception 'Bağlı boş kap ürünü geçersiz; "boş kap" olarak tanımlı bir ürün seçin' using errcode = '22023';
    end if;
  end if;
  if exists (select 1 from public.products where business_id = p_business
              and lower(code) = lower(trim(p->>'code')) and id is distinct from v_id) then
    raise exception 'Bu ürün kodu zaten kullanılıyor: %', p->>'code' using errcode = '23505';
  end if;
  if v_dep is not null and v_emp_id is null then
    raise exception 'Depozitolu ürün için boş kap ürünü seçilmelidir (D-01)' using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.products(business_id, code, name, brand_id, category_id, base_unit_name, vat_rate,
                                critical_level, is_container, deposit_amount, empty_product_id, active)
    values (p_business, trim(p->>'code'), trim(p->>'name'),
            nullif(p->>'brand_id', '')::uuid, nullif(p->>'category_id', '')::uuid,
            coalesce(nullif(trim(p->>'base_unit_name'), ''), 'Adet'),
            coalesce((p->>'vat_rate')::smallint, 1),
            nullif(p->>'critical_level', '')::int, v_is_cont, v_dep, v_emp_id,
            coalesce((p->>'active')::boolean, true))
    returning id into v_id;
    insert into public.product_units(business_id, product_id, name, factor, is_base, sort)
    values (p_business, v_id, coalesce(nullif(trim(p->>'base_unit_name'), ''), 'Adet'), 1, true, 0)
    returning id into v_base;
    insert into public.product_costs(product_id, business_id) values (v_id, p_business);
  else
    select * into v_old from public.products where id = v_id and business_id = p_business for update;
    if v_old.id is null then raise exception 'Ürün bulunamadı' using errcode = 'P0002'; end if;
    update public.products set
      code = trim(p->>'code'), name = trim(p->>'name'),
      brand_id = nullif(p->>'brand_id', '')::uuid, category_id = nullif(p->>'category_id', '')::uuid,
      base_unit_name = coalesce(nullif(trim(p->>'base_unit_name'), ''), base_unit_name),
      vat_rate = coalesce((p->>'vat_rate')::smallint, vat_rate),
      critical_level = nullif(p->>'critical_level', '')::int,
      is_container = v_is_cont, deposit_amount = v_dep, empty_product_id = v_emp_id,
      active = coalesce((p->>'active')::boolean, active)
    where id = v_id;
    select id into v_base from public.product_units where product_id = v_id and is_base;
    update public.product_units set name = (select base_unit_name from public.products where id = v_id)
     where id = v_base;
  end if;

  -- Temel birim fiyatı
  if p ? 'base_price' then
    perform app.price_or_request(v_base, nullif(p->>'base_price', '')::numeric);
  end if;
  v_keep := array[v_base];

  -- Ek birimler
  if p ? 'units' then
    for v_unit in select * from jsonb_array_elements(coalesce(p->'units', '[]'::jsonb)) loop
      v_uid := nullif(v_unit->>'id', '')::uuid;
      if coalesce((v_unit->>'factor')::int, 0) < 2 then
        raise exception 'Ek birim çarpanı 1''den büyük tam sayı olmalıdır (B-02): %', v_unit->>'name' using errcode = '22023';
      end if;
      if v_uid is null then
        -- Aynı ad + çarpanla aktif bir birim varsa onu kullan
        select * into v_ex from public.product_units
         where product_id = v_id and not is_base and active and lower(name) = lower(trim(v_unit->>'name'));
        if v_ex.id is not null and v_ex.factor <> (v_unit->>'factor')::int then
          -- B-06: eski birimi pasife al, yenisini oluştur
          update public.product_units set active = false where id = v_ex.id;
          v_ex := null;
        end if;
        if v_ex.id is null then
          insert into public.product_units(business_id, product_id, name, factor, sort, active)
          values (p_business, v_id, trim(v_unit->>'name'), (v_unit->>'factor')::int,
                  coalesce((v_unit->>'sort')::smallint, 1), coalesce((v_unit->>'active')::boolean, true))
          returning id into v_uid;
        else
          v_uid := v_ex.id;
        end if;
      else
        update public.product_units set name = trim(v_unit->>'name'),
               factor = (v_unit->>'factor')::int,
               active = coalesce((v_unit->>'active')::boolean, true)
         where id = v_uid and product_id = v_id and not is_base;
        if not found then raise exception 'Birim bulunamadı' using errcode = 'P0002'; end if;
      end if;
      perform app.price_or_request(v_uid, nullif(v_unit->>'price', '')::numeric);
      if coalesce((v_unit->>'active')::boolean, true) then v_keep := v_keep || v_uid; end if;
    end loop;
    update public.product_units set active = false
     where product_id = v_id and not is_base and active and not (id = any(v_keep));
    if (select count(*) from public.product_units where product_id = v_id and not is_base and active) > 2 then
      raise exception 'Bir ürünün en fazla 2 aktif ek birimi olabilir (B-02)' using errcode = '22023';
    end if;
  end if;

  -- Barkodlar
  if p ? 'barcodes' then
    delete from public.product_barcodes where product_id = v_id;
    for v_bc in select * from jsonb_array_elements(coalesce(p->'barcodes', '[]'::jsonb)) loop
      begin
        insert into public.product_barcodes(business_id, product_id, unit_id, barcode)
        values (p_business, v_id,
                coalesce(nullif(v_bc->>'unit_id', '')::uuid,
                         (select id from public.product_units where product_id = v_id and active
                            and lower(name) = lower(v_bc->>'unit_name') limit 1)),
                trim(v_bc->>'barcode'));
      exception when unique_violation then
        raise exception 'Barkod başka bir üründe kayıtlı: %', v_bc->>'barcode' using errcode = '23505';
      end;
    end loop;
  end if;

  return v_id;
end $function$
;

-- set_unit_price: kap ürününe fiyat
CREATE OR REPLACE FUNCTION public.set_unit_price(p_unit uuid, p_price numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_bid uuid; v_cont boolean;
begin
  select u.business_id, pr.is_container into v_bid, v_cont
    from public.product_units u join public.products pr on pr.id = u.product_id where u.id = p_unit;
  if v_bid is null then raise exception 'Birim bulunamadı' using errcode = 'P0002'; end if;
  perform app.require_role(v_bid, 'yonetici');
  if p_price < 0 then raise exception 'Fiyat negatif olamaz' using errcode = '22023'; end if;
  perform app.set_unit_price(p_unit, p_price);
end $function$
;

-- save_order: kap ürünü siparişe eklenir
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
  if v_role = 'bayi' and c.id <> v_me and c.owner_dealer_id is distinct from v_me then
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
  end if;

  select * into o from public.orders where id = v_id for update;
  if o.id is null then
    insert into public.orders(id, business_id, no, customer_id, delivery_date, assignee, address, note, price_list, created_by,
                              status, source, dealer_customer_id, requested_dealer_id)
    values (v_id, p_business, app.next_number(p_business, 'siparis'), c.id, v_date,
            case when v_self then null else coalesce(v_assignee, c.default_assignee) end,
            coalesce(nullif(trim(p->>'address'), ''), c.address), nullif(trim(p->>'note'), ''), app.order_list(c.price_list), auth.uid(),
            v_status, case v_role when 'musteri' then 'online' when 'bayi' then 'bayi' else 'ofis' end,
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
  return jsonb_build_object('id', o.id, 'no', o.no, 'status', o.status, 'special_prices', v_special);
end $function$
;

-- complete_sale_core: kap ürünü satılır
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
    -- D-01a: kap/ambalaj ürünü (ör. boş/farklı damacana) fiyatı tanımlıysa satılabilir; fiyat yoksa aşağıdaki fiyat kontrolü durdurur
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

select app.apply_grants();

select 'SONUC: fd101=' || coalesce((select code || ' kap=' || is_container || ' fiyat=' || coalesce((select price::text from public.product_units u where u.product_id = p.id and u.is_base), 'yok') from public.products p where code = 'FD-101'), '-')
    || ' | kap_kontrolu_kalkti=' || (position('Boş kap ürünü satılamaz' in pg_get_functiondef('app.complete_sale_core(uuid,jsonb,public.member_role,boolean)'::regprocedure)) = 0)
    || ' | siparis=' || (position('is_container' in pg_get_functiondef('public.save_order(uuid,jsonb)'::regprocedure)) = 0) as sonuc;
commit;
