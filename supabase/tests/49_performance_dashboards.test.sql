-- Performans panoları: miktar/ciro, finansal katman, yetki ayrımı, iptal/iade, birim (D-131, PF-01..PF-05)
begin;
select test.fixture();
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000f2', 'sevk@test'), ('00000000-0000-0000-0000-0000000000f3', 'bayi@test');
select test.login(test.u_admin());
select public.upsert_customer(test.biz(), '{"code":"B001","name":"Sağlam Ticaret","channel":"bayi","price_list":"bayi"}'::jsonb);
select public.add_member(test.biz(), '00000000-0000-0000-0000-0000000000f2', 'sevkiyat', 'Sevkiyat', null, null, false);
select public.add_member(test.biz(), '00000000-0000-0000-0000-0000000000f3', 'bayi', 'Bayi', test.cust('B001'), null, false);
select test.sell('DM-001', 'Damacana', 3, jsonb_build_object('customer_id', test.cust('M001'), 'id', 'a1000000-0000-0000-0000-000000000001'));
select test.sell('SU-005', 'Koli', 2, jsonb_build_object('customer_id', test.cust('B001'), 'id', 'a1000000-0000-0000-0000-000000000002'));
select test.sell('DM-001', 'Damacana', 9, jsonb_build_object('id', 'a1000000-0000-0000-0000-000000000003'));
select public.create_return(jsonb_build_object('id', 'e1000000-0000-0000-0000-000000000001', 'sale_id', 'a1000000-0000-0000-0000-000000000002', 'reason', 'Hasarlı',
  'items', jsonb_build_array(jsonb_build_object('sale_item_id', (select id from public.sale_items where sale_id = 'a1000000-0000-0000-0000-000000000002'), 'qty', 1, 'condition', 'saglam'))));
select test.logout();
insert into public.categories(id, business_id, name) values ('c1000000-0000-0000-0000-00000000000d', test.biz(), 'P-Damacana'), ('c1000000-0000-0000-0000-00000000000e', test.biz(), 'P-Su');
update public.products set category_id = 'c1000000-0000-0000-0000-00000000000d' where id = test.pid('DM-001');
update public.products set category_id = 'c1000000-0000-0000-0000-00000000000e' where id = test.pid('SU-005');
insert into public.sales_groups values (test.biz(), 'c1000000-0000-0000-0000-00000000000d', 'damacana'), (test.biz(), 'c1000000-0000-0000-0000-00000000000e', 'pet');
-- Tarihler: satışlar 03.12 (satış 3 iptal), iade 05.12 00:10 yerel (UTC 04.12 21:10) → 05.12'ye yazılır
update public.sales set sold_at = '2026-12-03 10:00+03' where id::text like 'a1000000%';
update public.sales set status = 'iptal' where id = 'a1000000-0000-0000-0000-000000000003';
update public.returns set created_at = '2026-12-05 00:10+03' where sale_id = 'a1000000-0000-0000-0000-000000000002';

create function test.sp(p_scope text default 'all') returns table(bucket date, dealer_id uuid, grp text, brand text, product_id uuid, product text, unit text, qty bigint, revenue numeric)
  language sql as $$ select * from public.sales_performance(test.biz(), '2026-12-01 00:00+03', '2026-12-06 00:00+03', 'day', p_scope) $$;
create function test.pr(p_scope text default 'all') returns table(bucket date, dealer_id uuid, grp text, revenue numeric, cogs numeric, missing_lines bigint, missing_products text[])
  language sql as $$ select * from public.sales_profit(test.biz(), '2026-12-01 00:00+03', '2026-12-06 00:00+03', 'day', p_scope) $$;
create function test.net_rev() returns numeric language sql security definer as $$
  select (select sum(si.line_net) from public.sale_items si join public.sales s on s.id = si.sale_id where s.business_id = test.biz() and s.status = 'tamamlandi')
       - (select coalesce(sum(refund_amount), 0) from public.return_items where business_id = test.biz()) $$;
create function test.cogs() returns numeric language sql security definer as $$
  select (select coalesce(sum(c.total_cost), 0) from public.sale_item_costs c join public.sale_items si on si.id = c.sale_item_id join public.sales s on s.id = si.sale_id
           where s.business_id = test.biz() and s.status = 'tamamlandi')
       - (select coalesce(sum(rc.total_cost), 0) from public.return_item_costs rc join public.return_items ri on ri.id = rc.return_item_id where ri.business_id = test.biz()) $$;
