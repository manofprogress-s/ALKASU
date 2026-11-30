-- Bayi hızlı sipariş (B-20..B-23, D-125)
begin;
select test.fixture();
create function test.u_ibrahim() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-0000000000e1'::uuid $$;
create function test.u_yildiz() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-0000000000e2'::uuid $$;
create function test.mid(p_user uuid) returns uuid language sql stable security definer as $$ select id from public.memberships where user_id = p_user $$;
create function test.ord(p_id uuid) returns public.orders language sql stable security definer as $$ select * from public.orders where id = p_id $$;
create function test.n_orders(p_cust text) returns bigint language sql stable security definer as $$ select count(*) from public.orders where customer_id = test.cust(p_cust) $$;
create function test.dm(p_qty int) returns jsonb language sql stable security definer as $$
  select jsonb_build_array(jsonb_build_object('product_id', test.pid('DM-001'), 'unit_id', test.unit('DM-001', 'Damacana'), 'qty', p_qty)) $$;
grant execute on all functions in schema test to authenticated;

insert into auth.users(id, email) values (test.u_ibrahim(), 'i@test'), (test.u_yildiz(), 'y@test');
select test.login(test.u_admin());
select public.upsert_customer(test.biz(), '{"code":"B001","name":"Sağlam Ticaret","channel":"bayi","price_list":"bayi"}'::jsonb);
select public.upsert_customer(test.biz(), '{"code":"B002","name":"Yıldız Ticaret","channel":"bayi","price_list":"bayi"}'::jsonb);
select public.upsert_customer(test.biz(), '{"code":"K900","name":"Özlem Civelek","channel":"perakende","phone":"05321112233","address":"Uzunbey Mah. 5"}'::jsonb);
select public.upsert_customer(test.biz(), '{"code":"K901","name":"Özlem Civelek","channel":"kurumsal","price_list":"kurumsal","address":"Kartepe OSB"}'::jsonb);
select public.add_member(test.biz(), test.u_ibrahim(), 'bayi', 'İbrahim', test.cust('B001'), null, false);
select public.add_member(test.biz(), test.u_yildiz(), 'bayi', 'Yıldız', test.cust('B002'), null, false);
select test.logout();
insert into public.member_grants(membership_id, business_id, grant_key, valid_until) values (test.mid(test.u_ibrahim()), test.biz(), 'bayi_tum_musteri', 'infinity');

-- 1) Sağlam tüm ev ve kurumsal müşterileri ad/telefon/adresle bulur; aynı isimli iki müşteri ayrı satırlarda (adresleriyle) döner
select test.login(test.u_ibrahim());
select test.eq((select count(*) from public.dealer_search_customers(test.biz(), 'özlem civelek'))::int, 2, 'Aynı isimli iki müşteri ayrı ayrı bulunur');
select test.eq((select name from public.dealer_search_customers(test.biz(), '0532 111 22 33')), 'Özlem Civelek', 'Telefonla bulunur');
select test.eq((select code from public.dealer_search_customers(test.biz(), 'uzunbey')), 'K900', 'Adresle bulunur');
-- 2) Başka bayi bu yetkiyi almaz
select test.login(test.u_yildiz());
select test.eq((select count(*) from public.dealer_search_customers(test.biz(), 'özlem'))::int, 0, 'Yetkisiz bayi tüm müşterileri göremez');
select test.throws($$select public.dealer_quick_order(test.biz(), jsonb_build_object('id', gen_random_uuid(), 'customer_id', test.cust('K900'), 'items', test.dm(2)))$$,
  '%size ait değil%', 'Yetkisiz bayi başka müşteriye sipariş giremez');

-- 3) Sağlam hızlı sipariş: 2 damacana; kendi teslimatı, kaynak 'bayi'
select test.login(test.u_ibrahim());
select test.eq((public.dealer_quick_order(test.biz(), jsonb_build_object('id', 'aaaaaaaa-0000-0000-0000-0000000000b1', 'customer_id', test.cust('K900'),
  'address', 'Uzunbey Mah. 5', 'items', test.dm(2)))->>'duplicate')::boolean, false, 'Hızlı sipariş kaydedildi');
