-- Kişiye özel kapalı alanlar: Kasa ve Raporlar (Y-14, D-126)
begin;
select test.fixture();
-- Hüseyin benzeri sevkiyat kullanıcısı: tüm bayrak ve yetkiler açık, yalnızca Kasa/Raporlar kapalı
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000d1', 'sevk-kapali@test'), ('00000000-0000-0000-0000-0000000000d2', 'sevk-acik@test');
insert into public.memberships(business_id, user_id, role, display_name, can_backdate, can_price, can_product, blocked_areas)
values (test.biz(), '00000000-0000-0000-0000-0000000000d1', 'sevkiyat', 'Sevkiyat kapalı', true, true, true, array['kasa', 'raporlar']),
       (test.biz(), '00000000-0000-0000-0000-0000000000d2', 'sevkiyat', 'Sevkiyat açık', false, false, false, '{}');
select test.throws($$update public.memberships set blocked_areas = array['faturalar'] where user_id = '00000000-0000-0000-0000-0000000000d2'$$,
                   '%memberships_blocked_areas_check%', 'Yalnızca kasa/raporlar kapatılabilir');

select test.login('00000000-0000-0000-0000-0000000000d1');
select test.eq((select (public.my_context()->0->'blocked_areas')::text), '["kasa", "raporlar"]', 'Bağlam kapalı alanları döner (menü gizleme)');
-- Kasa: API/RPC ve doğrudan tablo okuma kapalı
select test.throws($$select public.cash_session_summary(test.biz(), null)$$, '%yetkiniz yok%', 'Kasa özeti kapalı');
select test.throws($$select public.add_cash_movement(test.biz(), '{}'::jsonb)$$, '%yetkiniz yok%', 'Kasa hareketi kapalı');
select test.throws($$select public.close_cash_session(test.biz(), '{}'::jsonb)$$, '%yetkiniz yok%', 'Gün sonu kapalı');
select test.eq((select count(*)::int from public.cash_sessions), 0, 'Kasa oturumları okunamaz');
select test.eq((select count(*)::int from public.cash_movements), 0, 'Kasa hareketleri okunamaz');
-- Raporlar: önceden sevkiyata açık olan kap raporu dahil kapalı
select test.throws($$select * from public.report_containers(test.biz())$$, '%yetkiniz yok%', 'Kap raporu kapalı');
select test.throws($$select * from public.report_daily_sales(test.biz(), current_date, current_date)$$, '%yetkiniz yok%', 'Günlük satış raporu kapalı');
select test.throws($$select * from public.report_product_sales(test.biz(), current_date, current_date, 'urun')$$, '%yetkiniz yok%', 'Ürün satış raporu kapalı');
select test.throws($$select * from public.report_receivables(test.biz())$$, '%yetkiniz yok%', 'Alacak raporu kapalı');
select test.throws($$select public.profit_report(test.biz(), current_date, current_date, 'gun')$$, '%yetkiniz yok%', 'Gelir-gider kapalı');
-- Günlük işler daralmaz
select test.ok((select count(*) from public.report_stock(test.biz(), 30)) > 0, 'Stok listesi açık');
select test.ok((public.dashboard(test.biz()) ? 'my_open_orders'), 'Ana sayfa açık');
select test.eq((select count(*)::int from public.customers), 3, 'Müşteriler açık');
select test.ok((select count(*) from public.customer_ledger) >= 0, 'Cari okunur');
select test.ok((select count(*) from public.orders) >= 0, 'Siparişler okunur');
select test.lives($$select public.set_product_active(test.pid('SU-005'), true)$$, 'Ürün aktif/pasif (can_product/can_price) çalışır');
select test.throws($$update public.memberships set blocked_areas = '{}' where user_id = auth.uid()$$, '%permission denied%', 'Kendi kısıtını kaldıramaz');

-- Kısıtı olmayan sevkiyat kullanıcısı etkilenmez
select test.login('00000000-0000-0000-0000-0000000000d2');
select test.lives($$select * from public.report_containers(test.biz())$$, 'Diğer sevkiyat kullanıcısı için kap raporu değişmedi');
select test.eq((public.my_context()->0->'blocked_areas')::text, '[]', 'Diğer kullanıcının kapalı alanı yok');

-- Yönetici etkilenmez; aynı kısıt yöneticiye verilirse yine kapanır, pano bozulmaz
select test.login(test.u_admin());
select test.lives($$select public.cash_session_summary(test.biz(), null)$$, 'Yönetici kasayı görür');
select test.lives($$select * from public.report_daily_sales(test.biz(), current_date, current_date)$$, 'Yönetici raporları görür');
select test.logout();
update public.memberships set blocked_areas = array['kasa'] where user_id = test.u_admin() and business_id = test.biz();
select test.login(test.u_admin());
select test.throws($$select public.cash_session_summary(test.biz(), null)$$, '%yetkiniz yok%', 'Kısıt rolden bağımsız');
select test.ok((public.dashboard(test.biz())->'cash_session') = 'null'::jsonb, 'Pano kasa özetini göstermez, hata vermez');
select test.lives($$select * from public.report_daily_sales(test.biz(), current_date, current_date)$$, 'Yalnızca kapatılan alan kapanır');
rollback;
