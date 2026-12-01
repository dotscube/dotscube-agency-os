-- Dotscube Agency OS: office location attendance (check in/out only at the office).
-- For a project that already ran upgrade_delete_agency.sql. Paste into Supabase > SQL Editor > New query > Run, ONCE.
-- Nothing changes for staff until you add an office under Settings > Office locations.
-- Generated from supabase/migrations (the source of truth).
begin;

-- ===== 20261201000019_attendance_geofence.sql =====
-- =====================================================================
-- 0019 OFFICE LOCATION ATTENDANCE (geofence)
-- * An agency adds one or more office locations (latitude, longitude, radius).
--   As soon as it has an active office location, check-in AND check-out are
--   accepted only within that radius of an office. With none, nothing changes.
-- * The phone/browser sends its GPS position; the DATABASE measures the
--   distance and decides, so the rule can't be skipped by editing the app.
-- * Employees allowed to "mark attendance from anywhere" (field staff, WFH)
--   are not restricted; their position is still recorded when available.
-- * Every check-in/out stores where it happened (position, accuracy,
--   distance, which office) so managers can review it.
-- =====================================================================

create table public.office_locations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 80),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  radius_m integer not null default 100 check (radius_m between 20 and 5000),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.office_locations(org_id);
create trigger trg_office_touch before update on public.office_locations for each row execute function app.touch_updated_at();
create trigger trg_audit after insert or update or delete on public.office_locations for each row execute function app.audit();

alter table public.office_locations enable row level security;
create policy office_select on public.office_locations for select to authenticated
  using (org_id = (select app.org_id()) and (select app.is_internal()));
create policy office_write on public.office_locations for all to authenticated
  using (org_id = (select app.org_id()) and (select app.has_perm('attendance.manage_policy')))
  with check (org_id = (select app.org_id()) and (select app.has_perm('attendance.manage_policy')));
grant select, insert, update, delete on public.office_locations to authenticated;

alter table public.employee_profiles add column attendance_anywhere boolean not null default false;

alter table public.attendance_records
  add column check_in_lat double precision,
  add column check_in_lng double precision,
  add column check_in_accuracy_m integer,
  add column check_in_distance_m integer,
  add column check_in_office_id uuid references public.office_locations(id) on delete set null,
  add column check_out_lat double precision,
  add column check_out_lng double precision,
  add column check_out_accuracy_m integer,
  add column check_out_distance_m integer,
  add column check_out_office_id uuid references public.office_locations(id) on delete set null,
  add column location_exempt boolean not null default false;

-- great-circle distance in metres
create or replace function app.distance_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable set search_path = '' as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- Checks a punch position for the employee. Returns the nearest office and distance,
-- or raises a clear error when the punch must be refused.
create or replace function app.check_punch_location(e public.employee_profiles, p_lat double precision, p_lng double precision,
  p_accuracy double precision, out office_id uuid, out distance_m integer, out exempt boolean)
language plpgsql stable security definer set search_path = '' as $$
declare o record; v_max_accuracy int := 150;
begin
  exempt := e.attendance_anywhere;
  if p_lat is not null and (p_lat not between -90 and 90 or p_lng is null or p_lng not between -180 and 180) then
    raise exception 'Invalid location' using errcode = '22023'; end if;
  if p_lat is not null then
    select l.id, round(app.distance_m(p_lat, p_lng, l.latitude, l.longitude))::int as d, l.radius_m, l.name into o
      from public.office_locations l where l.org_id = e.org_id and l.is_active
     order by app.distance_m(p_lat, p_lng, l.latitude, l.longitude) limit 1;
    office_id := o.id; distance_m := o.d;
  end if;
  if exempt or not exists (select 1 from public.office_locations where org_id = e.org_id and is_active) then return; end if;
  if p_lat is null then
    raise exception 'Location is required to mark attendance. Allow location access in your browser and try again.' using errcode = '42501'; end if;
  if p_accuracy is not null and p_accuracy > v_max_accuracy then
    raise exception 'Your location is not precise enough (about % m). Turn on GPS / precise location and try again.', round(p_accuracy)
      using errcode = '22023'; end if;
  if o.d > o.radius_m then
    raise exception 'You are about % from %. Attendance can only be marked at the office (within % m).',
      case when o.d >= 1000 then round(o.d / 1000.0, 1)::text || ' km' else o.d::text || ' m' end, o.name, o.radius_m
      using errcode = '42501'; end if;
