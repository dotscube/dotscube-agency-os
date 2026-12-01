-- =====================================================================
-- Office location attendance (geofence). Runs before 50_ (which deletes agencies).
-- =====================================================================
\set ON_ERROR_STOP 1
\o /dev/null

delete from public.attendance_records where employee_id in (tst.id('emp_seo'), tst.id('emp_pm'));

-- ---------- without an office location nothing changes ----------
select tst.login('seo@a.test'); set role authenticated;
select tst.lives($$select public.attendance_check_in()$$, 'no office set: check-in works without location');
reset role;
delete from public.attendance_records where employee_id = tst.id('emp_seo');

-- ---------- only attendance-policy managers configure offices ----------
select tst.login('seo@a.test'); set role authenticated;
select tst.throws($$insert into public.office_locations(org_id, name, latitude, longitude) values (tst.id('orgA'), 'Fake', 26.87, 75.77)$$,
  'employee cannot add an office location', '42501');
select tst.throws($$select public.set_attendance_anywhere(tst.id('emp_seo'), true)$$, 'employee cannot exempt themselves', '42501');
reset role;
select tst.login('owner@a.test'); set role authenticated;
select tst.lives($$insert into public.office_locations(org_id, name, latitude, longitude, radius_m)
  values (tst.id('orgA'), 'Jaipur campus', 26.870600, 75.775200, 100)$$, 'admin adds the office location');
select tst.throws($$insert into public.office_locations(org_id, name, latitude, longitude) values (tst.id('orgA'), 'Bad', 95, 75)$$,
  'impossible coordinates rejected', '23514');
reset role;
select tst.login('owner@b.test'); set role authenticated;
select tst.eq((select count(*) from public.office_locations)::int, 0, 'other agencies cannot see the office locations');
reset role;
select tst.login('seo@a.test'); set role authenticated;
select tst.eq((select count(*) from public.office_locations)::int, 1, 'staff can see their office (to know where to punch)');

-- ---------- punch in rules ----------
select tst.throws($$select public.attendance_check_in()$$, 'check-in without location is refused', 'Location is required');
select tst.throws($$select public.attendance_check_in(26.8886, 75.7752, 20)$$, 'check-in 2 km away is refused', 'Attendance can only be marked at the office');
select tst.throws($$select public.attendance_check_in(26.8706, 75.7752, 900)$$, 'imprecise location (900 m) is refused', 'not precise enough');
select tst.lives($$select public.attendance_check_in(26.87105, 75.7752, 15)$$, 'check-in 50 m from the office is accepted');
reset role;
select tst.ok((select check_in_distance_m between 40 and 60 and check_in_office_id is not null and check_in_accuracy_m = 15 and not location_exempt
  from public.attendance_records where employee_id = tst.id('emp_seo')), 'check-in position, distance and office are recorded');

-- ---------- punch out rules ----------
select tst.login('seo@a.test'); set role authenticated;
select tst.throws($$select public.attendance_check_out(26.8886, 75.7752, 20)$$, 'check-out away from the office is refused', 'Attendance can only be marked at the office');
select tst.ok((select check_out_at is null from public.attendance_records where employee_id = tst.id('emp_seo')), 'refused check-out leaves the day open');
select tst.lives($$select public.attendance_check_out(26.8706, 75.7752, 10)$$, 'check-out at the office is accepted');
reset role;
select tst.ok((select check_out_at is not null and check_out_distance_m < 5 from public.attendance_records where employee_id = tst.id('emp_seo')),
  'check-out position recorded');

-- ---------- exemptions ----------
select tst.login('pm@a.test'); set role authenticated;
update public.employee_profiles set attendance_anywhere = true where id = tst.id('emp_pm');
reset role;
select tst.ok(not (select attendance_anywhere from public.employee_profiles where id = tst.id('emp_pm')), 'staff cannot set the exemption by editing their profile');
select tst.login('owner@a.test'); set role authenticated;
select public.set_attendance_anywhere(tst.id('emp_pm'), true);
reset role;
select tst.login('pm@a.test'); set role authenticated;
select tst.lives($$select public.attendance_check_in(26.9124, 75.7873, 30)$$, 'exempt employee checks in from anywhere');
select tst.lives($$select public.attendance_check_out()$$, 'exempt employee checks out even without location');
reset role;
select tst.ok((select location_exempt and check_in_distance_m > 1000 from public.attendance_records where employee_id = tst.id('emp_pm')),
  'remote punch marked as exempt, position still recorded');

-- ---------- turning the office off lifts the rule ----------
select tst.login('owner@a.test'); set role authenticated;
select public.set_attendance_anywhere(tst.id('emp_pm'), false);
update public.office_locations set is_active = false where org_id = tst.id('orgA');
reset role;
delete from public.attendance_records where employee_id = tst.id('emp_pm');
select tst.login('pm@a.test'); set role authenticated;
select tst.lives($$select public.attendance_check_in()$$, 'inactive office: check-in works again without location');
reset role;
select tst.eq(round(app.distance_m(26.8706, 75.7752, 26.9124, 75.7873))::int between 4750 and 4850, true, 'distance formula (about 4.8 km)');
