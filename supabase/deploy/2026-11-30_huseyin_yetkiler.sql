-- 30.11 (D-121): Hüseyin Topaloğlu için geçici ve onaylı yetkiler (0054)
-- • 'stok' ve 'gecmis_kayit' geçici yetkileri: 30.04.2027 gün sonuna kadar (Europe/Istanbul) → valid_until 01.05.2027 00:00 +03.
-- • Ürün ekleme: mevcut ürün düzenleme yetkisi (can_product) yeterli; fiyat değişiklikleri artık kurucu onayına gider.
begin;

-- 0054: Hüseyin için geçici ve onaylı yetkiler (kullanıcı 30.11, D-121, Y-10..Y-12)
-- 1) member_grants: kişiye özel, BİTİŞ TARİHLİ geçici yetkiler. Bitiş tek yerde (valid_until) tutulur;
--    tüm veritabanı kontrolleri app.has_grant, arayüz my_grants üzerinden aynı satırı okur.
--    'stok'          : stok sayımını kurucu (yönetici) onayı beklemeden onaylayıp stoğa işleme
--    'gecmis_kayit'  : geçmiş bakiye düzeltmesi (cari açılış bakiyesi, müşteri kap bakiyesi)
-- 2) price_change_requests: yönetici olmayan ürün düzenleyicinin fiyat değişikliği kurucu onayına gider;
--    onaylanana kadar satış fiyatı değişmez. Birim başına tek bekleyen istek (mükerrer kayıt yok).

create table if not exists public.member_grants (
  membership_id uuid not null references public.memberships(id) on delete cascade,
  business_id   uuid not null references public.businesses(id),
  grant_key     text not null check (grant_key in ('stok', 'gecmis_kayit')),
  valid_until   timestamptz not null,
  note          text,
  granted_by    uuid,
  created_at    timestamptz not null default now(),
  primary key (membership_id, grant_key)
);
create index if not exists member_grants_business on public.member_grants(business_id);
alter table public.member_grants enable row level security;
drop policy if exists member_grants_select on public.member_grants;
create policy member_grants_select on public.member_grants for select to authenticated
  using (business_id in (select unnest(app.role_businesses(array['yonetici']::public.member_role[])))
         or membership_id in (select m.id from public.memberships m where m.user_id = auth.uid()));

-- Geçici yetki geçerli mi? (aktif üyelik + bitiş zamanından önce). Tek kaynak.
create or replace function app.has_grant(p_business uuid, p_key text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.member_grants g join public.memberships m on m.id = g.membership_id
                  where g.business_id = p_business and g.grant_key = p_key and m.user_id = auth.uid() and m.active
                    and now() < g.valid_until)
$$;

-- Oturumdaki kullanıcının geçerli geçici yetkileri (arayüz bunu kullanır; tarih yorumu veritabanında)
create or replace function public.my_grants(p_business uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('key', g.grant_key, 'valid_until', g.valid_until) order by g.grant_key), '[]'::jsonb)
    from public.member_grants g join public.memberships m on m.id = g.membership_id
   where g.business_id = p_business and m.user_id = auth.uid() and m.active and now() < g.valid_until
$$;

-- Fiyat değişikliği onay istekleri
create table if not exists public.price_change_requests (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses(id),
  product_id    uuid not null references public.products(id) on delete cascade,
  unit_id       uuid not null references public.product_units(id) on delete cascade,
  old_price     numeric(12,2),
  new_price     numeric(12,2),
  status        text not null default 'bekliyor' check (status in ('bekliyor', 'onaylandi', 'reddedildi', 'iptal')),
  requested_by  uuid not null,
  requested_at  timestamptz not null default now(),
  decided_by    uuid,
  decided_at    timestamptz,
  decision_note text
);
create unique index if not exists price_change_one_pending on public.price_change_requests(unit_id) where status = 'bekliyor';
create index if not exists price_change_business on public.price_change_requests(business_id, status, requested_at desc);
create index if not exists price_change_requester on public.price_change_requests(requested_by, requested_at desc);
alter table public.price_change_requests enable row level security;
drop policy if exists price_change_select on public.price_change_requests;
create policy price_change_select on public.price_change_requests for select to authenticated
  using (business_id in (select unnest(app.role_businesses(array['yonetici']::public.member_role[])))
         or requested_by = auth.uid());

