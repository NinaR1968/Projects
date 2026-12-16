// M10 checks against the function (spec/plans/milestone-10.md, 6). One real swap_meal makes 1-2 Gemini calls.
// Uses the first demo user with an open cycle, and puts its menu back exactly as it was at the end.
// Run: node --env-file=.env.local --env-file=.env.demo.local scripts/check-m10.mjs http://localhost:3000
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '../js/config.js';
import { menuFoods } from '../lib/plan.js';
import { SWAP_TOLERANCE } from '../shared/nutrition.js';

const baseUrl = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const foods = JSON.parse(readFileSync(new URL('../data/foods.json', import.meta.url)));
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));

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

async function ask(body, token) {
  const res = await fetch(`${baseUrl}/api/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const one = async (q) => {
  const { data, error } = await q;
  if (error) throw error;
  return data;
};

if (!SUPABASE_URL || !process.env.DEMO_PASSWORD || !process.env.SUPABASE_SECRET_KEY) {
  console.log('Stopped: .env.local or .env.demo.local is not filled in yet.');
  process.exit(1);
}

// The first demo user whose newest cycle is still open.
let user = null;
let cycle = null;
for (let n = 1; n <= 5 && !cycle; n++) {
  const u = await logIn(`demo${n}@example.com`);
  if (!u) continue;
  const rows = await one(admin.from('weekly_cycles').select('*').eq('user_id', u.id)
    .order('cycle_start', { ascending: false }).limit(1));
  if (rows[0] && !rows[0].report) {
    user = { ...u, tag: `demo${n}` };
    [cycle] = rows;
  }
}
if (!cycle) {
  console.log('Stopped: no demo user has an open cycle.');
  process.exit(1);
}
console.log(`Using ${user.tag}, cycle ${cycle.cycle_start}..${cycle.cycle_end}`);
const originalMenu = cycle.menu;
const logsBefore = await one(admin.from('daily_logs').select('*').eq('user_id', user.id).order('log_date'));
const profile = await one(admin.from('profiles').select('diet_preferences').eq('id', user.id).single());
const allowed = new Set(menuFoods(foods, profile.diet_preferences).map((f) => f.id));

try {
  const noToken = await ask({ action: 'swap_meal', cycle_id: cycle.id, slot: 'lunch' });
  report('swap_meal without a token: 401', noToken.status === 401);

  const badSlot = await ask({ action: 'swap_meal', cycle_id: cycle.id, slot: 'brunch' }, user.token);
  report('unknown slot: 400 bad_request', badSlot.status === 400 && badSlot.body?.error?.code === 'bad_request');

  const restoreFirst = await ask({ action: 'swap_meal', cycle_id: cycle.id, slot: 'lunch', restore: true }, user.token);
  report('restore with no swap: 400', restoreFirst.status === 400);

  // Another demo user cannot touch this cycle.
  const otherTag = user.tag === 'demo2' ? 'demo3' : 'demo2';
  const other = await logIn(`${otherTag}@example.com`);
  const foreign = await ask({ action: 'swap_meal', cycle_id: cycle.id, slot: 'lunch' }, other.token);
  report(`${otherTag} on ${user.tag}'s cycle: 404 not_found`, foreign.status === 404 && foreign.body?.error?.code === 'not_found');

  // A closed cycle of the same user, if there is one.
  const closed = await one(admin.from('weekly_cycles').select('id').eq('user_id', user.id).not('report', 'is', null).limit(1));
  if (closed[0]) {
    const res = await ask({ action: 'swap_meal', cycle_id: closed[0].id, slot: 'lunch' }, user.token);
    report('closed cycle: 409 cycle_closed', res.status === 409 && res.body?.error?.code === 'cycle_closed');
  }
  report('nothing changed so far', canon((await one(admin.from('weekly_cycles').select('menu').eq('id', cycle.id).single())).menu)
    === canon(originalMenu));

  // The real swap, with Gemini.
  const started = Date.now();
  const swapped = await ask({ action: 'swap_meal', cycle_id: cycle.id, slot: 'lunch' }, user.token);
  const seconds = Math.round((Date.now() - started) / 1000);
  report('swap_meal: 200', swapped.status === 200 && swapped.body?.ok === true,
    swapped.body?.ok ? `${seconds}s` : `${swapped.status} ${swapped.body?.error?.code}`);
  if (swapped.body?.ok) {
    const before = originalMenu.meals.find((m) => m.slot === 'lunch');
    const after = swapped.body.data.menu.meals.find((m) => m.slot === 'lunch');
    const diff = Math.abs(after.totals.kcal - before.totals.kcal) / before.totals.kcal;
    report('same calories', diff <= SWAP_TOLERANCE, `${before.totals.kcal} -> ${after.totals.kcal}`);
    report('different foods', canon(after.items) !== canon(before.items));
    report('only foods allowed by the preferences', after.items.every((i) => allowed.has(i.food_id)));
    report('original kept', canon(after.original?.items) === canon(before.items));
    report('other meals unchanged', originalMenu.meals.filter((m) => m.slot !== 'lunch')
      .every((m) => canon(swapped.body.data.menu.meals.find((x) => x.slot === m.slot).items) === canon(m.items)));
    const saved = await one(admin.from('weekly_cycles').select('menu').eq('id', cycle.id).single());
    report('saved in the table', canon(saved.menu) === canon(swapped.body.data.menu));
    console.log(`      new lunch: ${after.items.map((i) => `${foods.find((f) => f.id === i.food_id)?.name} ${i.grams}g`).join(', ')}`);

    const restored = await ask({ action: 'swap_meal', cycle_id: cycle.id, slot: 'lunch', restore: true }, user.token);
    const back = restored.body?.data?.menu.meals.find((m) => m.slot === 'lunch');
    report('restore: original lunch is back', restored.status === 200 && canon(back.items) === canon(before.items) && !back.original);
    report('restore: day totals as before', canon(restored.body?.data?.menu.totals) === canon(originalMenu.totals));
  }
  const logsAfter = await one(admin.from('daily_logs').select('*').eq('user_id', user.id).order('log_date'));
  report('saved days did not change', canon(logsAfter) === canon(logsBefore), `${logsAfter.length} days`);
} finally {
  // Back exactly as it was, whatever happened above.
  await one(admin.from('weekly_cycles').update({ menu: originalMenu }).eq('id', cycle.id));
}

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
