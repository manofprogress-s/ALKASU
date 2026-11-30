-- Kap/ambalaj ürününün siparişi ve satışı (D-01a), marka/kategori yetkisi (F-43)
begin;
select test.fixture();
create function test.mid(p_user uuid) returns uuid language sql stable security definer as $$ select id from public.memberships where user_id = p_user and business_id = test.biz() $$;
create function test.ord(p_id uuid) returns public.orders language sql stable security definer as $$ select * from public.orders where id = p_id $$;
grant execute on all functions in schema test to authenticated;

select test.login(test.u_admin());
-- Fiyatsız kap ürünü siparişe eklenemez (açık mesaj)
select test.throws($$select public.save_order(test.biz(), jsonb_build_object('id', gen_random_uuid(), 'customer_id', test.cust('M001'),
  'items', jsonb_build_array(jsonb_build_object('product_id', test.pid('BK-001'), 'unit_id', test.unit('BK-001', 'Adet'), 'qty', 1))))$$,
  '%fiyatı tanımlı değil%', 'Fiyatsız kap ürünü için açık mesaj');
-- Yönetici kap ürününe fiyat verir (eskiden reddediliyordu)
select public.set_unit_price(test.unit('BK-001', 'Adet'), 50);
select test.eq((select price from public.product_units where id = test.unit('BK-001', 'Adet')), 50::numeric, 'Kap ürününe satış fiyatı verilir');
create temp table t0 as select test.stock('BK-001') as stok, test.balance('M001') as bak;
grant select on t0 to authenticated;
-- Sipariş: ev müşterisine eve teslim fiyatı (gel al 50 + 40 = 90, F-14) → 2 × 90 = 180
select public.save_order(test.biz(), jsonb_build_object('id', 'aaaaaaaa-0000-0000-0000-000000000021', 'customer_id', test.cust('M001'),
  'items', jsonb_build_array(jsonb_build_object('product_id', test.pid('BK-001'), 'unit_id', test.unit('BK-001', 'Adet'), 'qty', 2))));
select test.eq((select sum(qty * unit_price) from public.order_items where order_id = 'aaaaaaaa-0000-0000-0000-000000000021'), 180::numeric, 'Sipariş tutarı 2 × 90 = 180 (eve teslim fiyatı)');
select public.deliver_order(test.biz(), jsonb_build_object('order_id', 'aaaaaaaa-0000-0000-0000-000000000021', 'sale_id', 'bbbbbbbb-0000-0000-0000-000000000021',
  'payments', jsonb_build_array(jsonb_build_object('method', 'veresiye', 'amount', 180))));
select test.eq((test.ord('aaaaaaaa-0000-0000-0000-000000000021')).status, 'teslim_edildi', 'Kap ürünlü sipariş teslim edilir');
select test.eq(test.stock('BK-001'), (select stok from t0) - 2, 'Satılan kap stoğu düşer');
select test.eq(test.balance('M001'), (select bak from t0) + 180, 'Cariye 180 borç yazılır');
select test.ok((select count(*) from public.container_ledger where ref_id = 'bbbbbbbb-0000-0000-0000-000000000021') = 0, 'Kap satışı depozito/kap bakiyesi oluşturmaz');

-- Marka / kategori: ürün düzenleme yetkilisi ekler; aynı ad tekrar açılmaz
select test.login(test.u_satis());
select test.throws($$select public.upsert_brand(test.biz(), 'Yeni Marka')$$, '%yetkiniz yok%', 'Yetkisiz personel marka ekleyemez');
select test.login(test.u_admin());
select public.set_member_product_perm(test.mid(test.u_satis()), true);
select test.login(test.u_satis());
select test.ok(public.upsert_brand(test.biz(), 'Yeni Marka') is not null, 'Ürün düzenleyici marka ekler');
select test.ok(public.upsert_category(test.biz(), 'Sarf Malzeme') is not null, 'Ürün düzenleyici kategori ekler');
select test.throws($$select public.upsert_brand(test.biz(), '  yeni   MARKA ')$$, '%zaten var: Yeni Marka%', 'Aynı marka (büyük/küçük harf, boşluk farkı) tekrar açılmaz');
select test.throws($$select public.upsert_category(test.biz(), 'sarf malzeme')$$, '%zaten var%', 'Aynı kategori tekrar açılmaz');
select test.throws($$select public.upsert_brand(test.biz(), '   ')$$, '%boş olamaz%', 'Boş ad reddedilir');
select test.throws($$select public.upsert_brand(test.biz(), 'X', (select id from public.brands where name = 'Yeni Marka'))$$, '%yalnızca yönetici%', 'Mevcut markayı yalnızca yönetici değiştirir');
select test.eq((select count(*) from public.brands where lower(name) = 'yeni marka')::int, 1, 'Tek kayıt');
rollback;
