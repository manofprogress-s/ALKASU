-- B-26/D-132: sesli komut hata teşhis kaydı
begin;
-- B-26 / D-132: sesli komut hatalarının teşhisi. Hata türü, tarayıcı ailesi, ana ekrana eklenmiş mi, izin durumu
-- işlem geçmişine yazılır (ses, konuşma metni veya kişisel veri yok). Yalnızca o işletmenin aktif üyesi yazabilir.
create or replace function public.log_voice_issue(p_business uuid, p jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.require_role(p_business, 'yonetici', 'satis', 'sevkiyat', 'depo', 'bayi', 'musteri');
  perform app.audit(p_business, 'sesli_komut_hata', 'voice', null, null, jsonb_build_object(
    'issue', left(coalesce(p->>'issue', ''), 40),
    'sr_error', left(coalesce(p->>'sr_error', ''), 40),
    'media_error', left(coalesce(p->>'media_error', ''), 40),
    'perm', left(coalesce(p->>'perm', ''), 20),
    'browser', left(coalesce(p->>'browser', ''), 20),
    'installed', coalesce((p->>'installed')::boolean, false),
    'policy', p->'policy',
    'ua', left(coalesce(p->>'ua', ''), 200)));
end $$;
select app.apply_grants();
select 'SONUC: fn=' || (select count(*) from pg_proc where proname = 'log_voice_issue');
commit;
