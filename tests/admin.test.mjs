// Admin actions with a fake store (spec/plans/milestone-9.md, 5). No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ADMIN_ACTIONS, currentTargets } from '../lib/admin.js';
import { ApiError } from '../lib/http.js';

const ADMIN = 'aaaaaaaa-0000-4000-8000-000000000001';
const USER = 'bbbbbbbb-0000-4000-8000-000000000002';
const NO_PROFILE = 'cccccccc-0000-4000-8000-000000000003';

const PROFILE = {
  id: USER,
  name: 'בדיקה',
  birth_date: '1990-01-01',
  sex: 'female',
  height_cm: '165',
  weight_kg: '70',
  body_type: 'mesomorph',
  waist_cm: '80',
  arm_cm: '0',
  leg_cm: '0',
  diet_preferences: ['none'],
  goal: 'lose_weight',
  fitness_level: 'low',
  workouts_per_week: 3,
  preferred_hours: [],
  baseline: {
    weight_kg: 72, waist_cm: 82, arm_cm: 0, leg_cm: 0, goal: 'lose_weight', date: '2026-10-25',
  },
};

const CYCLE = {
  id: 'dddddddd-0000-4000-8000-000000000004',
  cycle_start: '2026-10-25',
  cycle_end: '2026-10-31',
  menu: {},
  training_plan: { workouts_per_week: 3 },
  report: null,
  feedback: { training: 'טוב', menu: 'טעים' },
};

const LOGS = [
  {
    log_date: '2026-10-26', weight_kg: 71, workout: { status: 'full', categories: ['legs', 'abs'] }, meals: [{}], calories_in: 1800, tdee: 2000,
  },
  {
    log_date: '2026-10-28', weight_kg: 70, workout: { status: 'none', categories: [] }, meals: [], calories_in: 0, tdee: 1990,
  },
];

// Every write method throws, so a test fails if an admin action ever writes.
function fakeStore(roles = { [ADMIN]: 'admin', [USER]: 'user' }) {
  const write = () => { throw new Error('admin wrote'); };
  return {
    getRole: async (id) => roles[id] ?? null,
    authEmails: async () => new Map([[USER, 'b@example.com'], [ADMIN, 'a@example.com'], [NO_PROFILE, 'c@example.com']]),
    allProfiles: async () => [{ id: ADMIN }, { id: USER }],
    usersWithCycle: async () => new Set([USER]),
    authEmail: async (id) => ({ [USER]: 'b@example.com', [NO_PROFILE]: 'c@example.com' }[id] ?? null),
    getProfile: async (id) => (id === USER ? PROFILE : null),
    listCycles: async (id) => (id === USER ? [CYCLE] : []),
    allLogs: async (id) => (id === USER ? LOGS : []),
    logsBetween: async (id) => (id === USER ? LOGS : []),
    insertProfile: write,
    updateProfile: write,
    insertCycle: write,
    upsertDailyLog: write,
    saveFeedback: write,
    commitCloseCycle: write,
  };
}

const deps = (store = fakeStore()) => ({ store, today: () => '2026-11-03' });

test('a user who is not admin gets 403 forbidden from every admin action', async () => {
  for (const [name, run] of Object.entries(ADMIN_ACTIONS)) {
    for (const caller of [USER, NO_PROFILE]) {
      await assert.rejects(run(caller, { user_id: USER }, deps()), (e) => e instanceof ApiError && e.status === 403 && e.code === 'forbidden', name);
    }
  }
});

test('the role in the body does not matter: only the table decides', async () => {
  await assert.rejects(ADMIN_ACTIONS.admin_list_users(USER, { role: 'admin' }, deps()), (e) => e.status === 403);
});

