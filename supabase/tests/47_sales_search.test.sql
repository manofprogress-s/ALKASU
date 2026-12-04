-- Satış listesi: müşteri/firma araması, tek müşteri, tür, tarih, sayfalama ve toplamlar (S-20, D-127)
begin;
select test.fixture();
create function test.ss(p_customer uuid, p_words text[], p_segment text default null, p_limit int default 100, p_offset int default 0)
returns table(id uuid, total bigint) language sql as $$
  select * from public.sales_search(test.biz(), now() - interval '1 day', now() + interval '1 day', p_customer, p_words, p_segment, p_limit, p_offset) $$;
create function test.st(p_customer uuid, p_words text[]) returns numeric language sql as $$
  select coalesce(sum(total), 0) from public.sales_totals(test.biz(), now() - interval '1 day', now() + interval '1 day', p_customer, p_words) $$;
grant execute on all functions in schema test to authenticated;
insert into public.customers(business_id, code, name, channel) values
  (test.biz(), 'K-FUS', 'FUSKA Su İşletmeleri A.Ş.', 'kurumsal'),
  (test.biz(), 'K-GUR', 'Gürpınar Şirketi', 'kurumsal');
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000e1', 'sevk@test');
insert into public.memberships(business_id, user_id, role, display_name, blocked_areas)
values (test.biz(), '00000000-0000-0000-0000-0000000000e1', 'sevkiyat', 'Sevkiyat', array['kasa', 'raporlar']);

-- Yönetici: Fuska'ya 2, Gürpınar'a 1, perakende 1 satış; sevkiyat: Fuska'ya 1 satış
select test.login(test.u_admin());
select test.sell('SU-005', 'Koli', 1, jsonb_build_object('customer_id', test.cust('K-FUS')));
select test.sell('SU-005', 'Koli', 2, jsonb_build_object('customer_id', test.cust('K-FUS')));
select test.sell('SU-005', 'Koli', 1, jsonb_build_object('customer_id', test.cust('K-GUR')));
select test.sell('SU-005', 'Koli', 1);
select test.login('00000000-0000-0000-0000-0000000000e1');
select public.complete_sale(test.biz(), jsonb_build_object('id', gen_random_uuid(), 'customer_id', test.cust('K-FUS'),
  'items', jsonb_build_array(jsonb_build_object('product_id', test.pid('SU-005'), 'unit_id', test.unit('SU-005', 'Koli'), 'qty', 1, 'unit_price', 300)),
  'payments', '[{"method":"nakit","amount":300}]'::jsonb));


-- Yönetici: tümü
select test.login(test.u_admin());
select test.eq((select count(*)::int from test.ss(null, null)), 5, 'Yönetici tüm satışları görür');
-- Türkçe karakter ve büyük/küçük harf duyarsız (istemci "fuska" / "gurpinar" gönderir; sunucu ayrıca temizler)
select test.eq((select count(*)::int from test.ss(null, array['fuska'])), 3, 'Firma adıyla arama (FUSKA → fuska)');
select test.eq((select count(*)::int from test.ss(null, array['gurpinar'])), 1, 'Türkçe karakter: Gürpınar → gurpinar');
select test.eq((select count(*)::int from test.ss(null, array['FUS%'])), 3, 'Joker karakterler temizlenir');
select test.eq((select count(*)::int from test.ss(null, array['su', 'isletme'])), 3, 'Çok kelimeli arama: tüm kelimeler');
select test.eq((select count(*)::int from test.ss(null, array['yok'])), 0, 'Eşleşme yoksa boş');
-- Tek müşteri
select test.eq((select count(*)::int from test.ss(test.cust('K-GUR'), null)), 1, 'Tek müşteri seçimi');
-- Tür filtresi ve perakende (müşterisiz)
select test.eq((select count(*)::int from test.ss(null, null, 'kurumsal')), 4, 'Kurumsal tür');
select test.eq((select count(*)::int from test.ss(null, null, 'perakende')), 1, 'Perakende = müşterisiz satış');
-- Sayfalama: toplam sayı sayfadan bağımsız
select test.eq((select count(*)::int from test.ss(null, null, null, 2, 0)), 2, 'Sayfa boyutu');
select test.eq((select max(total)::int from test.ss(null, null, null, 2, 2)), 5, 'Toplam kayıt sayısı tüm sonuç üzerinden');
select test.eq((select count(*)::int from test.ss(null, null, null, 2, 4)), 1, 'Son sayfa');
-- Toplamlar filtrelerle güncellenir ve liste ile tutarlı
select test.eq(test.st(test.cust('K-FUS'), null),
               (select sum(grand_total) from public.sales where customer_id = test.cust('K-FUS') and status = 'tamamlandi'), 'Müşteri toplamı');
select test.eq(test.st(null, array['fuska']), test.st(test.cust('K-FUS'), null), 'Ad araması toplamı = müşteri toplamı');
-- Tarih: aralık dışı
select test.eq((select count(*)::int from public.sales_search(test.biz(), now() + interval '1 day', now() + interval '2 day')), 0, 'Tarih aralığı uygulanır');

-- Sevkiyat (Hüseyin rolü): yalnızca kendi satışları; arama ve toplamlar da öyle (RLS korunur)
select test.login('00000000-0000-0000-0000-0000000000e1');
select test.eq((select count(*)::int from test.ss(null, null)), 1, 'Sevkiyat yalnızca kendi satışını görür');
select test.eq((select count(*)::int from test.ss(null, array['fuska'])), 1, 'Sevkiyat firma araması kendi satışlarıyla sınırlı');
select test.eq(test.st(null, array['fuska']),
               (select sum(grand_total) from public.sales where created_by = '00000000-0000-0000-0000-0000000000e1'), 'Sevkiyat toplamı yalnızca kendi satışı');
select test.ok((select count(*) from public.search_customers(test.biz(), 'gürp', 8)) = 1, 'Sevkiyat açılır müşteri araması (Türkçe)');
select test.throws($$select * from public.report_daily_sales(test.biz(), current_date, current_date)$$, '%yetkiniz yok%', 'Raporlar kapalı kalır');

-- Başka işletme hiçbir şey görmez
select test.login(test.u_admin_b());
select test.eq((select count(*)::int from test.ss(null, null)), 0, 'Diğer işletme göremez');
rollback;