end $$;

-- ---------- punch in / punch out with location ----------
drop function public.attendance_check_in();
create function public.attendance_check_in(p_lat double precision default null, p_lng double precision default null,
  p_accuracy double precision default null) returns public.attendance_records
language plpgsql security definer set search_path = '' as $$
declare e public.employee_profiles; tz text; r public.attendance_records; s public.work_schedules; loc record;
begin
  e := app.require_active_employee();
  loc := app.check_punch_location(e, p_lat, p_lng, p_accuracy);
  select timezone into tz from public.organizations where id = e.org_id;
  s := app.employee_schedule(e.id);
  insert into public.attendance_records(org_id, employee_id, work_date, schedule_id, check_in_at,
    check_in_lat, check_in_lng, check_in_accuracy_m, check_in_distance_m, check_in_office_id, location_exempt)
  values (e.org_id, e.id, (now() at time zone tz)::date, s.id, now(),
    p_lat, p_lng, round(p_accuracy)::int, loc.distance_m, loc.office_id, loc.exempt)
  on conflict (employee_id, work_date) do nothing
  returning * into r;
  if r.id is null then raise exception 'You have already checked in today' using errcode = '23505'; end if;
  return app.recompute_attendance(r.id);
end $$;

drop function public.attendance_check_out();
create function public.attendance_check_out(p_lat double precision default null, p_lng double precision default null,
  p_accuracy double precision default null) returns public.attendance_records
language plpgsql security definer set search_path = '' as $$
declare e public.employee_profiles; r public.attendance_records; loc record;
begin
  e := app.require_active_employee();
  r := app.my_open_record();
  if r.id is null then raise exception 'No open check-in found. Request an attendance correction instead.' using errcode = 'P0002'; end if;
  loc := app.check_punch_location(e, p_lat, p_lng, p_accuracy);
  update public.attendance_breaks set end_at = now() where record_id = r.id and end_at is null;
  update public.attendance_records set check_out_at = now(), check_out_lat = p_lat, check_out_lng = p_lng,
    check_out_accuracy_m = round(p_accuracy)::int, check_out_distance_m = loc.distance_m, check_out_office_id = loc.office_id,
    location_exempt = location_exempt or loc.exempt
   where id = r.id;
  return app.recompute_attendance(r.id);
end $$;

-- who may punch from anywhere (field staff, work from home)
create or replace function public.set_attendance_anywhere(p_employee uuid, p_allowed boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (app.is_internal() and app.has_perm('attendance.manage_policy')) then
    raise exception 'Only people who manage attendance policy can change this' using errcode = '42501'; end if;
  update public.employee_profiles set attendance_anywhere = coalesce(p_allowed, false) where id = p_employee and org_id = app.org_id();
  if not found then raise exception 'Employee not found' using errcode = 'P0002'; end if;
end $$;

-- employees can't grant themselves the exemption by editing their own row
create or replace function app.guard_attendance_anywhere() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.attendance_anywhere is distinct from old.attendance_anywhere and auth.uid() is not null
     and not app.guards_bypassed() and not app.has_perm('attendance.manage_policy') then
    raise exception 'Only people who manage attendance policy can change this' using errcode = '42501'; end if;
  return new;
end $$;
create trigger trg_guard_att_anywhere before update of attendance_anywhere on public.employee_profiles
  for each row execute function app.guard_attendance_anywhere();

revoke execute on function public.attendance_check_in(double precision, double precision, double precision) from public, anon;
revoke execute on function public.attendance_check_out(double precision, double precision, double precision) from public, anon;
revoke execute on function public.set_attendance_anywhere(uuid, boolean) from public, anon;
grant execute on function public.attendance_check_in(double precision, double precision, double precision) to authenticated;
grant execute on function public.attendance_check_out(double precision, double precision, double precision) to authenticated;
grant execute on function public.set_attendance_anywhere(uuid, boolean) to authenticated;
revoke execute on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;

commit;
