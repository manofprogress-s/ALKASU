-- Bayi performansı: grup eşleştirme, birim çarpanı, iptal/iade, teslim durumu, saat dilimi, bayi ayrımı, yetki (D-130, R-08)
begin;
select test.fixture();
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000f1', 'ibr@test'), ('00000000-0000-0000-0000-0000000000f2', 'sevk@test');
select test.login(test.u_admin());
select public.upsert_customer(test.biz(), '{"code":"B001","name":"Sağlam Ticaret","channel":"bayi","price_list":"bayi"}'::jsonb);
select public.upsert_customer(test.biz(), '{"code":"B002","name":"Yıldız Ticaret","channel":"bayi","price_list":"bayi"}'::jsonb);
select public.add_member(test.biz(), '00000000-0000-0000-0000-0000000000f1', 'bayi', 'İbrahim', test.cust('B001'), null, false);
select public.add_member(test.biz(), '00000000-0000-0000-0000-0000000000f2', 'sevkiyat', 'Sevkiyat', null, null, false);
-- Satışlar: B001'e 2 koli şişe su (=48 şişe) + 3 damacana + 1 boş kap (sayılmaz); B002'ye 5 damacana; ev müşterisine 9 damacana (sayılmaz)
select test.sell('SU-005', 'Koli', 2, jsonb_build_object('customer_id', test.cust('B001'), 'id', 'a0000000-0000-0000-0000-000000000001'));
select test.sell('DM-001', 'Damacana', 3, jsonb_build_object('customer_id', test.cust('B001'), 'id', 'a0000000-0000-0000-0000-000000000002'));
select test.sell('DM-001', 'Damacana', 5, jsonb_build_object('customer_id', test.cust('B002'), 'id', 'a0000000-0000-0000-0000-000000000003'));
select test.sell('DM-001', 'Damacana', 9, jsonb_build_object('customer_id', test.cust('M001'), 'id', 'a0000000-0000-0000-0000-000000000004'));
select test.sell('DM-001', 'Damacana', 7, jsonb_build_object('customer_id', test.cust('B001'), 'id', 'a0000000-0000-0000-0000-000000000005'));
-- B001'in 2 kolisinden 1 koli iade
select public.create_return(jsonb_build_object('id', gen_random_uuid(), 'sale_id', 'a0000000-0000-0000-0000-000000000001', 'reason', 'Hasarlı',
  'items', jsonb_build_array(jsonb_build_object('sale_item_id', (select id from public.sale_items where sale_id = 'a0000000-0000-0000-0000-000000000001'), 'qty', 1, 'condition', 'saglam'))));
select test.logout();

-- Kategoriler ve merkezi grup eşleştirmesi (DM → damacana, SU → pet); boş kap kategorisi eşleşmez
insert into public.categories(id, business_id, name) values
  ('c0000000-0000-0000-0000-00000000000d', test.biz(), 'T-Damacana'), ('c0000000-0000-0000-0000-00000000000e', test.biz(), 'T-Su'),
  ('c0000000-0000-0000-0000-00000000000f', test.biz(), 'T-Boş kap');
update public.products set category_id = 'c0000000-0000-0000-0000-00000000000d' where id = test.pid('DM-001');
update public.products set category_id = 'c0000000-0000-0000-0000-00000000000e' where id = test.pid('SU-005');
update public.products set category_id = 'c0000000-0000-0000-0000-00000000000f' where id = test.pid('BK-001');
insert into public.sales_groups(business_id, category_id, grp) values
  (test.biz(), 'c0000000-0000-0000-0000-00000000000d', 'damacana'), (test.biz(), 'c0000000-0000-0000-0000-00000000000e', 'pet');
