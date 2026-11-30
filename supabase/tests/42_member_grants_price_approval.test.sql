-- Geçici yetkiler (stok, geçmiş kayıt) ve fiyat onay akışı (Y-10..Y-12, D-121)
begin;
select test.fixture();
create function test.mid(p_user uuid) returns uuid language sql stable security definer as $$ select id from public.memberships where user_id = p_user and business_id = test.biz() $$;
create function test.uprice(p_code text, p_unit text) returns numeric language sql stable security definer as $$ select price from public.product_units where id = test.unit(p_code, p_unit) $$;
create function test.req_status(p_id uuid) returns text language sql stable security definer as $$ select status from public.price_change_requests where id = p_id $$;
create function test.pending_id(p_code text, p_unit text) returns uuid language sql stable security definer as $$ select id from public.price_change_requests where unit_id = test.unit(p_code, p_unit) and status = 'bekliyor' $$;
create function test.n_req(p_code text, p_unit text) returns bigint language sql stable security definer as $$ select count(*) from public.price_change_requests where unit_id = test.unit(p_code, p_unit) $$;
grant execute on all functions in schema test to authenticated;

-- ===== Stok: depo kullanıcısı sayımı onaylayamaz; geçerli 'stok' yetkisiyle kurucu onayı olmadan işler
select test.login(test.u_admin());
select public.start_stock_count(test.biz(), jsonb_build_object('id', 'cccccccc-0000-0000-0000-000000000001', 'product_ids', jsonb_build_array(test.pid('SU-005'))));
select test.login(test.u_depo());
select public.save_stock_count_lines('cccccccc-0000-0000-0000-000000000001', jsonb_build_array(jsonb_build_object('product_id', test.pid('SU-005'), 'counted_qty', 200)));
select public.submit_stock_count('cccccccc-0000-0000-0000-000000000001');
select test.throws($$select public.approve_stock_count('cccccccc-0000-0000-0000-000000000001')$$, '%yetkiniz yok%', 'Yetkisiz depo sayımı onaylayamaz');
select test.eq(public.my_grants(test.biz()), '[]'::jsonb, 'Yetki yokken liste boş');
-- süresi dolmuş yetki işe yaramaz
select test.logout();
insert into public.member_grants(membership_id, business_id, grant_key, valid_until) values (test.mid(test.u_depo()), test.biz(), 'stok', now() - interval '1 second');
select test.login(test.u_depo());
select test.throws($$select public.approve_stock_count('cccccccc-0000-0000-0000-000000000001')$$, '%yetkiniz yok%', 'Süresi dolmuş geçici yetki geçersiz');
select test.eq(public.my_grants(test.biz()), '[]'::jsonb, 'Süresi dolan yetki listede yok');
select test.logout();
update public.member_grants set valid_until = now() + interval '1 day' where membership_id = test.mid(test.u_depo());
select test.login(test.u_depo());
select test.eq(public.my_grants(test.biz())->0->>'key', 'stok', 'Geçerli yetki listede');
select test.eq((public.approve_stock_count('cccccccc-0000-0000-0000-000000000001')->>'applied')::boolean, true, 'Geçici stok yetkisiyle sayım tek onayla stoğa işlenir');
select test.eq(test.stock('SU-005'), 200, 'Stok sayılan miktar oldu');
select test.throws($$select public.approve_stock_count('cccccccc-0000-0000-0000-000000000001')$$, '%kapanmış%', 'Aynı sayım ikinci kez işlenemez');
select test.ok((select count(*) from public.stock_movements where ref_type = 'stock_count' and ref_id = 'cccccccc-0000-0000-0000-000000000001') = 1, 'Tek düzeltme hareketi (mükerrer yok)');

