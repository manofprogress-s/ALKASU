-- S-20/D-127: satış listesi arama ve toplam fonksiyonları (salt okunur, SECURITY INVOKER)
begin;
-- Satış listesi arama ve toplamları (S-20, D-127): müşteri/firma adıyla arama, tek müşteri, satış türü,
-- tarih aralığı ve sayfalama aynı WHERE ile sunucuda. SECURITY INVOKER: satış ve müşteri RLS'i aynen uygulanır
-- (personel yalnızca kendi satışlarını, yönetici tümünü görür). Ad araması customers.name_norm üzerinden
-- (app.search_norm ile üretilen Türkçe/büyük-küçük harf duyarsız alan); kelimeler istemcide aynı kurala göre
-- normalleştirilir, burada yalnızca [a-z0-9] bırakılır.

create or replace function public.sales_search(
  p_business uuid, p_from timestamptz, p_to timestamptz,
  p_customer uuid default null, p_words text[] default null, p_segment text default null,
  p_limit int default 100, p_offset int default 0)
returns table(id uuid, total bigint)
language sql stable security invoker set search_path = public, pg_temp as $$
  with w as (
    select coalesce(array_agg(x) filter (where x <> ''), '{}') as words
      from unnest(coalesce(p_words, '{}')) as u(v), lateral regexp_replace(lower(u.v), '[^a-z0-9]', '', 'g') as x),
  f as (
    select s.id, s.sold_at, s.no
      from public.sales s left join public.customers c on c.id = s.customer_id, w
     where s.business_id = p_business and s.sold_at >= p_from and s.sold_at < p_to
       and (p_customer is null or s.customer_id = p_customer)
       and (cardinality(w.words) = 0 or (c.id is not null and not exists (
             select 1 from unnest(w.words) x where c.name_norm not like '%' || x || '%')))
       and (p_segment is null
            or (p_segment = 'kurumsal' and c.channel = 'kurumsal')
            or (p_segment = 'bayi' and c.channel = 'bayi')
            or (p_segment = 'perakende' and (c.id is null or c.channel not in ('kurumsal', 'bayi')))))
  select f.id, count(*) over () from f
   order by f.sold_at desc, f.no desc
   limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0)
$$;

-- Toplamlar filtrelerin tamamı üzerinden (sayfadan bağımsız); iptaller hariç, satış türüne göre
create or replace function public.sales_totals(
  p_business uuid, p_from timestamptz, p_to timestamptz,
  p_customer uuid default null, p_words text[] default null)
returns table(segment text, n bigint, total numeric)
language sql stable security invoker set search_path = public, pg_temp as $$
  with w as (
    select coalesce(array_agg(x) filter (where x <> ''), '{}') as words
      from unnest(coalesce(p_words, '{}')) as u(v), lateral regexp_replace(lower(u.v), '[^a-z0-9]', '', 'g') as x)
  select case c.channel when 'kurumsal' then 'kurumsal' when 'bayi' then 'bayi' else 'perakende' end,
         count(*), coalesce(sum(s.grand_total), 0)::numeric(14,2)
    from public.sales s left join public.customers c on c.id = s.customer_id, w
   where s.business_id = p_business and s.status = 'tamamlandi' and s.sold_at >= p_from and s.sold_at < p_to
     and (p_customer is null or s.customer_id = p_customer)
     and (cardinality(w.words) = 0 or (c.id is not null and not exists (
           select 1 from unnest(w.words) x where c.name_norm not like '%' || x || '%')))
   group by 1
$$;

select app.apply_grants();
select 'SONUC: fn=' || (select count(*) from pg_proc where proname in ('sales_search', 'sales_totals') and pronamespace = 'public'::regnamespace)
    || ' invoker=' || (select bool_and(not prosecdef) from pg_proc where proname in ('sales_search', 'sales_totals'))
    || ' bugun_satis=' || (select count(*) from public.sales where sold_at >= date_trunc('day', now() at time zone 'Europe/Istanbul') at time zone 'Europe/Istanbul');
commit;