-- Tarihler: satış 1-2-4 = İstanbul 03.12 00:30 (UTC 02.12 21:30 → yerel güne düşmeli); satış 3 = 01.12 12:00; satış 5 iptal
update public.sales set sold_at = '2026-12-03 00:30+03' where id in ('a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000004');
update public.sales set sold_at = '2026-12-01 12:00+03' where id = 'a0000000-0000-0000-0000-000000000003';
update public.sales set sold_at = '2026-12-03 10:00+03', status = 'iptal' where id = 'a0000000-0000-0000-0000-000000000005';
-- Bayi teslimatları: teslim edildi (sayılır), açık ve iptal (sayılmaz), bayi kaynaklı ama bayisiz teslim (atanmamış)
insert into public.orders(id, no, business_id, customer_id, delivery_date, status, dealer_customer_id, source, delivered_at, created_by) values
  ('b0000000-0000-0000-0000-000000000001', 9001, test.biz(), test.cust('M001'), '2026-12-02', 'teslim_edildi', test.cust('B001'), 'bayi', '2026-12-02 23:59+03', test.u_admin()),
  ('b0000000-0000-0000-0000-000000000002', 9002, test.biz(), test.cust('M001'), '2026-12-02', 'acik', test.cust('B001'), 'bayi', null, test.u_admin()),
  ('b0000000-0000-0000-0000-000000000003', 9003, test.biz(), test.cust('M001'), '2026-12-02', 'iptal', test.cust('B001'), 'bayi', null, test.u_admin()),
  ('b0000000-0000-0000-0000-000000000004', 9004, test.biz(), test.cust('M001'), '2026-12-02', 'teslim_edildi', null, 'bayi', '2026-12-02 15:00+03', test.u_admin());
insert into public.order_items(order_id, business_id, line_no, product_id, unit_id, qty, unit_price)
select o, test.biz(), 1, test.pid('DM-001'), test.unit('DM-001', 'Damacana'), 4, 100
  from unnest(array['b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000004']::uuid[]) o;
insert into public.order_items(order_id, business_id, line_no, product_id, unit_id, qty, unit_price)
values ('b0000000-0000-0000-0000-000000000001', test.biz(), 2, test.pid('SU-005'), test.unit('SU-005', 'Koli'), 1, 100);

create function test.dp(p_bucket text, p_measure text, p_dealer uuid default null)
returns table(dealer_id uuid, bucket date, grp text, unit text, qty bigint) language sql as $$
  select * from public.dealer_performance(test.biz(), '2026-11-27 00:00+03', '2026-12-05 00:00+03', p_bucket, p_measure, p_dealer) $$;
grant execute on all functions in schema test to authenticated;