-- ===== Geçmiş bakiye: yetkisiz yapamaz; 'gecmis_kayit' ile yapar ve eski/yeni değer kaydedilir
select test.throws($$select public.set_opening_balance(test.biz(), test.cust('M001'), 500)$$, '%yetkiniz yok%', 'Yetkisiz personel açılış bakiyesini değiştiremez');
select test.logout();
insert into public.member_grants(membership_id, business_id, grant_key, valid_until) values (test.mid(test.u_depo()), test.biz(), 'gecmis_kayit', now() + interval '1 day');
select test.login(test.u_depo());
select test.eq((public.set_opening_balance(test.biz(), test.cust('M001'), 500, 'eski defter')->>'current')::numeric, 500::numeric, 'Geçici yetkiyle açılış bakiyesi düzeltilir');
select test.eq(public.opening_balance(test.cust('M001')), 500::numeric, 'Açılış bakiyesi okunur');
select test.login(test.u_satis());
select test.throws($$select public.set_opening_balance(test.biz(), test.cust('M001'), 0)$$, '%yetkiniz yok%', 'Yetki yalnızca o kişide (satış personeli yapamaz)');
select test.login(test.u_admin());
select test.ok((select count(*) from audit.log where action = 'acilis_duzeltme' and (new_data->>'acilis')::numeric = 500) = 1, 'Eski/yeni değer işlem geçmişinde');

-- ===== Fiyat onayı: ürün düzenleyici (yönetici değil) fiyat değiştirince fiyat değişmez, istek oluşur
select public.set_member_product_perm(test.mid(test.u_satis()), true);
select test.login(test.u_satis());
select public.upsert_product(test.biz(), jsonb_build_object('id', test.pid('SU-005'), 'code', 'SU-005', 'name', 'Su 0,5 L', 'base_unit_name', 'Şişe', 'base_price', 99));
select test.eq(test.uprice('SU-005', 'Şişe'), 10::numeric, 'Onay beklerken satış fiyatı değişmez');
select test.ok(test.pending_id('SU-005', 'Şişe') is not null, 'Onay isteği oluştu');
select public.upsert_product(test.biz(), jsonb_build_object('id', test.pid('SU-005'), 'code', 'SU-005', 'name', 'Su 0,5 L', 'base_unit_name', 'Şişe', 'base_price', 99));
select public.upsert_product(test.biz(), jsonb_build_object('id', test.pid('SU-005'), 'code', 'SU-005', 'name', 'Su 0,5 L', 'base_unit_name', 'Şişe', 'base_price', 98));
select test.eq(test.n_req('SU-005', 'Şişe'), 1::bigint, 'Tekrar gönderim mükerrer istek oluşturmaz (bekleyen güncellenir)');
select test.throws($$select public.decide_price_request(test.pending_id('SU-005', 'Şişe'), true)$$, '%yetkiniz yok%', 'Personel kendi isteğini onaylayamaz');
-- yeni ürün: fiyatı onaya gider, ürün fiyatsız açılır
select public.upsert_product(test.biz(), jsonb_build_object('code', 'YENI-1', 'name', 'Yeni Ürün', 'base_unit_name', 'Adet', 'base_price', 40));
select test.eq(test.uprice('YENI-1', 'Adet'), null::numeric, 'Yeni ürünün fiyatı onaya kadar boş');
select test.login(test.u_admin());
select test.eq(public.decide_price_request(test.pending_id('SU-005', 'Şişe'), true)->>'status', 'onaylandi', 'Kurucu onaylar');
select test.eq(test.uprice('SU-005', 'Şişe'), 98::numeric, 'Onayla yeni fiyat yürürlükte');
select test.throws($$select public.decide_price_request((select id from public.price_change_requests where unit_id = test.unit('SU-005', 'Şişe') limit 1), true)$$, '%zaten sonuçlandı%', 'Aynı istek iki kez uygulanamaz');
select public.decide_price_request(test.pending_id('YENI-1', 'Adet'), false, 'yüksek');
select test.eq(test.uprice('YENI-1', 'Adet'), null::numeric, 'Redde mevcut fiyat korunur');
select test.login(test.u_satis());
select test.eq((select status from public.price_change_requests where unit_id = test.unit('YENI-1', 'Adet')), 'reddedildi', 'İsteyen sonucu görür');
-- yönetici fiyatı doğrudan değiştirir
select test.login(test.u_admin());
select public.upsert_product(test.biz(), jsonb_build_object('id', test.pid('SU-005'), 'code', 'SU-005', 'name', 'Su 0,5 L', 'base_unit_name', 'Şişe', 'base_price', 11));
select test.eq(test.uprice('SU-005', 'Şişe'), 11::numeric, 'Yönetici fiyatı doğrudan değişir');
rollback;
