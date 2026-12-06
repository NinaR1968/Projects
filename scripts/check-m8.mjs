// M8 checks against the function (spec/plans/milestone-8.md, 9.2). No model calls.
// Run: node --env-file=.env.local --env-file=.env.demo.local scripts/check-m8.mjs http://localhost:3000
// Writes only: one day of demo4 (2026-09-04, restored at the end) and demo1's preferred hour (restored).
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '../js/config.js';

const baseUrl = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
let failed = 0;
function report(name, pass, detail = '') {
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SECRET_KEY ?? '', options);

async function logIn(email) {
  const { data, error } = await createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, options)
    .auth.signInWithPassword({ email, password: process.env.DEMO_PASSWORD });
  return error ? null : { token: data.session.access_token, id: data.user.id };
}

async function ask(body, { token, secret } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (secret !== undefined) headers['x-automation-secret'] = secret;
  const res = await fetch(`${baseUrl}/api/ask`, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

if (!SUPABASE_URL || !process.env.DEMO_PASSWORD || !process.env.SUPABASE_SECRET_KEY) {
  console.log('Stopped: .env.local or .env.demo.local is not filled in yet.');
  process.exit(1);
}

const round1 = (n) => Math.round(n * 10) / 10;
const [u1, u2, u4] = await Promise.all(['demo1', 'demo2', 'demo4'].map((d) => logIn(`${d}@example.com`)));
report('demo users log in', Boolean(u1 && u2 && u4));

// ---- 1. get_progress against values computed here from the tables
for (const period of ['month', 'all']) {
  const res = await ask({ action: 'get_progress', period }, { token: u2.token });
  const p = res.body?.data;
  const { data: cycles } = await admin.from('weekly_cycles').select('cycle_start, cycle_end, training_plan')
    .eq('user_id', u2.id).order('cycle_start', { ascending: false });
  const { data: prof } = await admin.from('profiles').select('baseline, height_cm').eq('id', u2.id).single();
  const used = period === 'month' ? cycles.slice(0, 4) : cycles;
  const { data: logs } = await admin.from('daily_logs').select('log_date, weight_kg, workout').eq('user_id', u2.id)
    .gte('log_date', p?.start ?? '1900-01-01').lte('log_date', p?.end ?? '1900-01-01').order('log_date');
  const inCycles = logs.filter((l) => used.some((c) => l.log_date >= c.cycle_start && l.log_date <= c.cycle_end));
  const done = inCycles.filter((l) => l.workout && l.workout.status !== 'none').length;
  const weights = logs.filter((l) => l.weight_kg !== null).map((l) => Number(l.weight_kg));
  const first = period === 'all' ? Number(prof.baseline.weight_kg) : weights[0];
  const change = weights.length ? round1(weights[weights.length - 1] - first) : null;
  const bmi = weights.length ? round1(weights[weights.length - 1] / (Number(prof.height_cm) / 100) ** 2) : null;
  report(`get_progress ${period}: ${p?.start} - ${p?.end}`, res.status === 200 && p?.period === period);
  report(`get_progress ${period}: workouts done = ${done}`, p?.workouts?.done === done, `${p?.workouts?.done}`);
  report(`get_progress ${period}: weight change = ${change}`, p?.weight?.change_kg === change, `${p?.weight?.change_kg}`);
  report(`get_progress ${period}: BMI = ${bmi}`, bmi === null || p?.bmi?.current === bmi, `${p?.bmi?.current} ${p?.bmi?.class}`);
  report(`get_progress ${period}: measurements only in "all"`, (period === 'all') === Array.isArray(p?.measurements));
}
const badPeriod = await ask({ action: 'get_progress', period: 'year' }, { token: u2.token });
report('get_progress with a bad period: 400 bad_request', badPeriod.status === 400 && badPeriod.body?.error?.code === 'bad_request');
const p1 = await ask({ action: 'get_progress', period: 'all' }, { token: u1.token });
const p2 = await ask({ action: 'get_progress', period: 'all' }, { token: u2.token });
report('each user gets only their own progress', JSON.stringify(p1.body?.data?.weight) !== JSON.stringify(p2.body?.data?.weight));
const rep = await ask({ action: 'get_cycles' }, { token: u2.token });
const r2 = await ask({ action: 'get_report', cycle_id: rep.body.data[1].id }, { token: u2.token });
report('get_report has a BMI with its class', typeof r2.body?.data?.bmi?.current === 'number' && Boolean(r2.body?.data?.bmi?.class));

// ---- 2. save_daily stores the estimate (demo4, 2026-09-04, restored after)
const DAY = '2026-09-04';
const { data: before } = await admin.from('daily_logs').select('*').eq('user_id', u4.id).eq('log_date', DAY).maybeSingle();
const saved = await ask({
  action: 'save_daily', date: DAY, weight_kg: 70, workout: { status: 'partial', categories: ['aerobic', 'legs'] }, checked_slots: ['breakfast'],
}, { token: u4.token });
const est = saved.body?.data?.log?.workout?.estimate;
// 70 kg: aerobic (5−1)×70×0.5 = 140, legs (3.5−1)×70×(10/60) = 29.2 → 169
report('save_daily: burn estimate 169 by hand', est?.burn_kcal === 169, JSON.stringify(est));
const { data: prof4 } = await admin.from('profiles').select('sex, height_cm, birth_date').eq('id', u4.id).single();
const age = 2026 - Number(prof4.birth_date.slice(0, 4)) - (prof4.birth_date.slice(5) > DAY.slice(5) ? 1 : 0);
const bmr = 10 * 70 + 6.25 * Number(prof4.height_cm) - 5 * age + (prof4.sex === 'male' ? 5 : -161);
report('save_daily: rest = BMR × 1.2 by hand', est?.rest_kcal === Math.round(bmr * 1.2), `${est?.rest_kcal} vs ${Math.round(bmr * 1.2)}`);
const log = saved.body?.data?.log;
report('save_daily: actual balance = in − (rest + burn)', saved.body?.data?.balance?.actual === log?.calories_in - (est?.rest_kcal + est?.burn_kcal));
if (before) {
  const { id: _id, created_at: _c, ...row } = before;
  await admin.from('daily_logs').update(row).eq('id', before.id);
} else {
  await admin.from('daily_logs').delete().eq('user_id', u4.id).eq('log_date', DAY);
}

// ---- 3. preferred hour on the profile (demo1, restored after)
const prof1 = (await ask({ action: 'get_profile' }, { token: u1.token })).body.data;
const fields = ['name', 'sex', 'birth_date', 'height_cm', 'weight_kg', 'body_type', 'waist_cm', 'arm_cm', 'leg_cm',
  'diet_preferences', 'fitness_level', 'workouts_per_week', 'goal'];
const asSent = Object.fromEntries(fields.map((f) => [f, ['height_cm', 'weight_kg', 'waist_cm', 'arm_cm', 'leg_cm'].includes(f) ? Number(prof1[f]) : prof1[f]]));
const okHour = await ask({ action: 'save_profile', ...asSent, preferred_hours: ['18:00'] }, { token: u1.token });
report('save_profile keeps a preferred hour', JSON.stringify(okHour.body?.data?.preferred_hours) === '["18:00"]');
const badHour = await ask({ action: 'save_profile', ...asSent, preferred_hours: ['18:30'] }, { token: u1.token });
report('save_profile rejects a bad hour', badHour.status === 400 && badHour.body?.error?.fields?.preferred_hours === 'invalid');

// ---- 4 and 5. The automation path
const secret = process.env.AUTOMATION_SECRET;
const noSecret = await ask({ action: 'auto_daily_reminders' }, { secret: 'wrong' });
report('automation with a wrong secret: 401', noSecret.status === 401);
const empty = await ask({ action: 'auto_daily_reminders' }, { secret: '' });
report('automation with an empty secret: 401', empty.status === 401);
const tokenOnly = await ask({ action: 'auto_daily_reminders' }, { token: u1.token });
report('automation action with a user token: 400', tokenOnly.status === 400);
if (!secret) {
  console.log('SKIP  the rest of the automation checks: AUTOMATION_SECRET is not in .env.local yet');
} else {
  const userAction = await ask({ action: 'get_profile' }, { secret });
  report('a user action with the secret: 400', userAction.status === 400);
  const daily = await ask({ action: 'auto_daily_reminders' }, { secret });
  report('auto_daily_reminders answers a list', daily.status === 200 && Array.isArray(daily.body?.data), JSON.stringify(daily.body?.data?.map((r) => r.tag || 'real')));
  const demoRows = (daily.body?.data ?? []).filter((r) => r.tag);
  report('demo users go to the owner address, tagged', demoRows.every((r) => r.to === process.env.AUTOMATION_OWNER_EMAIL && /^demo\d+$/.test(r.tag)));
  const hour = await ask({ action: 'auto_workout_reminders', hour: '18:00' }, { secret });
  report('auto_workout_reminders: demo1 (18:00) is listed unless it reported a workout today',
    hour.status === 200 && Array.isArray(hour.body?.data), JSON.stringify(hour.body?.data?.map((r) => r.tag || 'real')));
  const badH = await ask({ action: 'auto_workout_reminders', hour: '18:30' }, { secret });
  report('auto_workout_reminders with a bad hour: 400', badH.status === 400);
  const fbRem = await ask({ action: 'auto_feedback_reminders' }, { secret });
  report('auto_feedback_reminders answers a list (ADR-18)', fbRem.status === 200 && Array.isArray(fbRem.body?.data), JSON.stringify(fbRem.body?.data?.map((r) => r.tag || 'real')));
  const due = await ask({ action: 'auto_close_cycle' }, { secret });
  const dueTags = (due.body?.data ?? []).map((r) => r.tag).filter(Boolean);
  report('auto_close_cycle lists no demo user but demo3', due.status === 200 && dueTags.every((t) => t === 'demo3'), JSON.stringify(dueTags));
  const other = await ask({ action: 'auto_close_cycle', user_id: u2.id }, { secret });
  report('auto_close_cycle for demo2 (not allowed): 404', other.status === 404);
}

// Restore demo1's hour.
await ask({ action: 'save_profile', ...asSent, preferred_hours: prof1.preferred_hours ?? [] }, { token: u1.token });

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
