-- Teslim edilmiş sipariş düzeltme (O-34), güncel bakiye düzeltme (Y-12), firmaya özel fiyat onayı (Y-13)
begin;
select test.fixture();
create function test.u_huseyin() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-0000000000d1'::uuid $$;
create function test.u_ibrahim() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-0000000000d3'::uuid $$;
create function test.ord(p_id uuid) returns public.orders language sql stable security definer as $$ select * from public.orders where id = p_id $$;
create function test.sale(p_id uuid) returns public.sales language sql stable security definer as $$ select * from public.sales where id = p_id $$;
create function test.mid(p_user uuid) returns uuid language sql stable security definer as $$ select id from public.memberships where user_id = p_user $$;
create function test.cp(p_cust text, p_code text, p_unit text) returns numeric language sql stable security definer as $$
  select price from public.customer_prices where customer_id = test.cust(p_cust) and unit_id = test.unit(p_code, p_unit) $$;
create function test.req(p_cust text, p_code text, p_unit text) returns uuid language sql stable security definer as $$
  select id from public.price_change_requests where customer_id = test.cust(p_cust) and unit_id = test.unit(p_code, p_unit) and status = 'bekliyor' $$;
create function test.items(p_qty int, p_price numeric) returns jsonb language sql stable security definer as $$
  select jsonb_build_array(jsonb_build_object('product_id', test.pid('SU-005'), 'unit_id', test.unit('SU-005', 'Koli'), 'qty', p_qty, 'unit_price', p_price)) $$;
grant execute on all functions in schema test to authenticated;

insert into auth.users(id, email) values (test.u_huseyin(), 'h@test'), (test.u_ibrahim(), 'i@test');
select test.login(test.u_admin());
select public.upsert_customer(test.biz(), '{"code":"B001","name":"Sağlam Ticaret","channel":"bayi","price_list":"bayi"}'::jsonb);
select public.add_member(test.biz(), test.u_huseyin(), 'sevkiyat', 'Hüseyin', null, null, false);
select public.add_member(test.biz(), test.u_ibrahim(), 'bayi', 'İbrahim', test.cust('B001'), null, false);
select test.logout();
update public.customers set unlimited_credit = true where id = test.cust('M001');
select test.login(test.u_admin());

-- Sipariş: 2 koli × 200, teslimde 150 nakit + 250 veresiye
select public.save_order(test.biz(), jsonb_build_object('id', 'aaaaaaaa-0000-0000-0000-000000000011', 'customer_id', test.cust('M001'),
  'items', test.items(2, 200)));
select public.deliver_order(test.biz(), jsonb_build_object('order_id', 'aaaaaaaa-0000-0000-0000-000000000011', 'sale_id', 'bbbbbbbb-0000-0000-0000-000000000011',
  'payments', jsonb_build_array(jsonb_build_object('method', 'nakit', 'amount', 150), jsonb_build_object('method', 'veresiye', 'amount', 250))));
select test.eq(test.balance('M001'), 250::numeric, 'Teslimde 250 veresiye');
create temp table t0 as select test.stock('SU-005') as stok, test.cash_expected() as kasa;
grant select on t0 to authenticated;

-- Yetki: Hüseyin'in kişisel yetkisi yokken düzeltemez
select test.login(test.u_huseyin());
select test.throws($$select public.correct_delivered_order('aaaaaaaa-0000-0000-0000-000000000011', jsonb_build_object('items', test.items(3, 180)))$$,
  '%düzeltme yetkiniz yok%', 'Kişisel yetki olmadan düzeltilemez');
select test.logout();
insert into public.member_grants(membership_id, business_id, grant_key, valid_until) values (test.mid(test.u_huseyin()), test.biz(), 'siparis_duzeltme', 'infinity');
select test.login(test.u_huseyin());

-- Düzeltme: 3 koli × 180 (tek seferlik fiyat) = 540
select test.eq((public.correct_delivered_order('aaaaaaaa-0000-0000-0000-000000000011', jsonb_build_object('items', test.items(3, 180), 'note', 'miktar düzeltildi'))->>'new_total')::numeric,
  540::numeric, 'Yeni tutar 540');
select test.eq(test.balance('M001'), 390::numeric, 'Cari = yeni tutar 540 − teslimde alınan 150 (yalnızca fark yansır)');
select test.eq(test.stock('SU-005'), (select stok from t0) - 24, 'Stok bir koli (24 şişe) daha düştü');
select test.eq(test.cash_expected(), (select kasa from t0), 'Kasa tahsilatı değişmedi');
select test.eq((test.sale('bbbbbbbb-0000-0000-0000-000000000011')).status, 'iptal', 'Eski satış iptal (ters kayıtlı)');
select test.eq((test.sale((test.ord('aaaaaaaa-0000-0000-0000-000000000011')).sale_id)).grand_total, 540::numeric, 'Siparişe yeni satış bağlandı');
select test.eq((test.ord('aaaaaaaa-0000-0000-0000-000000000011')).status, 'teslim_edildi', 'Sipariş teslim edildi olarak kalır');
select test.login(test.u_admin());
select test.ok((select count(*) from audit.log where action = 'siparis_duzeltme' and (old_data->>'total')::numeric = 400 and (new_data->>'total')::numeric = 540) = 1, 'Eski/yeni değer işlem geçmişinde');