-- D-131: sevkiyat rolü bayi performansını varsayılan olarak göremez; yönetici kişiye özel yetkiyle açar
select test.login('00000000-0000-0000-0000-0000000000f2');
select test.throws($$select * from test.dp('day', 'alim')$$, '%yetki%', 'Sevkiyat: yetki verilmeden bayi performansı kapalı');
select test.throws($$select public.set_member_dealer_perf((select id from public.memberships where user_id = auth.uid()), true)$$, '%yetki%', 'Kendine yetki veremez');
select test.login(test.u_admin());
select public.set_member_dealer_perf((select id from public.memberships where user_id = '00000000-0000-0000-0000-0000000000f2'), true);
-- Sevkiyat personeli (Hüseyin rolü), yetki verildikten sonra
select test.login('00000000-0000-0000-0000-0000000000f2');
select test.eq((select sum(qty)::int from test.dp('day', 'alim') where grp = 'damacana' and dealer_id = test.cust('B001')), 3, 'B001 damacana: iptal (7) ve boş kap sayılmaz');
select test.eq((select sum(qty)::int from test.dp('day', 'alim') where grp = 'pet' and dealer_id = test.cust('B001')), 24, 'Koli → şişe (2×24) eksi 1 koli iade = 24');
select test.eq((select unit from test.dp('day', 'alim') where grp = 'pet' limit 1), 'Şişe', 'Miktar ürünün temel biriminde');
select test.eq((select sum(qty)::int from test.dp('day', 'alim') where dealer_id = test.cust('M001')), null::int, 'Bayi olmayan müşteri sayılmaz');
select test.eq((select bucket::text from test.dp('day', 'alim') where grp = 'damacana' and dealer_id = test.cust('B001')), '2026-12-03', 'Gece 00:30 satışı yerel güne (03.12) yazılır');
select test.eq((select bucket::text from test.dp('day', 'alim') where dealer_id = test.cust('B002')), '2026-12-01', 'B002 kendi gününde');
select test.eq((select count(distinct dealer_id)::int from test.dp('day', 'alim', test.cust('B002'))), 1, 'Bayi filtresi');
select test.eq((select sum(qty)::int from test.dp('day', 'alim', test.cust('B002')) where dealer_id = test.cust('B001')), null::int, 'Filtrede başka bayi yok');
select test.eq((select bucket::text from test.dp('week', 'alim') where dealer_id = test.cust('B002')), '2026-11-30', 'Haftalık: pazartesi başlangıç');
select test.eq((select count(distinct bucket)::int from test.dp('month', 'alim')), 1, 'Aylık: aralık ayı tek dönem');
-- Teslimat ölçüsü
select test.eq((select sum(qty)::int from test.dp('day', 'teslimat') where grp = 'damacana'), 4, 'Yalnızca teslim edilmiş bayi siparişi (açık, iptal ve bayisiz hariç)');
select test.eq((select sum(qty)::int from test.dp('day', 'teslimat') where grp = 'pet'), 24, 'Teslimatta koli çarpanı');
select test.eq((select bucket::text from test.dp('day', 'teslimat') limit 1), '2026-12-02', 'Gece 23:59 teslimatı aynı yerel günde');
-- Notlar: atanmamış, iptal, hariç tutulan kategori
select test.eq((public.dealer_performance_notes(test.biz(), '2026-11-27 00:00+03', '2026-12-05 00:00+03', 'teslimat')->>'unassigned')::int, 1, 'Bayisiz teslim edilmiş bayi siparişi ayrıca görünür');
select test.eq((public.dealer_performance_notes(test.biz(), '2026-11-27 00:00+03', '2026-12-05 00:00+03', 'teslimat')->>'cancelled')::int, 0, 'İptal tarihi olmayan sipariş iptal sayısına girmez');
select test.eq((public.dealer_performance_notes(test.biz(), '2026-11-27 00:00+03', '2026-12-05 00:00+03', 'alim')->>'cancelled')::int, 1, 'İptal satış sayısı');
select test.ok((public.dealer_performance_notes(test.biz(), '2026-11-27 00:00+03', '2026-12-05 00:00+03', 'alim')->>'first_at') is not null, 'Verinin başladığı an');
-- Yetkisiz roller ve parametreler
select test.throws($$select * from test.dp('yil', 'alim')$$, '%Geçersiz%', 'Geçersiz dönem');
select test.throws($$select * from public.dealer_performance(test.biz(), now(), now() - interval '1 day', 'day', 'alim')$$, '%Geçersiz tarih%', 'Ters aralık');
select test.login('00000000-0000-0000-0000-0000000000f1');
select test.throws($$select * from test.dp('day', 'alim')$$, '%yetki%', 'Bayi kullanıcısı (kendi dahil) bu ekranın verisini çağıramaz');
select test.throws($$select public.dealer_performance_notes(test.biz(), now() - interval '1 day', now(), 'alim')$$, '%yetki%', 'Bayi notları da kapalı');
select test.eq((select count(*)::int from public.sales_groups), 0, 'Bayi grup eşleştirmesini okuyamaz');
select test.login(test.u_admin_b());
select test.throws($$select * from test.dp('day', 'alim')$$, '%yetki%', 'Başka işletme çağıramaz');
select test.login(test.u_admin());
select test.eq((select sum(qty)::int from test.dp('day', 'alim') where grp = 'damacana'), 8, 'Yönetici: tüm bayiler (3 + 5)');
rollback;
