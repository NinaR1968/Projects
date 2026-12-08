// M7 checks for account deletion and user separation (spec/plans/milestone-7.md, 5.1). No Gemini call.
// Run: node --env-file=.env.local --env-file=.env.demo.local scripts/check-m7.mjs http://localhost:3000
// Two temporary users are created and deleted. The demo users are only read. A deleted account keeps an anonymous
// profile with its rows (ADR-21); the check removes the temporary users' rows at the end.
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '../js/config.js';
import { todayIL } from '../shared/dates.js';

const baseUrl = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const TABLES = [['profiles', 'id'], ['daily_logs', 'user_id'], ['weekly_cycles', 'user_id']];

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
const publicClient = () => createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, options);

async function call(path, { method = 'POST', token, body = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function rowCounts(id) {
  const counts = {};
  for (const [table, column] of TABLES) {
    const { count, error } = await admin.from(table).select('*', { count: 'exact', head: true }).eq(column, id);
    if (error) throw error;
    counts[table] = count;
  }
  return counts;
}

const authUserExists = async (id) => {
  const { data } = await admin.auth.admin.getUserById(id);
  return Boolean(data?.user);
};

const PROFILE = {
  name: 'בדיקה זמנית',
  sex: 'female',
  birth_date: '1990-05-10',
  height_cm: 165,
  weight_kg: 68,
  body_type: 'mesomorph',
  waist_cm: 78,
  arm_cm: 28,
  leg_cm: 54,
  diet_preferences: ['none'],
  fitness_level: 'low',
  workouts_per_week: 3,
  goal: 'maintain_weight',
};

// A temporary user with a profile, one cycle and one daily row.
async function makeUser(tag, plan) {
  const email = `m7-${tag}-${Date.now()}@example.com`;
  const password = randomBytes(18).toString('base64url');
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const id = data.user.id;
  const { data: s, error: e2 } = await publicClient().auth.signInWithPassword({ email, password });
  if (e2) throw e2;
  const token = s.session.access_token;
  const saved = await call('/api/ask', { token, body: { action: 'save_profile', ...PROFILE } });
  if (saved.status !== 200) throw new Error(`save_profile ${saved.status}`);
  const today = todayIL();
  const { error: e3 } = await admin.from('weekly_cycles').insert({
    user_id: id, cycle_start: today, cycle_end: today, menu: plan.menu, training_plan: plan.training_plan,
  });
  if (e3) throw e3;
  const { error: e4 } = await admin.from('daily_logs').insert({ user_id: id, log_date: today, weight_kg: 68 });
  if (e4) throw e4;
  return { id, email, password, token };
}

const created = [];
try {
  // A real plan shape to copy, from a demo user.
  const { data: plan, error } = await admin.from('weekly_cycles').select('menu, training_plan').limit(1).single();
  if (error) throw error;

  const a = await makeUser('a', plan);
  created.push(a);
  const b = await makeUser('b', plan);
  created.push(b);
  report('two temporary users with rows in all three tables',
    Object.values(await rowCounts(a.id)).every((n) => n === 1) && Object.values(await rowCounts(b.id)).every((n) => n === 1));

  const viaGet = await call('/api/delete-account', { method: 'GET', token: a.token });
  report('GET: 405', viaGet.status === 405 && viaGet.body?.error?.code === 'method_not_allowed', `HTTP ${viaGet.status}`);
  const noToken = await call('/api/delete-account');
  report('no token: 401', noToken.status === 401 && noToken.body?.error?.code === 'unauthorized', `HTTP ${noToken.status}`);
  const badToken = await call('/api/delete-account', { token: 'not-a-token' });
  report('bad token: 401', badToken.status === 401, `HTTP ${badToken.status}`);
  // An id in the body is ignored: only the token decides who is deleted.
  report('after the refused calls both users still exist', await authUserExists(a.id) && await authUserExists(b.id));

  const del = await call('/api/delete-account', { token: a.token, body: { user_id: b.id } });
  report('delete with A token: ok', del.status === 200 && del.body?.ok === true, `HTTP ${del.status}`);
  report('A is gone from auth', !(await authUserExists(a.id)));
  const countsA = await rowCounts(a.id);
  report('A keeps its rows in the three tables', Object.values(countsA).every((n) => n === 1), JSON.stringify(countsA));
  const { data: kept } = await admin.from('profiles')
    .select('status, deleted_at, signed_up_at, name, birth_date, birth_year, role, goal').eq('id', a.id).single();
  report('A profile is marked deleted, without name or birth date',
    kept?.status === 'deleted' && Boolean(kept.deleted_at) && Boolean(kept.signed_up_at) && kept.name === null
      && kept.birth_date === null && kept.birth_year === 1990 && kept.role === 'user' && kept.goal === PROFILE.goal,
    JSON.stringify(kept));
  const { error: signInError } = await publicClient().auth.signInWithPassword({ email: a.email, password: a.password });
  report('A cannot sign in any more', Boolean(signInError));
  const oldToken = await call('/api/ask', { token: a.token, body: { action: 'get_profile' } });
  report('A old token: 401 from /api/ask', oldToken.status === 401, `HTTP ${oldToken.status}`);

  report('B is untouched, with all its rows (user_id in the body ignored)',
    await authUserExists(b.id) && Object.values(await rowCounts(b.id)).every((n) => n === 1));
  const bProfile = await call('/api/ask', { token: b.token, body: { action: 'get_profile' } });
  report('B gets only its own profile', bProfile.status === 200 && bProfile.body?.data?.id === b.id);

  const { data: demo } = await publicClient().auth.signInWithPassword({ email: 'demo1@example.com', password: process.env.DEMO_PASSWORD });
  const demoProfile = await call('/api/ask', { token: demo?.session?.access_token, body: { action: 'get_profile' } });
  report('demo1 still signs in with email and password, and sees its own profile',
    demoProfile.status === 200 && demoProfile.body?.data?.id === demo.user.id && demo.user.id !== b.id);

  const delB = await call('/api/delete-account', { token: b.token });
  report('B deletes itself too', delB.status === 200 && !(await authUserExists(b.id)));
} catch (err) {
  failed++;
  console.log(`FAIL  run stopped: ${err?.message ?? err}`);
} finally {
  // Clean up anything a failure left behind. Only the temporary users are touched.
  for (const u of created) {
    if (await authUserExists(u.id)) await admin.auth.admin.deleteUser(u.id);
    // The anonymous rows the deletion kept: a test user must not count in the dashboard.
    // The logs and the cycles go with the profile (on delete cascade).
    const { error } = await admin.from('profiles').delete().eq('id', u.id);
    if (error) console.log(`Could not remove the rows of a temporary user: ${error.message}`);
  }
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll M7 checks passed');
process.exit(failed ? 1 : 0);
