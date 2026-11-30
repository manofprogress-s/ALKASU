-- Y-14/D-126: Hüseyin'e Kasa ve Raporlar kapatılır (yalnızca bu üyelik). Diğer rol, bayrak ve yetkiler değişmez.
begin;
-- Y-14 (D-126): kişiye özel kapatılan alanlar (Kasa, Raporlar).
-- Rol ve diğer yetkiler değişmez; yalnızca memberships.blocked_areas içinde adı geçen alanın
-- menüsü, sayfası, RPC'si ve tablo okuması o üyelik için kapanır. Yönetici olsa bile geçerlidir.

alter table public.memberships add column if not exists blocked_areas text[] not null default '{}';
alter table public.memberships drop constraint if exists memberships_blocked_areas_check;
alter table public.memberships add constraint memberships_blocked_areas_check
  check (blocked_areas <@ array['kasa', 'raporlar']::text[]);

-- Oturumdaki kullanıcı bu işletmede bu alana kapalı mı?
create or replace function app.area_blocked(p_business uuid, p_area text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.memberships m
                  where m.user_id = auth.uid() and m.business_id = p_business and m.active
                    and p_area = any(m.blocked_areas))
$$;

-- RLS için sorgu başına (D-108): kullanıcının bu alana kapalı olduğu işletmeler
create or replace function app.blocked_businesses(p_area text) returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(m.business_id), '{}')
    from public.memberships m
   where m.user_id = auth.uid() and m.active and p_area = any(m.blocked_areas)
$$;

create or replace function app.require_area(p_business uuid, p_area text) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if app.area_blocked(p_business, p_area) then
    raise exception 'Bu alana erişim yetkiniz yok' using errcode = '42501';
  end if;
end $$;

-- Arayüz menüyü buna göre gizler
create or replace function public.my_context() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'business_id', b.id, 'business_name', b.name,
    'location_id', app.default_location(b.id),
    'membership_id', m.id, 'role', m.role, 'display_name', m.display_name, 'title', m.title,
    'customer_id', m.customer_id, 'must_change_password', m.must_change_password,
    'blocked_areas', to_jsonb(m.blocked_areas)
  ) order by b.name), '[]'::jsonb)
  from public.memberships m join public.businesses b on b.id = m.business_id
  where m.user_id = auth.uid() and m.active
$$;

-- Kasa tabloları: doğrudan okuma da kapanır
drop policy if exists cash_sessions_select on public.cash_sessions;
create policy cash_sessions_select on public.cash_sessions for select using (
  business_id in (select unnest(app.role_businesses(array['yonetici'::member_role])))
  and business_id not in (select unnest(app.blocked_businesses('kasa'))));
drop policy if exists cash_movements_select on public.cash_movements;
create policy cash_movements_select on public.cash_movements for select using (
  business_id in (select unnest(app.role_businesses(array['yonetici'::member_role])))
  and business_id not in (select unnest(app.blocked_businesses('kasa'))));