-- Faturası kesilmiş sipariş düzeltilemez
select test.logout();
insert into public.invoices(business_id, no, sale_id, status, customer, lines, totals)
select test.biz(), 999001, (test.ord('aaaaaaaa-0000-0000-0000-000000000011')).sale_id, 'hazir', '{}'::jsonb, '[]'::jsonb, '{}'::jsonb;
select test.login(test.u_huseyin());
select test.throws($$select public.correct_delivered_order('aaaaaaaa-0000-0000-0000-000000000011', jsonb_build_object('items', test.items(1, 180)))$$,
  '%faturası kesilmiş%', 'Faturası kesilmiş sipariş düzeltilemez');

-- Bayi adına kapatılan sipariş: yalnızca kalemler güncellenir, cari/stok değişmez
select test.login(test.u_admin());
select public.save_order(test.biz(), jsonb_build_object('id', 'aaaaaaaa-0000-0000-0000-000000000012', 'customer_id', test.cust('M002'), 'items', test.items(1, 200)));
select public.assign_order_dealer('aaaaaaaa-0000-0000-0000-000000000012', test.cust('B001'), null);
select public.set_member_backdate(test.mid(test.u_admin()), true);
select public.complete_dealer_order_for('aaaaaaaa-0000-0000-0000-000000000012', null, now());
create temp table t1 as select test.stock('SU-005') as stok, test.balance('M002') as bak;
grant select on t1 to authenticated;
select test.login(test.u_huseyin());
select public.correct_delivered_order('aaaaaaaa-0000-0000-0000-000000000012', jsonb_build_object('items', test.items(2, 190)));
select test.eq((select sum(qty) from public.order_items where order_id = 'aaaaaaaa-0000-0000-0000-000000000012')::int, 2, 'Bayi siparişinin kalemi güncellendi');
select test.eq(test.stock('SU-005'), (select stok from t1), 'Bayi siparişi düzeltmesi stoğu değiştirmez');
select test.eq(test.balance('M002'), (select bak from t1), 'Bayi siparişi düzeltmesi cariyi değiştirmez');

-- Açık sipariş bu yolla düzeltilmez
select test.login(test.u_admin());
select public.save_order(test.biz(), jsonb_build_object('id', 'aaaaaaaa-0000-0000-0000-000000000013', 'customer_id', test.cust('M001'), 'items', test.items(1, 200)));
select test.login(test.u_huseyin());
select test.throws($$select public.correct_delivered_order('aaaaaaaa-0000-0000-0000-000000000013', jsonb_build_object('items', test.items(1, 100)))$$,
  '%Yalnızca teslim edilmiş%', 'Açık sipariş Düzenle ile değişir');

-- Güncel bakiye düzeltme: 'gecmis_kayit' ile müşterinin bugünkü borcu verilen tutara getirilir
select test.throws($$select public.set_current_balance(test.cust('M001'), 1000)$$, '%yetkiniz yok%', 'Yetki olmadan bakiye düzeltilemez');
select test.logout();
insert into public.member_grants(membership_id, business_id, grant_key, valid_until) values (test.mid(test.u_huseyin()), test.biz(), 'gecmis_kayit', now() + interval '1 day');
select test.login(test.u_huseyin());
select public.set_current_balance(test.cust('M001'), 1000, 'müşteriyle mutabakat');
select test.eq(test.balance('M001'), 1000::numeric, 'Güncel borç 1000 oldu (fark satırı eklendi)');

-- Firmaya özel fiyat: Hüseyin (özel fiyat yetkili) değiştirince onaya gider
select test.login(test.u_admin());
select public.set_member_price_perm(test.mid(test.u_huseyin()), true);
select public.set_customer_prices(test.cust('M001'), jsonb_build_array(jsonb_build_object('unit_id', test.unit('SU-005', 'Koli'), 'price', 190)));
select test.eq(test.cp('M001', 'SU-005', 'Koli'), 190::numeric, 'Yönetici özel fiyatı doğrudan girer');
select test.login(test.u_huseyin());
select test.eq(public.set_customer_prices(test.cust('M001'), jsonb_build_array(jsonb_build_object('unit_id', test.unit('SU-005', 'Koli'), 'price', 170))), 1, 'İstek sayısı döner');
select test.eq(test.cp('M001', 'SU-005', 'Koli'), 190::numeric, 'Onaya kadar özel fiyat değişmez');
select public.set_customer_prices(test.cust('M001'), jsonb_build_array(jsonb_build_object('unit_id', test.unit('SU-005', 'Koli'), 'price', 175)));
select test.eq((select count(*) from public.price_change_requests where customer_id = test.cust('M001'))::int, 1, 'Mükerrer istek yok');
select test.login(test.u_admin());
select public.decide_price_request(test.req('M001', 'SU-005', 'Koli'), true);
select test.eq(test.cp('M001', 'SU-005', 'Koli'), 175::numeric, 'Onayla özel fiyat yürürlükte');
select test.login(test.u_huseyin());
select public.set_customer_prices(test.cust('M001'), jsonb_build_array(jsonb_build_object('unit_id', test.unit('SU-005', 'Koli'), 'price', null)));
select test.login(test.u_admin());
select public.decide_price_request(test.req('M001', 'SU-005', 'Koli'), false, 'kalsın');
select test.eq(test.cp('M001', 'SU-005', 'Koli'), 175::numeric, 'Redde özel fiyat korunur');
rollback;