-- Fiyatı uygula (yönetici) ya da onaya gönder (diğer ürün düzenleyiciler). upsert_product bunu çağırır.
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
  select new_price into v_old from public.price_change_requests where unit_id = p_unit and status = 'bekliyor';
  if found and v_old is not distinct from p_price then return; end if;  -- aynı öneri zaten bekliyor
  insert into public.price_change_requests(business_id, product_id, unit_id, old_price, new_price, requested_by)
  values (u.business_id, u.product_id, p_unit, u.price, p_price, auth.uid())
  on conflict (unit_id) where status = 'bekliyor'
  do update set new_price = excluded.new_price, old_price = excluded.old_price,
                requested_by = excluded.requested_by, requested_at = now()
  returning id into v_id;
  perform app.audit(u.business_id, 'fiyat_onay_istegi', 'price_change_requests', v_id::text,
                    jsonb_build_object('unit_id', p_unit, 'price', u.price), jsonb_build_object('unit_id', p_unit, 'price', p_price));
end $$;

-- Kurucu (yönetici) kararı. Satır kilidi + durum kontrolü: aynı istek iki kez uygulanamaz.
create or replace function public.decide_price_request(p_id uuid, p_approve boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.price_change_requests; u public.product_units;
begin
  select * into r from public.price_change_requests where id = p_id for update;
  if r.id is null then raise exception 'Onay isteği bulunamadı' using errcode = 'P0002'; end if;
  perform app.require_role(r.business_id, 'yonetici');
  if r.status <> 'bekliyor' then raise exception 'Bu istek zaten sonuçlandı' using errcode = 'P0001'; end if;
  if p_approve then
    select * into u from public.product_units where id = r.unit_id;
    if u.id is null or not u.active then raise exception 'Birim artık kullanılmıyor; isteği reddedin' using errcode = 'P0001'; end if;
    perform app.set_unit_price(r.unit_id, r.new_price, 'manuel');
  end if;
  update public.price_change_requests
     set status = case when p_approve then 'onaylandi' else 'reddedildi' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '')
   where id = p_id;
  perform app.audit(r.business_id, case when p_approve then 'fiyat_onay' else 'fiyat_red' end, 'price_change_requests', p_id::text,
                    jsonb_build_object('price', r.old_price, 'current', u.price),
                    jsonb_build_object('price', case when p_approve then r.new_price else r.old_price end, 'onerilen', r.new_price,
                                       'isteyen', r.requested_by, 'istek_zamani', r.requested_at, 'not', p_note));
  return jsonb_build_object('status', case when p_approve then 'onaylandi' else 'reddedildi' end);
end $$;