test('admin_list_users: every auth user with email, sorted, also without a profile', async () => {
  const list = await ADMIN_ACTIONS.admin_list_users(ADMIN, {}, deps());
  assert.deepEqual(list.map((u) => u.email), ['a@example.com', 'b@example.com', 'c@example.com']);
  assert.deepEqual(list.find((u) => u.user_id === NO_PROFILE), {
    user_id: NO_PROFILE, email: 'c@example.com', name: null, has_profile: false, has_cycle: false,
  });  assert.equal(list.find((u) => u.user_id === USER).has_cycle, true);
});

test('admin_get_user: start data, targets, cycles and logs, without name, birth date, role or meals', async () => {
  const u = await ADMIN_ACTIONS.admin_get_user(ADMIN, { user_id: USER }, deps());
  assert.equal(u.email, 'b@example.com');
  assert.equal(u.profile.age, 36);
  assert.ok(!('name' in u.profile) && !('birth_date' in u.profile) && !('role' in u.profile));
  assert.deepEqual(u.profile.baseline, PROFILE.baseline);
  assert.equal(u.cycles.length, 1);
  assert.equal(u.cycles[0].closed, false);
  assert.deepEqual(u.cycles[0].workouts, { done: 1, planned: 3 });
  assert.deepEqual(u.cycles[0].feedback, CYCLE.feedback);
  assert.equal(u.logs.length, 2);
  assert.ok(u.logs.every((l) => !('meals' in l)));
  assert.deepEqual(u.logs.map((l) => l.has_meals), [true, false]);
  // The targets use the last weight entered (70).
  assert.equal(u.targets.current_kg, 70);
});

test('targets match a hand calculation', () => {
  // Woman, 36, 165 cm, 70 kg, 3 workouts: BMR = 700 + 1031.25 - 180 - 161 = 1390.25; TDEE = ×1.55 = 2154.9
  const t = currentTargets(PROFILE, 70, '2026-11-03');
  assert.equal(t.tdee, 2155);
  assert.equal(t.calorie_target, 1755); // lose weight: TDEE - 400
  assert.equal(t.protein_target, 112); // 1.6 × 70
  assert.equal(t.bmi, 25.7);
  assert.equal(t.bmi_class, 'עודף משקל');
  // Without a logged weight, the profile weight is used.
  assert.equal(currentTargets(PROFILE, null, '2026-11-03').current_kg, 70);
});

test('admin_get_user: a user without a profile, and an unknown or invalid id', async () => {
  const u = await ADMIN_ACTIONS.admin_get_user(ADMIN, { user_id: NO_PROFILE }, deps());
  assert.equal(u.profile, null);
  assert.equal(u.targets, null);
  await assert.rejects(ADMIN_ACTIONS.admin_get_user(ADMIN, { user_id: 'eeeeeeee-0000-4000-8000-000000000009' }, deps()), (e) => e.status === 404);
  await assert.rejects(ADMIN_ACTIONS.admin_get_user(ADMIN, { user_id: 'nope' }, deps()), (e) => e.status === 400 && e.code === 'bad_request');
  await assert.rejects(ADMIN_ACTIONS.admin_get_progress(ADMIN, {}, deps()), (e) => e.status === 400);
});

test('admin_get_progress: the same "all" progress the user sees', async () => {
  const p = await ADMIN_ACTIONS.admin_get_progress(ADMIN, { user_id: USER }, deps());
  assert.equal(p.period, 'all');
  assert.equal(p.weight.first_kg, 72); // baseline
  assert.equal(p.weight.last_kg, 70);
  assert.deepEqual(p.workouts, { done: 1, planned: 3 });
  await assert.rejects(ADMIN_ACTIONS.admin_get_progress(ADMIN, { user_id: NO_PROFILE }, deps()), (e) => e.code === 'profile_missing');
});

test('lib/admin.js has no write call', () => {
  const code = readFileSync(new URL('../lib/admin.js', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  for (const word of ['.insert(', '.update(', '.upsert(', '.delete(', '.rpc(', 'commitCloseCycle', 'saveFeedback', 'upsertDailyLog']) {
    assert.ok(!code.includes(word), word);
  }
});