grant execute on all functions in schema test to authenticated;

-- Hüseyin rolü (sevkiyat): genel satış performansı, miktar ve ciro
select test.login('00000000-0000-0000-0000-0000000000f2');
select test.eq((select sum(qty)::int from test.sp() where grp = 'damacana'), 3, 'Damacana: iptal satış (9) sayılmaz');
select test.eq((select sum(qty)::int from test.sp() where grp = 'pet' and bucket = '2026-12-03'), 48, 'Koli → şişe (2×24), satış gününde');
select test.eq((select sum(qty)::int from test.sp() where grp = 'pet' and bucket = '2026-12-05'), -24, 'İade, iade tarihinde (yerel 05.12 00:10) eksi');
select test.eq((select string_agg(distinct unit, ',') from test.sp() where grp = 'pet'), 'Şişe', 'Temel birim');
select test.eq((select sum(revenue) from test.sp()), test.net_rev(), 'Ciro = satır tutarı (KDV dahil) − iade, kaynak kayıtlarla aynı');
select test.ok((select count(*) from test.sp() where brand is null) = 0, 'Marka her satırda (yoksa Markasız)');
select test.ok(exists (select 1 from test.sp() where dealer_id is not null) = false, 'Genel kapsamda bayi kimliği dönmez');
select test.throws($$select * from test.pr()$$, '%yetki%', 'Maliyet/kâr: sevkiyat API''den de alamaz');
select test.throws($$select * from test.sp('bayi')$$, '%yetki%', 'Bayi performansı sekmesi sevkiyata kapalı');
select test.eq((select count(*)::int from public.sale_item_costs), 0, 'Maliyet tablosu doğrudan okunamaz');
select test.ok((public.sales_performance_meta(test.biz())->>'first_at') is not null, 'Karşılaştırma için kayıt başlangıcı');
select test.throws($$select * from public.sales_performance(test.biz(), now(), now() + interval '500 days', 'day')$$, '%Geçersiz tarih%', 'Aralık sınırı');
select test.throws($$select * from public.sales_performance(test.biz(), now() - interval '1 day', now(), 'yil')$$, '%Geçersiz dönem%', 'Dönem türü');

-- Yönetici: finansal katman
select test.login(test.u_admin());
select test.eq((select sum(revenue) from test.pr()), test.net_rev(), 'Finans cirosu satış performansıyla aynı');
select test.eq((select sum(cogs) from test.pr()), test.cogs(), 'Satılan malın maliyeti = satış anı maliyeti − iade maliyeti');
select test.eq((select sum(qty)::int from test.sp('bayi') where dealer_id = test.cust('B001')), 24, 'Bayi kapsamı: B001 alımı (48 − 24 iade)');
select test.eq((select count(*)::int from test.sp('bayi') where dealer_id = test.cust('M001')), 0, 'Bayi olmayan müşteri bayi kapsamında yok');
select test.eq((select sum(revenue) from test.pr('bayi')), (select sum(revenue) from test.sp('bayi')), 'Bayi finans cirosu = bayi satış cirosu');
-- Kişiye özel yetkiyle bayi sekmesi açılır, finans yine kapalı kalır
select public.set_member_dealer_perf((select id from public.memberships where user_id = '00000000-0000-0000-0000-0000000000f2'), true);
select test.login('00000000-0000-0000-0000-0000000000f2');
select test.lives($$select * from test.sp('bayi')$$, 'Yetki verilince bayi sekmesi açılır');
select test.throws($$select * from test.pr('bayi')$$, '%yetki%', 'Bayi kârlılığı yetkiyle de açılmaz');
select test.login(test.u_admin());
select public.set_member_dealer_perf((select id from public.memberships where user_id = '00000000-0000-0000-0000-0000000000f2'), false);
select test.login('00000000-0000-0000-0000-0000000000f2');
select test.throws($$select * from test.sp('bayi')$$, '%yetki%', 'Yetki geri alınınca yeniden kapanır');
-- Bayi ve başka işletme
select test.login('00000000-0000-0000-0000-0000000000f3');
select test.throws($$select * from test.sp()$$, '%yetki%', 'Bayi kullanıcısı genel performansı göremez');
select test.throws($$select * from test.sp('bayi')$$, '%yetki%', 'Bayi kullanıcısı bayi karşılaştırmasını göremez');
select test.login(test.u_admin_b());
select test.throws($$select * from test.sp()$$, '%yetki%', 'Başka işletme göremez');
rollback;
