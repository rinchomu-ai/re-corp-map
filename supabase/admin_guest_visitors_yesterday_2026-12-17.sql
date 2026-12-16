-- 2026-12-17 「昨日」を足した集計関数に差し替える（先に 2026-12-16 版を実行済みの人向け。1回実行）
create or replace function public.admin_guest_visitors()
returns jsonb
language sql
security definer
set search_path = public
as $$
  with t as (select (now() at time zone 'Asia/Tokyo')::date as today),
  v as (
    select g.visitor_id, (g.viewed_at at time zone 'Asia/Tokyo')::date as day
    from public.guest_views g
    where g.visitor_id not in (select visitor_id from public.admin_devices)
  )
  select jsonb_build_object(
    'today',  (select count(distinct visitor_id) from v, t where visitor_id not like 'ip:%' and day = t.today),
    'yesterday', (select count(distinct visitor_id) from v, t where visitor_id not like 'ip:%' and day = t.today - 1),
    'd7',     (select count(distinct visitor_id) from v, t where visitor_id not like 'ip:%' and day >= t.today - 6),
    'd30',    (select count(distinct visitor_id) from v, t where visitor_id not like 'ip:%' and day >= t.today - 29),
    'total',  (select count(distinct visitor_id) from v where visitor_id not like 'ip:%'),
    'ip_today', (select count(distinct visitor_id) from v, t where visitor_id like 'ip:%' and day = t.today),
    'ip_yesterday', (select count(distinct visitor_id) from v, t where visitor_id like 'ip:%' and day = t.today - 1),
    'ip_d7',    (select count(distinct visitor_id) from v, t where visitor_id like 'ip:%' and day >= t.today - 6),
    'ip_d30',   (select count(distinct visitor_id) from v, t where visitor_id like 'ip:%' and day >= t.today - 29),
    'ip_total', (select count(distinct visitor_id) from v where visitor_id like 'ip:%')
  );
$$;
revoke all on function public.admin_guest_visitors() from public, anon, authenticated;
grant execute on function public.admin_guest_visitors() to service_role;