-- Kasa ve Rapor RPC'leri (gövdeler aynı; yalnızca require_area eklendi). Panoda kasa özeti kapalı kullanıcıya gelmez.
CREATE OR REPLACE FUNCTION public.add_cash_movement(p_business uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_amt numeric := round((p->>'amount')::numeric, 2); v_sess public.cash_sessions; v_type text := p->>'type';
begin
  perform app.require_role(p_business, 'yonetici');
  perform app.require_area(p_business, 'kasa');  -- Y-14: kişiye özel kapatılan alan
  if v_type not in ('giris', 'cikis', 'duzeltme') then raise exception 'Hareket türü geçersiz' using errcode = '22023'; end if;
  if v_amt is null or v_amt = 0 or (v_type <> 'duzeltme' and v_amt < 0) then
    raise exception 'Tutar geçersiz' using errcode = '22023';
  end if;
  if coalesce(trim(p->>'note'), '') = '' then raise exception 'Açıklama zorunludur' using errcode = '22023'; end if;
  v_sess := app.ensure_session(p_business, app.default_location(p_business));
  perform app.post_cash(p_business, v_sess.id, v_type,
                        case when v_type = 'cikis' then -v_amt else v_amt end, 'manual', null, trim(p->>'note'));
  perform app.audit(p_business, 'kasa_' || v_type, 'cash_movements', v_sess.id::text, null, p);
end $function$
;

CREATE OR REPLACE FUNCTION public.cash_session_summary(p_business uuid, p_session uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s public.cash_sessions; v jsonb; v_pos numeric;
begin
  perform app.require_role(p_business, 'yonetici');
  perform app.require_area(p_business, 'kasa');  -- Y-14: kişiye özel kapatılan alan
  if p_session is null then
    select * into s from public.cash_sessions where business_id = p_business and status = 'acik'
     and location_id = app.default_location(p_business);
    if s.id is null then
      return jsonb_build_object('status', 'yok',
        'opening_cash', coalesce((select carry_over from public.cash_sessions where business_id = p_business and status = 'kapali'
                                   order by closed_at desc limit 1), 0));
    end if;
  else
    select * into s from public.cash_sessions where id = p_session and business_id = p_business;
    if s.id is null then raise exception 'Kasa günü bulunamadı' using errcode = 'P0002'; end if;
  end if;

  select coalesce(jsonb_object_agg(type, total), '{}'::jsonb) into v
    from (select type, sum(amount) as total from public.cash_movements where session_id = s.id group by type) t;

  v_pos := coalesce((select sum(sp.amount) from public.sale_payments sp join public.sales sa on sa.id = sp.sale_id
                      where sa.session_id = s.id and sa.status = 'tamamlandi' and sp.method = 'pos'), 0)
         + coalesce((select sum(amount) from public.customer_payments where session_id = s.id and method = 'pos'), 0)
         - coalesce((select sum(amount) from public.customer_payments where cancel_session_id = s.id and method = 'pos'), 0)
         - coalesce((select sum(rp.amount) from public.return_payments rp join public.returns r on r.id = rp.return_id
                      where r.session_id = s.id and rp.method = 'pos'), 0);

  return jsonb_build_object(
    'id', s.id, 'no', s.no, 'status', s.status, 'opened_at', s.opened_at, 'closed_at', s.closed_at,
    'opening_cash', s.opening_cash,
    'movements', v,
    'expected_cash', coalesce(s.expected_cash, s.opening_cash + coalesce((select sum(amount) from public.cash_movements
                                                                          where session_id = s.id and type <> 'gun_sonu_teslim'), 0)),
    'pos_expected', coalesce(s.pos_expected, v_pos),
    'sales_count', (select count(*) from public.sales where session_id = s.id and status = 'tamamlandi'),
    'sales_total', coalesce((select sum(grand_total) from public.sales where session_id = s.id and status = 'tamamlandi'), 0),
    'goods_total', coalesce((select sum(goods_net) from public.sales where session_id = s.id and status = 'tamamlandi'), 0),
    'credit_sales', coalesce((select sum(sp.amount) from public.sale_payments sp join public.sales sa on sa.id = sp.sale_id
                               where sa.session_id = s.id and sa.status = 'tamamlandi' and sp.method = 'veresiye'), 0),
    'late_sync_count', (select count(*) from public.sales where session_id = s.id and late_sync),
    'counted_cash', s.counted_cash, 'cash_diff', s.cash_diff, 'diff_note', s.diff_note,
    'pos_slip', s.pos_slip, 'pos_diff', s.pos_diff, 'carry_over', s.carry_over
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.close_cash_session(p_business uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  s        public.cash_sessions;
  v_set    public.app_settings;
  v_sum    jsonb;
  v_exp    numeric;
  v_cnt    numeric := round((p->>'counted_cash')::numeric, 2);
  v_carry  numeric := round((p->>'carry_over')::numeric, 2);
  v_slip   numeric := round(nullif(p->>'pos_slip', '')::numeric, 2);
  v_posexp numeric;
  v_diff   numeric;
begin
  perform app.require_role(p_business, 'yonetici');
  perform app.require_area(p_business, 'kasa');  -- Y-14: kişiye özel kapatılan alan
  select * into s from public.cash_sessions where id = (p->>'session_id')::uuid and business_id = p_business for update;
  if s.id is null then raise exception 'Kasa günü bulunamadı' using errcode = 'P0002'; end if;
  if s.status <> 'acik' then raise exception 'Kasa günü zaten kapalı (K-06)' using errcode = 'P0001'; end if;
  if v_cnt is null or v_cnt < 0 then raise exception 'Sayılan nakit girilmelidir' using errcode = '22023'; end if;
  if v_carry is null or v_carry < 0 or v_carry > v_cnt then
    raise exception 'Devreden nakit 0 ile sayılan nakit arasında olmalıdır (K-05)' using errcode = '22023';
  end if;
  select * into v_set from public.app_settings where business_id = p_business;

  v_sum := public.cash_session_summary(p_business, s.id);
  v_exp := (v_sum->>'expected_cash')::numeric;
  v_posexp := (v_sum->>'pos_expected')::numeric;
  v_diff := v_cnt - v_exp;
  if abs(v_diff) > v_set.cash_diff_tolerance and coalesce(trim(p->>'diff_note'), '') = '' then
    raise exception 'Kasa farkı % ₺ toleransı (% ₺) aşıyor; açıklama zorunludur (K-04)', v_diff, v_set.cash_diff_tolerance
      using errcode = '22023';
  end if;

  -- K-05: sayılan − devreden = gün sonu teslim
  perform app.post_cash(p_business, s.id, 'gun_sonu_teslim', -(v_cnt - v_carry), 'cash_session', s.id, 'Gün sonu teslim');

  update public.cash_sessions set
    status = 'kapali', closed_at = now(), closed_by = auth.uid(),
    expected_cash = v_exp, counted_cash = v_cnt, cash_diff = v_diff, diff_note = nullif(trim(p->>'diff_note'), ''),
    pos_expected = v_posexp, pos_slip = v_slip, pos_diff = case when v_slip is not null then v_slip - v_posexp end,
    carry_over = v_carry
  where id = s.id;

  perform app.audit(p_business, 'kasa_kapanis', 'cash_sessions', s.id::text, null,
                    jsonb_build_object('expected', v_exp, 'counted', v_cnt, 'diff', v_diff, 'carry_over', v_carry,
                                       'pos_expected', v_posexp, 'pos_slip', v_slip));
  return public.cash_session_summary(p_business, s.id);
end $function$
;

CREATE OR REPLACE FUNCTION public.report_containers(p_business uuid)
 RETURNS TABLE(customer_id uuid, customer_code text, customer_name text, product_id uuid, product_name text, qty integer, amount numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  perform app.require_role(p_business, 'yonetici', 'satis');
  perform app.require_area(p_business, 'raporlar');  -- Y-14: kişiye özel kapatılan alan
  return query
  select b.customer_id, c.code, coalesce(c.name, 'Perakende (kayıtsız)'), b.product_id, pr.name, b.qty, b.amount
    from public.container_balances b join public.products pr on pr.id = b.product_id
    left join public.customers c on c.id = b.customer_id
   where b.business_id = p_business
   order by b.qty desc, c.name;
end $function$
;

CREATE OR REPLACE FUNCTION public.report_daily_sales(p_business uuid, p_from date, p_to date)
 RETURNS TABLE(day date, sales_count bigint, goods_gross numeric, discount numeric, goods_net numeric, returns_total numeric, net_revenue numeric, deposit numeric, cash numeric, pos numeric, credit numeric, cost numeric, gross_profit numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform app.require_role(p_business, 'yonetici');  -- G-18: günlük/haftalık/aylık rapor ve kâr yalnızca yönetici
  perform app.require_area(p_business, 'raporlar');  -- Y-14: kişiye özel kapatılan alan
  return query select * from app.daily_sales(p_business, p_from, p_to, true);
end $function$
;

CREATE OR REPLACE FUNCTION public.report_product_sales(p_business uuid, p_from date, p_to date, p_group text DEFAULT 'urun'::text)
 RETURNS TABLE(key_id uuid, key_name text, brand_name text, qty_base bigint, revenue numeric, cost numeric, gross_profit numeric, margin_pct numeric, missing_cost boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
declare v_admin boolean;
begin
  perform app.require_role(p_business, 'yonetici');  -- G-18: yalnızca yönetici
  perform app.require_area(p_business, 'raporlar');  -- Y-14: kişiye özel kapatılan alan
  if p_group not in ('urun', 'marka', 'kategori') then raise exception 'Gruplama geçersiz' using errcode = '22023'; end if;
  v_admin := app.is_admin(p_business);
  return query
  with lines as (
    select i.product_id, i.base_qty as q, i.line_net as rev, c.total_cost as cost, not c.has_cost as nocost
      from public.sales sa join public.sale_items i on i.sale_id = sa.id join public.sale_item_costs c on c.sale_item_id = i.id
     where sa.business_id = p_business and sa.status = 'tamamlandi' and sa.sold_at >= app.day_start(p_from) and sa.sold_at < app.day_start(p_to + 1)
    union all
    select ri.product_id, -ri.base_qty, -ri.refund_amount, -rc.total_cost, false
      from public.returns re join public.return_items ri on ri.return_id = re.id join public.return_item_costs rc on rc.return_item_id = ri.id
     where re.business_id = p_business and re.created_at >= app.day_start(p_from) and re.created_at < app.day_start(p_to + 1)),
  g as (
    select case p_group when 'urun' then pr.id when 'marka' then pr.brand_id else pr.category_id end as k,
           case p_group when 'urun' then pr.name when 'marka' then coalesce(b.name, '(Markasız)') else coalesce(ca.name, '(Kategorisiz)') end as nm,
           case when p_group = 'urun' then b.name end as bn,
           sum(l.q)::bigint as q, sum(l.rev) as rev, sum(l.cost) as cost, bool_or(l.nocost) as nocost
      from lines l join public.products pr on pr.id = l.product_id
      left join public.brands b on b.id = pr.brand_id left join public.categories ca on ca.id = pr.category_id
     group by 1, 2, 3)
  select g.k, g.nm, g.bn, g.q, g.rev,
         case when v_admin then g.cost end,
         case when v_admin then g.rev - g.cost end,
         case when v_admin and g.rev <> 0 then round((g.rev - g.cost) * 100 / g.rev, 1) end,
         case when v_admin then g.nocost end
    from g order by g.rev desc nulls last;
end $function$
;

CREATE OR REPLACE FUNCTION public.report_receivables(p_business uuid)
 RETURNS TABLE(customer_id uuid, code text, name text, phone text, credit_limit numeric, unlimited_credit boolean, balance numeric, d0_30 numeric, d31_60 numeric, d61_90 numeric, d90_plus numeric, last_payment_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
declare c record; e record; v_left numeric; v_take numeric; a numeric[];
begin
  perform app.require_role(p_business, 'yonetici');
  perform app.require_area(p_business, 'raporlar');  -- Y-14: kişiye özel kapatılan alan
  for c in select cu.*, (select coalesce(sum(amount), 0) from public.customer_ledger where customer_id = cu.id) as bal
             from public.customers cu where cu.business_id = p_business loop
    continue when c.bal = 0;
    a := array[0, 0, 0, 0]::numeric[];
    v_left := c.bal;
    if v_left > 0 then
      -- Bakiye en yeni borç kayıtlarından oluşur (ödemeler en eskiyi kapatır)
      for e in select amount, created_at from public.customer_ledger where customer_id = c.id and amount > 0 order by created_at desc, id desc loop
        exit when v_left <= 0;
        v_take := least(e.amount, v_left);
        v_left := v_left - v_take;
        if now() - e.created_at <= interval '30 days' then a[1] := a[1] + v_take;
        elsif now() - e.created_at <= interval '60 days' then a[2] := a[2] + v_take;
        elsif now() - e.created_at <= interval '90 days' then a[3] := a[3] + v_take;
        else a[4] := a[4] + v_take;
        end if;
      end loop;
    end if;
    customer_id := c.id; code := c.code; name := c.name; phone := c.phone; credit_limit := c.credit_limit;
    unlimited_credit := c.unlimited_credit; balance := c.bal;
    d0_30 := a[1]; d31_60 := a[2]; d61_90 := a[3]; d90_plus := a[4];
    last_payment_at := (select max(created_at) from public.customer_payments where customer_id = c.id and status = 'gecerli');
    return next;
  end loop;
end $function$
;

CREATE OR REPLACE FUNCTION public.profit_report(p_business uuid, p_from date, p_to date, p_grain text DEFAULT 'ay'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v jsonb;
begin
  perform app.require_role(p_business, 'yonetici');
  perform app.require_area(p_business, 'raporlar');  -- Y-14: kişiye özel kapatılan alan
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Tarih aralığı geçersiz' using errcode = '22023'; end if;
  if p_to - p_from > 800 then raise exception 'En fazla 2 yıllık aralık seçilebilir' using errcode = '22023'; end if;
  if p_grain not in ('ay', 'hafta') then raise exception 'Dönem türü geçersiz' using errcode = '22023'; end if;

  with days as (
    select d::date as day,
           greatest(p_from, case when p_grain = 'ay' then date_trunc('month', d) else date_trunc('week', d) end::date) as ps
      from generate_series(p_from, p_to, interval '1 day') d),
  periods as (select ps, max(day) as pe from days group by ps),
  sl as (   -- satışlar: ürün tutarı (depozito hariç), fatura durumu
    select dd.ps,
           sum(sa.goods_net) filter (where inv.ok) as invoiced,
           sum(sa.goods_net) filter (where not inv.ok) as uninvoiced,
           count(*) as n,
           sum((select coalesce(sum(c.total_cost), 0) from public.sale_items i join public.sale_item_costs c on c.sale_item_id = i.id
                 where i.sale_id = sa.id)) as cost
      from public.sales sa
      join days dd on dd.day = app.local_date(sa.sold_at)
      cross join lateral (select exists (select 1 from public.invoice_sales xs join public.invoices x on x.id = xs.invoice_id
                                          where xs.sale_id = sa.id and xs.active
                                            and x.status in ('gonderildi', 'resmilesti')) as ok) inv
     where sa.business_id = p_business and sa.status = 'tamamlandi'
       and sa.sold_at >= (p_from::timestamp at time zone 'Europe/Istanbul')
       and sa.sold_at < ((p_to + 1)::timestamp at time zone 'Europe/Istanbul')
     group by dd.ps),
  rt as (   -- iadeler (iade tarihinde düşülür)
    select dd.ps, sum(ri.refund_amount) as refund, sum(rc.total_cost) as rcost
      from public.returns re
      join days dd on dd.day = app.local_date(re.created_at)
      join public.return_items ri on ri.return_id = re.id
      left join public.return_item_costs rc on rc.return_item_id = ri.id
     where re.business_id = p_business
     group by dd.ps),
  pu as (   -- mal kabul (onaylı) — alış fiyatı × miktar, belge tarihinde
    select dd.ps, sum(pc.line_total) as amount, count(distinct p.id) as n
      from public.purchases p
      join days dd on dd.day = p.doc_date
      join public.purchase_items pi on pi.purchase_id = p.id
      join public.purchase_item_costs pc on pc.purchase_item_id = pi.id
     where p.business_id = p_business and p.status = 'onaylandi'
     group by dd.ps),
  ex as (
    select dd.ps, sum(e.amount) as amount
      from public.expenses e join days dd on dd.day = e.expense_date
     where e.business_id = p_business and e.status = 'gecerli'
     group by dd.ps),
  exc as (
    select x.ps, jsonb_object_agg(x.name, x.amount order by x.sort) as cats
      from (select dd.ps, c.name, min(c.sort) as sort, sum(e.amount) as amount
              from public.expenses e join days dd on dd.day = e.expense_date
              join public.expense_categories c on c.id = e.category_id
             where e.business_id = p_business and e.status = 'gecerli'
             group by dd.ps, c.name) x
     group by x.ps),
  hi as (   -- GG-04: Logo İşbaşı geçmiş faturaları (history_until tarihine kadar; iptaller hariç, iade eksi)
    select dd.ps,
           sum(h.total) filter (where h.direction = 'satis') as income, count(*) filter (where h.direction = 'satis') as ns,
           sum(h.total) filter (where h.direction = 'alis') as purchases, count(*) filter (where h.direction = 'alis') as np
      from public.historical_invoices h
      join days dd on dd.day = app.local_date(h.doc_date)
     where h.business_id = p_business and not h.cancelled
       and app.local_date(h.doc_date) <= coalesce((select s.history_until from public.app_settings s where s.business_id = p_business), date '1900-01-01')
     group by dd.ps),
  res as (
    select pr.ps, pr.pe,
           coalesce(hi.income, 0) as hinc, coalesce(hi.purchases, 0) as hpur, coalesce(hi.ns, 0) as hns, coalesce(hi.np, 0) as hnp,
           coalesce(sl.invoiced, 0) as inv, coalesce(sl.uninvoiced, 0) as uninv, coalesce(sl.n, 0) as n,
           coalesce(rt.refund, 0) as refund,
           coalesce(pu.amount, 0) as purchases, coalesce(pu.n, 0) as pn,
           coalesce(ex.amount, 0) as expenses, coalesce(exc.cats, '{}'::jsonb) as cats,
           coalesce(sl.cost, 0) - coalesce(rt.rcost, 0) as cogs
      from periods pr
      left join sl on sl.ps = pr.ps left join rt on rt.ps = pr.ps left join pu on pu.ps = pr.ps
      left join ex on ex.ps = pr.ps left join exc on exc.ps = pr.ps left join hi on hi.ps = pr.ps)
  select jsonb_build_object(
    'periods', coalesce(jsonb_agg(jsonb_build_object(
        'start', r.ps, 'end', r.pe, 'sales_count', r.n + r.hns,
        'income_invoiced', r.inv + r.hinc, 'income_uninvoiced', r.uninv, 'returns', r.refund,
        'income', r.inv + r.hinc + r.uninv - r.refund,
        'purchases', r.purchases + r.hpur, 'purchase_count', r.pn + r.hnp,
        'expenses', r.expenses, 'expense_categories', r.cats,
        'total_cost', r.purchases + r.hpur + r.expenses,
        'gross_profit', r.inv + r.hinc + r.uninv - r.refund - r.purchases - r.hpur,
        'net_profit', r.inv + r.hinc + r.uninv - r.refund - r.purchases - r.hpur - r.expenses,
        'history_income', r.hinc, 'history_purchases', r.hpur, 'history_sales_count', r.hns, 'history_purchase_count', r.hnp,
        'cogs', r.cogs) order by r.ps), '[]'::jsonb),
    'history_until', (select s.history_until from public.app_settings s where s.business_id = p_business),
    'pending_purchases', (select count(*) from public.purchases p where p.business_id = p_business and p.status = 'onay_bekliyor'
                            and p.doc_date between p_from and p_to))
    into v
    from res r;
  return v;
end $function$
;

CREATE OR REPLACE FUNCTION public.dashboard(p_business uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_role public.member_role; v_today date := app.local_date(now()); d record; v jsonb; v_cust uuid; st record;
begin
  v_role := app.require_role(p_business, 'yonetici', 'satis', 'depo', 'izleyici', 'bayi', 'musteri');
  v := jsonb_build_object('role', v_role, 'today', v_today);
  if v_role = 'musteri' then
    v_cust := app.my_customer(p_business);
    return v || jsonb_build_object(
      'open_orders', (select count(*) from public.orders where customer_id = v_cust and status in ('acik', 'onay_bekliyor')),
      'pending_approval', (select count(*) from public.orders where customer_id = v_cust and status = 'onay_bekliyor'));
  end if;
  if v_role = 'bayi' then
    v_cust := app.my_customer(p_business);
    return v || jsonb_build_object(
      'balance', app.customer_balance(v_cust),
      'open_orders', (select count(*) from public.orders where customer_id = v_cust and status in ('acik', 'onay_bekliyor')),
      'dealer_open', (select count(*) from public.orders where dealer_customer_id = v_cust and status = 'acik'),
      'containers', (select coalesce(sum(qty), 0) from public.container_balances where customer_id = v_cust));
  end if;
  -- stok raporu bir kez hesaplanır (önceden iki kez çağrılıyordu)
  select count(*) filter (where s.status = 'kritik' and not s.is_container) as kritik,
         count(*) filter (where s.status = 'negatif') as negatif
    into st from public.report_stock(p_business) s;
  v := v || jsonb_build_object(
    'critical_count', st.kritik,
    'negative_count', st.negatif,
    'orders_today', (select count(*) from public.orders where business_id = p_business and status = 'acik' and delivery_date <= v_today
                       and dealer_customer_id is null),
    'my_open_orders', (select count(*) from public.orders where business_id = p_business and status = 'acik' and assignee = auth.uid()));
  -- G-18: bugünkü satış ve veresiye satışı tüm personele; brüt kâr yalnızca yöneticiye
  if v_role in ('yonetici', 'satis', 'depo', 'sevkiyat', 'izleyici') then
    select * into d from app.daily_sales(p_business, v_today, v_today, v_role = 'yonetici');
    v := v || jsonb_build_object('sales_count', d.sales_count, 'net_revenue', d.net_revenue, 'cash', d.cash, 'pos', d.pos,
                                 'credit', d.credit, 'deposit', d.deposit, 'gross_profit', d.gross_profit);
  end if;
  if v_role in ('yonetici', 'satis', 'sevkiyat') then
    v := v || jsonb_build_object(
      'pending_approval', (select count(*) from public.orders where business_id = p_business and status = 'onay_bekliyor'),
      'unassigned_orders', (select count(*) from public.orders where business_id = p_business and status = 'acik'
                              and assignee is null and dealer_customer_id is null));
  end if;
  if v_role = 'yonetici' then
    v := v || jsonb_build_object(
      'receivables_total', (select coalesce(sum(amount), 0) from public.customer_ledger where business_id = p_business),
      'pending_purchases', (select count(*) from public.purchases where business_id = p_business and status = 'onay_bekliyor'),
      'open_return_requests', (select count(*) from public.return_requests where business_id = p_business and status = 'bekliyor'),
      'offline_limit_alerts', (select count(*) from public.sales where business_id = p_business and offline_limit_exceeded
                                 and created_at >= app.day_start(v_today - 7)),
      'cash_session', case when app.area_blocked(p_business, 'kasa') then null else public.cash_session_summary(p_business, null) end);
  end if;
  if v_role in ('satis', 'sevkiyat') then
    v := v || jsonb_build_object(
      'my_sales_count', (select count(*) from public.sales where business_id = p_business and created_by = auth.uid()
                           and status = 'tamamlandi' and sold_at >= app.day_start(v_today) and sold_at < app.day_start(v_today + 1)),
      'my_sales_total', (select coalesce(sum(grand_total), 0) from public.sales where business_id = p_business and created_by = auth.uid()
                           and status = 'tamamlandi' and sold_at >= app.day_start(v_today) and sold_at < app.day_start(v_today + 1)));
  end if;
  return v;
end $function$
;

-- RLS yardımcısı politikalarda çağrılır: authenticated çalıştırabilmeli
create or replace function app.apply_grants()
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare f text;
begin
  execute 'revoke all on all tables in schema public from anon, authenticated';
  execute 'grant select on all tables in schema public to authenticated';
  execute 'revoke all on all sequences in schema public from anon, authenticated';
  execute 'revoke execute on all functions in schema public from public, anon';
  execute 'grant execute on all functions in schema public to authenticated, service_role';
  execute 'revoke all on all tables in schema audit from anon, authenticated';
  execute 'grant usage on schema audit to authenticated';
  execute 'grant select on audit.log to authenticated';
  execute 'revoke execute on all functions in schema app from public, anon, authenticated';
  foreach f in array array['app.uid()', 'app.role_in(uuid)', 'app.is_member(uuid)',
                           'app.has_role(uuid, public.member_role[])', 'app.is_admin(uuid)',
                           'app.local_date(timestamptz)', 'app.can_see_sale(uuid)', 'app.my_customer(uuid)',
                           'app.role_covers(public.member_role, public.member_role[])',
                           'app.is_staff(uuid)', 'app.my_price_list(uuid)', 'app.customer_owner(uuid)',
                           'app.role_businesses(public.member_role[])', 'app.my_customer_ids()', 'app.blocked_businesses(text)'] loop
    if to_regprocedure(f) is not null then
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
  if to_regprocedure('public.public_catalog()') is not null then
    execute 'grant execute on function public.public_catalog() to anon';
  end if;
end $function$;

select app.apply_grants();

do $$
declare m record; v_n int;
begin
  select count(*) into v_n from public.memberships where username = 'htopal' and active;
  if v_n <> 1 then raise exception 'htopal üyeliği tek değil: %', v_n; end if;
  select * into m from public.memberships where username = 'htopal' and active;
  update public.memberships set blocked_areas = array['kasa', 'raporlar'] where id = m.id;
  perform app.audit(m.business_id, 'alan_kisiti', 'memberships', m.id::text,
                    jsonb_build_object('blocked_areas', m.blocked_areas), jsonb_build_object('blocked_areas', array['kasa', 'raporlar']));
end $$;

select 'SONUC: ' || string_agg(m.display_name || ' rol=' || m.role || ' kapali=' || array_to_string(m.blocked_areas, ',')
         || ' bayrak=' || concat_ws(',', case when m.can_backdate then 'gecmis_tarih' end, case when m.can_price then 'fiyat' end, case when m.can_product then 'urun' end)
         || ' yetki=' || coalesce((select string_agg(g.grant_key, ',' order by g.grant_key) from public.member_grants g where g.membership_id = m.id), '-'), ' ; ')
    || ' | diger_kisitli=' || (select count(*) from public.memberships where blocked_areas <> '{}' and username is distinct from 'htopal')
  from public.memberships m where m.username = 'htopal';
commit;