select test.eq((test.ord('aaaaaaaa-0000-0000-0000-0000000000b1')).source, 'bayi', 'Kaynak: bayinin kendisi');
select test.eq((test.ord('aaaaaaaa-0000-0000-0000-0000000000b1')).dealer_customer_id, test.cust('B001'), 'Teslim eden: Sağlam Ticaret');
select test.eq((test.ord('aaaaaaaa-0000-0000-0000-0000000000b1')).status, 'acik', 'Açık sipariş');
-- 8) Mükerrer: aynı kimlikle tekrar → yeni kayıt yok; 15 dk içinde aynı içerik → uyarı
select test.eq((public.dealer_quick_order(test.biz(), jsonb_build_object('id', 'aaaaaaaa-0000-0000-0000-0000000000b1', 'customer_id', test.cust('K900'), 'items', test.dm(2)))->>'duplicate')::boolean, true, 'Aynı gönderim mükerrer bildirilir');
select test.eq((public.dealer_quick_order(test.biz(), jsonb_build_object('id', gen_random_uuid(), 'customer_id', test.cust('K900'), 'items', test.dm(2)))->>'similar')::boolean, true, 'Aynı içerikli yeni sipariş uyarı verir');
select test.eq(test.n_orders('K900'), 1::bigint, 'Mükerrer sipariş oluşmadı');
select test.eq((public.dealer_quick_order(test.biz(), jsonb_build_object('id', gen_random_uuid(), 'customer_id', test.cust('K900'), 'items', test.dm(2), 'confirm_duplicate', true))->>'duplicate')::boolean, false, 'Açık onayla ikinci sipariş girilebilir');
-- Fiyatı tanımsız ürün: sıfır fiyatlı sipariş oluşmaz
select test.throws($$select public.dealer_quick_order(test.biz(), jsonb_build_object('id', gen_random_uuid(), 'customer_id', test.cust('K901'),
  'items', jsonb_build_array(jsonb_build_object('product_id', test.pid('BK-001'), 'unit_id', test.unit('BK-001', 'Adet'), 'qty', 1))))$$, '%fiyatı tanımlı değil%', 'Fiyatsız ürünle sipariş oluşmaz');

-- 4) Bayi siparişi bayi hesabında ve yönetimde görünür
select test.ok(exists (select 1 from public.orders where id = 'aaaaaaaa-0000-0000-0000-0000000000b1'), 'Bayi kendi siparişini görür');
select test.ok(exists (select 1 from public.customers where id = test.cust('K900')), 'Bayi sipariş verdiği müşteriyi görür');
select test.login(test.u_yildiz());
select test.ok(not exists (select 1 from public.orders where id = 'aaaaaaaa-0000-0000-0000-0000000000b1'), 'Başka bayi göremez');
select test.throws($$select public.dealer_complete_order('aaaaaaaa-0000-0000-0000-0000000000b1')$$, '%atanmamış%', 'Başka bayi kapatamaz');
select test.login(test.u_admin());
select test.ok(exists (select 1 from public.orders where id = 'aaaaaaaa-0000-0000-0000-0000000000b1' and source = 'bayi'), 'Yönetici bayi siparişini görür');

-- 5) Yönetici bayi adına sipariş girer: kaynak 'bayi_adina', bayi kayıtlı
select public.save_order(test.biz(), jsonb_build_object('id', 'aaaaaaaa-0000-0000-0000-0000000000b2', 'customer_id', test.cust('K901'),
  'dealer_customer_id', test.cust('B001'), 'items', test.dm(3)));
select test.eq((test.ord('aaaaaaaa-0000-0000-0000-0000000000b2')).source, 'bayi_adina', 'Yönetici bayi adına girdi');
select test.eq((test.ord('aaaaaaaa-0000-0000-0000-0000000000b2')).dealer_customer_id, test.cust('B001'), 'Bayi kayıtta');
select test.eq((test.ord('aaaaaaaa-0000-0000-0000-0000000000b2')).assignee, null::uuid, 'Personel ataması yok');
select test.ok((select count(*) from audit.log where action = 'siparis_kayit' and record_id = 'aaaaaaaa-0000-0000-0000-0000000000b2') = 1, 'Kayıt denetimde');

-- 9/10) Bayi kendi siparişini kapatır; stok ve cari değişmez (bayi kendi stoğundan teslim eder, mevcut kural)
select test.login(test.u_ibrahim());
create temp table t0 as select test.stock('DM-001') as stok, test.balance('K900') as bak;
grant select on t0 to authenticated;
select public.dealer_complete_order('aaaaaaaa-0000-0000-0000-0000000000b1', 'teslim edildi');
select test.eq((test.ord('aaaaaaaa-0000-0000-0000-0000000000b1')).status, 'teslim_edildi', 'Bayi kendi siparişini kapattı');
select test.throws($$select public.dealer_complete_order('aaaaaaaa-0000-0000-0000-0000000000b1')$$, '%açık değil%', 'İkinci kez kapatılamaz');
select test.eq(test.stock('DM-001'), (select stok from t0), 'Stok tutarlı (bayi teslimatı merkez stoğunu düşmez)');
select test.eq(test.balance('K900'), (select bak from t0), 'Cari tutarlı');
select test.login(test.u_admin());
select test.ok((select count(*) from audit.log where action = 'bayi_teslim' and record_id = 'aaaaaaaa-0000-0000-0000-0000000000b1') = 1, 'Teslim kapatma denetimde');
rollback;
