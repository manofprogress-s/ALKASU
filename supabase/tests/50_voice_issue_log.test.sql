-- Sesli komut hata kaydı (B-26, D-132)
begin;
select test.fixture();
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000f5', 'bayi5@test');
select test.login(test.u_admin());
select public.upsert_customer(test.biz(), '{"code":"B009","name":"Deneme Bayi","channel":"bayi","price_list":"bayi"}'::jsonb);
select public.add_member(test.biz(), '00000000-0000-0000-0000-0000000000f5', 'bayi', 'Bayi', test.cust('B009'), null, false);
select test.login('00000000-0000-0000-0000-0000000000f5');
select test.lives($$select public.log_voice_issue(test.biz(), '{"issue":"speech-permission","sr_error":"not-allowed","perm":"granted","browser":"chrome-android","installed":true,"policy":true,"ua":"Mozilla/5.0 (Linux; Android 14)"}')$$, 'Bayi hata kaydı yazabilir');
select test.logout();
select test.eq((select new_data->>'issue' from audit.log where action = 'sesli_komut_hata' order by id desc limit 1), 'speech-permission', 'Kayıt işlem geçmişinde');
select test.eq((select (new_data->>'installed')::boolean from audit.log where action = 'sesli_komut_hata' order by id desc limit 1), true, 'Ana ekran bilgisi');
select test.eq((select user_id::text from audit.log where action = 'sesli_komut_hata' order by id desc limit 1), '00000000-0000-0000-0000-0000000000f5', 'Kimin cihazında olduğu');
select test.login(test.u_admin_b());
select test.throws($$select public.log_voice_issue(test.biz(), '{}')$$, '%yetki%', 'Başka işletmeye yazılamaz');
rollback;