-- İsteyen kişi bekleyen isteğini geri çekebilir
create or replace function public.cancel_price_request(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.price_change_requests;
begin
  select * into r from public.price_change_requests where id = p_id for update;
  if r.id is null or r.requested_by <> auth.uid() then raise exception 'Onay isteği bulunamadı' using errcode = 'P0002'; end if;
  if r.status <> 'bekliyor' then raise exception 'Bu istek zaten sonuçlandı' using errcode = 'P0001'; end if;
  update public.price_change_requests set status = 'iptal', decided_by = auth.uid(), decided_at = now() where id = p_id;
  perform app.audit(r.business_id, 'fiyat_istek_iptal', 'price_change_requests', p_id::text, null, null);
end $$;

-- upsert_product: fiyat değişikliği yönetici dışındakiler için onaya gider (Y-11)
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
  -- Yönetici veya ürün düzenleme yetkilisi (F-42, D-118)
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
    perform app.price_or_request(v_base, case when v_is_cont then null else nullif(p->>'base_price', '')::numeric end);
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
      perform app.price_or_request(v_uid, case when v_is_cont then null else nullif(v_unit->>'price', '')::numeric end);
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

-- set_opening_balance: yönetici veya geçici 'gecmis_kayit' yetkisi (Y-12)
CREATE OR REPLACE FUNCTION public.set_opening_balance(p_business uuid, p_customer uuid, p_amount numeric, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_cur numeric; v_diff numeric;
begin
  if not (app.role_in(p_business) = 'yonetici' or app.has_grant(p_business, 'gecmis_kayit')) then
    raise exception 'Bu işlem için yetkiniz yok' using errcode = '42501';
  end if;
  if not exists (select 1 from public.customers where id = p_customer and business_id = p_business) then
    raise exception 'Müşteri bulunamadı' using errcode = 'P0002';
  end if;
  if p_amount is null or abs(p_amount) > 100000000 then raise exception 'Geçersiz tutar' using errcode = '22023'; end if;
  select coalesce(sum(amount), 0) into v_cur from public.customer_ledger where customer_id = p_customer and type = 'acilis';
  v_diff := round(p_amount, 2) - v_cur;
  if v_diff <> 0 then
    insert into public.customer_ledger(business_id, customer_id, type, amount, ref_type, note, created_by)
    values (p_business, p_customer, 'acilis', v_diff, 'acilis_duzeltme',
            coalesce(nullif(trim(coalesce(p_note, '')), ''), case when p_amount = 0 then 'Açılış bakiyesi sıfırlandı' else 'Açılış bakiyesi düzeltildi' end),
            auth.uid());
    perform app.audit(p_business, 'acilis_duzeltme', 'customers', p_customer::text,
                      jsonb_build_object('acilis', v_cur), jsonb_build_object('acilis', round(p_amount, 2), 'not', p_note));
  end if;
  return jsonb_build_object('previous', v_cur, 'current', round(p_amount, 2));
end $function$
;


-- opening_balance: yönetici veya geçici 'gecmis_kayit' yetkisi (Y-12)
CREATE OR REPLACE FUNCTION public.opening_balance(p_customer uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_b uuid;
begin
  select business_id into v_b from public.customers where id = p_customer;
  if v_b is null then return null; end if;
  if not (app.role_in(v_b) = 'yonetici' or app.has_grant(v_b, 'gecmis_kayit')) then
    raise exception 'Bu işlem için yetkiniz yok' using errcode = '42501';
  end if;
  return (select coalesce(sum(amount), 0) from public.customer_ledger where customer_id = p_customer and type = 'acilis');
end $function$
;


-- set_customer_containers: yönetici veya geçici 'gecmis_kayit' yetkisi (Y-12)
CREATE OR REPLACE FUNCTION public.set_customer_containers(p_customer uuid, p_product uuid, p_qty integer, p_deposit_paid numeric DEFAULT 0, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_bid uuid;
  pr    public.products;
  v_cur int;
  v_delta int;
begin
  select business_id into v_bid from public.customers where id = p_customer;
  if v_bid is null then raise exception 'Müşteri bulunamadı' using errcode = 'P0002'; end if;
  if not (app.role_in(v_bid) = 'yonetici' or app.has_grant(v_bid, 'gecmis_kayit')) then
    raise exception 'Bu işlem için yetkiniz yok' using errcode = '42501';
  end if;
  pr := app.product_in_business(v_bid, p_product);
  if pr.deposit_amount is null then raise exception 'Bu ürün depozitolu değil' using errcode = '22023'; end if;
  if p_qty is null or p_qty < 0 then raise exception 'Kap sayısı geçersiz' using errcode = '22023'; end if;
  if coalesce(p_deposit_paid, 0) < 0 then raise exception 'Depozito tutarı negatif olamaz' using errcode = '22023'; end if;
  perform 1 from public.customers where id = p_customer for update;
  select coalesce(sum(qty), 0) into v_cur from public.container_ledger where customer_id = p_customer and product_id = pr.id;
  v_delta := p_qty - v_cur;
  if v_delta = 0 then
    return jsonb_build_object('qty', v_cur, 'changed', false);
  end if;
  insert into public.container_ledger(business_id, customer_id, product_id, qty, amount, type, ref_type, created_by)
  values (v_bid, p_customer, pr.id, v_delta, round(coalesce(p_deposit_paid, 0), 2), 'acilis', 'duzeltme', auth.uid());
  perform app.audit(v_bid, 'kap_sayisi_duzeltme', 'customers', p_customer::text,
                    jsonb_build_object('product_id', pr.id, 'qty', v_cur),
                    jsonb_build_object('product_id', pr.id, 'qty', p_qty, 'deposit_paid', p_deposit_paid, 'note', p_note));
  return jsonb_build_object('qty', p_qty, 'changed', true, 'delta', v_delta);
end $function$
;


-- approve_stock_count: geçici stok yetkisi (Y-10)
CREATE OR REPLACE FUNCTION public.approve_stock_count(p_count uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare c public.stock_counts; l record; v_moved int; v_diff int; v_n int := 0; v_total int := 0; v_have int; v_need int; v_grant boolean;
begin
  select * into c from public.stock_counts where id = p_count for update;
  if c.id is null then raise exception 'Sayım bulunamadı' using errcode = 'P0002'; end if;
  -- Geçici 'stok' yetkisi: kurucu onayı beklemeden onaylayıp stoğa işler (Y-10)
  v_grant := app.has_grant(c.business_id, 'stok');
  if v_grant then
    perform app.require_role(c.business_id, 'yonetici', 'depo');
  else
    perform app.require_role(c.business_id, 'yonetici');
  end if;
  if not v_grant and not app.is_count_approver(c.business_id, auth.uid()) then
    raise exception 'Sayım onayı için yetkili değilsiniz (Ayarlar → Sayım onaylayanlar)' using errcode = '42501';
  end if;
  if c.status = 'acik' then raise exception 'Sayım henüz onaya gönderilmedi' using errcode = 'P0001'; end if;
  if c.status <> 'onayda' then raise exception 'Sayım zaten kapanmış' using errcode = 'P0001'; end if;
  if exists (select 1 from public.stock_count_approvals where count_id = p_count and user_id = auth.uid()) then
    raise exception 'Bu sayımı zaten onayladınız; diğer yöneticinin onayı bekleniyor' using errcode = 'P0001';
  end if;
  insert into public.stock_count_approvals(count_id, business_id, user_id) values (p_count, c.business_id, auth.uid());
  perform app.audit(c.business_id, 'sayim_onay_ver', 'stock_counts', p_count::text, null,
                    case when v_grant then jsonb_build_object('gecici_stok_yetkisi', true) end);
  select count(*) into v_have from public.stock_count_approvals a where a.count_id = p_count and app.is_count_approver(c.business_id, a.user_id);
  v_need := app.count_approvals_required(c.business_id);
  if v_have < v_need and not v_grant then
    return jsonb_build_object('applied', false, 'approvals', v_have, 'required', v_need);
  end if;

  for l in select * from public.stock_count_lines where count_id = p_count and counted_qty is not null order by product_id loop
    select coalesce(sum(qty), 0) into v_moved from public.stock_movements
     where product_id = l.product_id and location_id = c.location_id and id > c.snapshot_movement_id;
    v_diff := l.counted_qty - (l.snapshot_qty + v_moved);
    update public.stock_count_lines set moved_during = v_moved, diff = v_diff where count_id = p_count and product_id = l.product_id;
    if v_diff <> 0 then
      perform app.post_stock(c.business_id, c.location_id, l.product_id, v_diff, 'sayim_duzeltme', 'stock_count', p_count);
      v_n := v_n + 1; v_total := v_total + v_diff;
    end if;
  end loop;
  update public.stock_counts set status = 'onaylandi', decided_by = auth.uid(), decided_at = now() where id = p_count;
  perform app.audit(c.business_id, 'sayim_onay', 'stock_counts', p_count::text, null,
                    jsonb_build_object('adjusted_products', v_n, 'net_diff', v_total, 'approvals', v_have));
  return jsonb_build_object('applied', true, 'approvals', v_have, 'required', v_need, 'adjusted_products', v_n, 'net_diff', v_total);
end $function$
;


select app.apply_grants();

do $$
declare m public.memberships;
begin
  select * into m from public.memberships where username = 'htopal' and role = 'sevkiyat' and active;
  if m.id is null then raise exception 'Hüseyin (htopal) bulunamadı'; end if;
  if not m.can_product then raise exception 'Hüseyin''in ürün düzenleme yetkisi kapalı'; end if;
  insert into public.member_grants(membership_id, business_id, grant_key, valid_until, note)
  values (m.id, m.business_id, 'stok', '2027-05-01 00:00:00+03', 'Kullanıcı isteği 30.11.2026: 30.04.2027 gün sonuna kadar onaysız stok güncelleme'),
         (m.id, m.business_id, 'gecmis_kayit', '2027-05-01 00:00:00+03', 'Kullanıcı isteği 30.11.2026: 30.04.2027 gün sonuna kadar geçmiş bakiye düzeltme')
  on conflict (membership_id, grant_key) do update set valid_until = excluded.valid_until, note = excluded.note;
  perform app.audit(m.business_id, 'gecici_yetki', 'memberships', m.id::text, null,
                    jsonb_build_object('stok', '2027-05-01 00:00+03', 'gecmis_kayit', '2027-05-01 00:00+03'));
end $$;

select 'SONUC: ' || string_agg(m.display_name || ' ' || g.grant_key || ' -> ' || to_char(g.valid_until at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI'), ' ; ' order by g.grant_key)
    || ' | fn=' || (select count(*) from pg_proc where proname in ('decide_price_request', 'my_grants', 'price_or_request', 'has_grant'))
  from public.member_grants g join public.memberships m on m.id = g.membership_id;
commit;
