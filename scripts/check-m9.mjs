// M9 checks for the admin dashboard (spec/plans/milestone-9.md, 5). No Gemini call.
// Run: node --env-file=.env.local --env-file=.env.demo.local scripts/check-m9.mjs http://localhost:3000
// demo1 is made admin for the run only, and its role is put back at the end, also after a failure.
// Nothing else is written.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '../js/config.js';

const baseUrl = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const TABLES = ['profiles', 'daily_logs', 'weekly_cycles'];

let failed = 0;
function report(name, pass, detail = '') {
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

if (!SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY || !process.env.DEMO_PASSWORD) {
  console.log('Stopped: .env.local or .env.demo.local is not filled in yet.');
  process.exit(1);
}

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, options);

async function signIn(email) {
  const { data, error } = await createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, options)
    .auth.signInWithPassword({ email, password: process.env.DEMO_PASSWORD });
  if (error) throw new Error(`sign in ${email}: ${error.message}`);
  return { id: data.user.id, token: data.session.access_token };
}

async function ask(token, body, headers = {}) {
  const res = await fetch(`${baseUrl}/api/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function totals() {
  const out = {};
  for (const t of TABLES) {
    const { count, error } = await admin.from(t).select('*', { count: 'exact', head: true });
    if (error) throw error;
    out[t] = count;
  }
  return out;
}

const setRole = async (id, role) => {
  const { error } = await admin.from('profiles').update({ role }).eq('id', id);
  if (error) throw error;
};

const ADMIN_CALLS = (id) => [
  { action: 'admin_overview' },
  { action: 'admin_list_users' },
  { action: 'admin_get_user', user_id: id },
  { action: 'admin_get_progress', user_id: id },
];

let restore = null;
try {
  const d1 = await signIn('demo1@example.com');
  const d2 = await signIn('demo2@example.com');
  const { data: before1, error } = await admin.from('profiles').select('role').eq('id', d1.id).single();
  if (error) throw error;

  // 1, 2. A regular user gets 403 from every admin action, also with role: 'admin' in the body.
  if (before1.role === 'admin') console.log('note: demo1 was already admin');
  else {
    for (const body of ADMIN_CALLS(d2.id)) {
      const r = await ask(d1.token, { ...body, role: 'admin' });
      report(`regular user: ${body.action} gives 403 forbidden, no data`, r.status === 403 && r.body?.error?.code === 'forbidden' && !('data' in r.body), `HTTP ${r.status}`);
    }
  }
  for (const body of ADMIN_CALLS(d1.id)) {
    const r = await ask(d2.token, body);
    report(`demo2: ${body.action} gives 403`, r.status === 403 && r.body?.error?.code === 'forbidden', `HTTP ${r.status}`);
  }

  const counts0 = await totals();
  restore = async () => setRole(d1.id, before1.role);
  await setRole(d1.id, 'admin');

  // 9. is_admin, never role.
  const p1 = await ask(d1.token, { action: 'get_profile' });
  const p2 = await ask(d2.token, { action: 'get_profile' });
  report('get_profile: is_admin true for the admin, without role', p1.body?.data?.is_admin === true && !('role' in p1.body.data));
  report('get_profile: is_admin false for a regular user, without role', p2.body?.data?.is_admin === false && !('role' in p2.body.data));

  // 3. The list of every user, by email.
  const list = await ask(d1.token, { action: 'admin_list_users' });
  const emails = (list.body?.data ?? []).map((u) => u.email);
  report('admin: list of users with emails, demo1 to demo5',
    list.status === 200 && [1, 2, 3, 4, 5].every((n) => emails.includes(`demo${n}@example.com`)), `${emails.length} users`);
  const named = (list.body?.data ?? []).filter((u) => u.name !== null).map((u) => u.name);
  report('admin: the list has names and is sorted by name, those without a profile last',
    named.length > 0 && named.join() === [...named].sort((a, b) => a.localeCompare(b, 'he')).join()
      && (list.body?.data ?? []).slice(named.length).every((u) => u.name === null));

  // The overview of all users (section 8 of the plan).
  const ov = await ask(d1.token, { action: 'admin_overview' });
  const o = ov.body?.data;
  report('admin_overview: every user counted, with the current week by default',
    ov.status === 200 && o.users.registered === emails.length && o.filters.period === 'week' && o.weeks.length === 1
      && 'goals_percent' in o.previous,
    o ? `${o.users.registered} users, ${o.weeks.length} weeks` : `HTTP ${ov.status}`);
  const four = await ask(d1.token, { action: 'admin_overview', period: '4w' });
  report('admin_overview: the 4 weeks period', four.status === 200 && four.body.data.weeks.length === 4, `HTTP ${four.status}`);
  const pastWeek = await ask(d1.token, { action: 'admin_overview', period: o?.past_weeks?.[0] });
  report('admin_overview: a past week', pastWeek.status === 200 && pastWeek.body.data.weeks.length === 1, `HTTP ${pastWeek.status}`);
  report('admin_overview: no birth dates or roles in the answer', !/"(birth_date|role)"/.test(JSON.stringify(o ?? {})));
  report('admin_overview: names only in the attention list',
    (o?.attention ?? []).every((a) => 'name' in a) && !/"name"/.test(JSON.stringify({ ...o, attention: [] })));
  const month = await ask(d1.token, { action: 'admin_overview', period: o?.months?.[o.months.length - 1], sex: 'female' });
  report('admin_overview: a month and a sex filter', month.status === 200 && month.body.data.composition.sex[1].count === 0,
    `HTTP ${month.status}`);
  const badFilter = await ask(d1.token, { action: 'admin_overview', goal: 'fly' });
  report('admin_overview: an unknown filter gives 400', badFilter.status === 400, `HTTP ${badFilter.status}`);

  // 4, 6. demo2's data against the tables.
  const got = await ask(d1.token, { action: 'admin_get_user', user_id: d2.id });
  const u = got.body?.data;
  const { data: prof } = await admin.from('profiles').select('weight_kg, baseline, goal').eq('id', d2.id).single();
  const { count: cycleCount } = await admin.from('weekly_cycles').select('*', { count: 'exact', head: true }).eq('user_id', d2.id);
  const { count: logCount } = await admin.from('daily_logs').select('*', { count: 'exact', head: true }).eq('user_id', d2.id);
  report('admin_get_user: email, baseline and goal match the table',
    got.status === 200 && u.email === 'demo2@example.com' && JSON.stringify(u.profile.baseline) === JSON.stringify(prof.baseline) && u.profile.goal === prof.goal);
  report('admin_get_user: the name beside the profile, no birth date or role',
    typeof u.name === 'string' && !('name' in u.profile) && !('birth_date' in u.profile) && !('role' in u.profile));
  report('admin_get_user: every cycle and every day', u.cycles.length === Math.min(cycleCount, 52) && u.logs.length === Math.min(logCount, 400),
    `${u.cycles.length}/${cycleCount} cycles, ${u.logs.length}/${logCount} days`);
  report('admin_get_user: days oldest first, no meals sent',
    u.logs.every((l, i) => i === 0 || u.logs[i - 1].log_date < l.log_date) && u.logs.every((l) => !('meals' in l)));
  const t = u.targets;
  report('admin_get_user: targets present and consistent',
    t && t.tdee > 1000 && t.calorie_target >= 1200 && t.protein_target === Math.round(1.6 * t.current_kg)
      && t.bmi === Math.round((t.current_kg / ((u.profile.height_cm / 100) ** 2)) * 10) / 10,
    t ? `TDEE ${t.tdee}, target ${t.calorie_target}, protein ${t.protein_target}, BMI ${t.bmi}` : 'none');

  // 5. The same progress the user sees.
  const mine = await ask(d2.token, { action: 'get_progress', period: 'all' });
  const theirs = await ask(d1.token, { action: 'admin_get_progress', user_id: d2.id });
  report('admin_get_progress equals the user\'s own "all" progress',
    theirs.status === 200 && JSON.stringify(theirs.body.data) === JSON.stringify(mine.body.data));

  // 7. Bad and unknown ids.
  const bad = await ask(d1.token, { action: 'admin_get_user', user_id: 'not-a-uuid' });
  report('invalid user_id: 400', bad.status === 400 && bad.body?.error?.code === 'bad_request', `HTTP ${bad.status}`);
  const unknown = await ask(d1.token, { action: 'admin_get_user', user_id: '00000000-0000-4000-8000-000000000000' });
  report('unknown user: 404 not_found', unknown.status === 404, `HTTP ${unknown.status}`);
  const noProfile = (list.body?.data ?? []).find((x) => !x.has_profile);
  if (noProfile) {
    const r = await ask(d1.token, { action: 'admin_get_user', user_id: noProfile.user_id });
    report('user without a profile: profile null, no server error', r.status === 200 && r.body.data.profile === null, `HTTP ${r.status}`);
  } else console.log('skip  no user without a profile right now');

  // 10. No token, and the automation path.
  const noToken = await ask(null, { action: 'admin_list_users' });
  report('no token: 401', noToken.status === 401, `HTTP ${noToken.status}`);
  if (process.env.AUTOMATION_SECRET) {
    const auto = await ask(null, { action: 'admin_list_users' }, { 'x-automation-secret': process.env.AUTOMATION_SECRET });
    report('automation secret: admin actions are not allowed (400)', auto.status === 400, `HTTP ${auto.status}`);
  } else console.log('skip  AUTOMATION_SECRET is not set');

  // 8. Read only.
  await restore();
  restore = null;
  const counts1 = await totals();
  report('row counts in the three tables did not change', JSON.stringify(counts0) === JSON.stringify(counts1), JSON.stringify(counts1));

  const after = await ask(d1.token, { action: 'admin_list_users' });
  report('after the run demo1 is a regular user again (403)', after.status === 403, `HTTP ${after.status}`);
} catch (err) {
  failed++;
  console.log(`FAIL  run stopped: ${err?.message ?? err}`);
} finally {
  if (restore) await restore();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll M9 checks passed');
process.exit(failed ? 1 : 0);
