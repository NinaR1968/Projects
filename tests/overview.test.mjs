// The admin overview (lib/overview.js, spec/plans/milestone-9.md section 8) on hand-made rows. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { getOverview } from '../lib/admin.js';
import {
  cleanFilters, computeOverview, goalStatus, resolvePeriod,
} from '../lib/overview.js';
import { ageGroupOf } from '../shared/overview.js';

const TODAY = '2026-12-07'; // a Monday
const ALL = {
  period: '4w', sex: 'all', goal: 'all', age_group: 'all',
};

const user = (id, created = '2026-11-01T10:00:00Z') => ({ id, email: `${id}@example.com`, created_at: created });
const profile = (id, goal, extra = {}) => ({
  id, sex: 'female', birth_date: '1980-05-05', goal, fitness_level: 'low', baseline: { weight_kg: 80, date: '2026-11-01' }, ...extra,
});
const cycle = (id, start, end, extra = {}) => ({
  user_id: id, cycle_start: start, cycle_end: end, planned: 3, report_days: null, feedback: null, ...extra,
});
const log = (id, date, extra = {}) => ({
  user_id: id, log_date: date, weight_kg: null, workout_status: null, first_meal: null, ...extra,
});
const full = (id, date, kg = 80) => log(id, date, { weight_kg: kg, workout_status: 'full', first_meal: true });

function data() {
  return {
    users: [user('a'), user('b'), user('c'), user('d', '2026-12-01T10:00:00Z')],
    profiles: [
      profile('a', 'lose_weight'),
      profile('b', 'strengthen', { sex: 'male', birth_date: '2000-01-01' }),
      profile('c', 'maintain_weight'),
    ],
    cycles: [
      // a: one ended week in the period, closed with feedback, 7 of 7 days complete, 3 of 3 workouts.
      cycle('a', '2026-11-22', '2026-11-28', { report_days: 7, feedback: { training: 'x' } }),
      // b: one ended week in the period, not closed, 2 complete days, 2 workouts of 3.
      cycle('b', '2026-11-29', '2026-12-05'),
      // the current week has not ended: left out.
      cycle('b', '2026-12-06', '2026-12-12'),
      cycle('c', '2026-11-01', '2026-11-07', { report_days: 7, feedback: { menu: 'y' } }),
    ],
    logs: [
      full('a', '2026-11-22', 79), full('a', '2026-11-23', 78), full('a', '2026-11-24', 77),
      log('a', '2026-11-25', { weight_kg: 76, workout_status: 'none', first_meal: true }),
      log('a', '2026-11-26', { weight_kg: 75, workout_status: 'none', first_meal: true }),
      log('a', '2026-11-27', { weight_kg: 74, workout_status: 'none', first_meal: true }),
      log('a', '2026-11-28', { weight_kg: 72, workout_status: 'none', first_meal: true }),
      full('b', '2026-11-29'), full('b', '2026-11-30'), log('b', '2026-12-01', { workout_status: 'none' }),
      log('c', '2026-11-03', { weight_kg: 80.8 }),
    ],
  };
}

test('periods: weeks start on a Sunday; a month ends at its last day or today; each has the period before', () => {
  assert.deepEqual(resolvePeriod('week', TODAY),
    { start: '2026-12-06', end: TODAY, previous: { start: '2026-11-29', end: '2026-12-05' } });
  assert.deepEqual(resolvePeriod('2026-11-22', TODAY),
    { start: '2026-11-22', end: '2026-11-28', previous: { start: '2026-11-15', end: '2026-11-21' } });
  assert.deepEqual(resolvePeriod('4w', TODAY),
    { start: '2026-11-15', end: TODAY, previous: { start: '2026-10-18', end: '2026-11-14' } });
  assert.deepEqual(resolvePeriod('2026-11', TODAY),
    { start: '2026-11-01', end: '2026-11-30', previous: { start: '2026-10-01', end: '2026-10-31' } });
  assert.deepEqual(resolvePeriod('2026-01', TODAY).previous, { start: '2025-12-01', end: '2025-12-31' });
  assert.deepEqual(resolvePeriod('2026-12', TODAY).end, TODAY);
  for (const bad of ['2027-01', '2026-13', 'all', '', 7, '2026-11-23', '2026-12-13', '2026-02-30']) {
    assert.throws(() => resolvePeriod(bad, TODAY), /bad_request/);
  }
});

test('filters: all by default, the current week; an unknown code is 400', () => {
  assert.deepEqual(cleanFilters({}), { ...ALL, period: 'week' });
  assert.throws(() => cleanFilters({ sex: 'other' }), /bad_request/);
  assert.throws(() => cleanFilters({ age_group: '10-17' }), /bad_request/);
});

test('age groups: 18–25, by 10 up to 55, by 5 up to 70', () => {
  assert.deepEqual([18, 25, 26, 35, 45, 55, 56, 60, 61, 66, 70].map(ageGroupOf),
    ['18-25', '18-25', '26-35', '26-35', '36-45', '46-55', '56-60', '56-60', '61-65', '66-70', '66-70']);
  assert.equal(ageGroupOf(71), null);
});

test('users, workouts, cycle completion and continuity over the ended cycles of the period', () => {
  const o = computeOverview(data(), ALL, TODAY);
  assert.deepEqual(o.users, {
    registered: 4, with_profile: 3, with_plan: 3, active: 2, new: 1, churned: 0,
  });
  assert.deepEqual(o.workouts, {
    cycles: 2, avg_done: 2.5, avg_planned: 3, percent: 83,
  });
  assert.deepEqual(o.completion, { completed: 1, cycles: 2, percent: 50 });
  assert.deepEqual(o.continuity, { complete_days: 9, days: 14, percent: 64 });
  assert.deepEqual(o.weeks.map((w) => [w.week, w.active, w.completion.percent]),
    [['2026-11-15', 0, null], ['2026-11-22', 1, 100], ['2026-11-29', 1, 0], ['2026-12-06', 0, null]]);
});

test('reached the goal: lose 10% in half a year, maintain within 1 kg, strengthen 80% of planned', () => {
  const o = computeOverview(data(), ALL, TODAY);
  assert.equal(o.goals.by_goal.lose_weight.reached, 1); // 80 → 72
  assert.equal(o.goals.by_goal.maintain_weight.reached, 1); // 80.8 is within 1 kg of 80
  assert.equal(o.goals.by_goal.strengthen.not_reached, 1); // 2 of 3
  assert.deepEqual([o.goals.reached, o.goals.judged, o.goals.percent], [2, 3, 67]);

  const p = profile('x', 'lose_weight');
  const at = (kg, date) => [log('x', date, { weight_kg: kg })];
  assert.equal(goalStatus(p, at(72.1, '2026-12-01'), [], TODAY), 'on_way'); // not 10% yet, inside half a year
  assert.equal(goalStatus(p, at(72.1, '2026-12-01'), [], '2027-06-01'), 'not_reached'); // half a year passed
  assert.equal(goalStatus(p, at(72, '2027-05-30'), [], '2027-06-01'), 'not_reached'); // 10% only after half a year
  assert.equal(goalStatus(profile('y', 'maintain_weight'), [], [], TODAY), 'no_data');
});

test('the goal share of the period before, for the comparison', () => {
  // 18.10–14.11: a is on the way (no weight yet), c reached, b has no ended cycle (no data): 1 of 2.
  const o = computeOverview(data(), ALL, TODAY);
  assert.deepEqual(o.previous, { start: '2026-10-18', end: '2026-11-14', goals_percent: 50 });
  // Before anyone signed up: nothing to compare.
  assert.equal(computeOverview(data(), { ...ALL, period: '2026-11-01' }, TODAY).previous.goals_percent, null);
});

test('past weeks for the filter: from the first sign-up week to last week, newest first', () => {
  const o = computeOverview(data(), { ...ALL, period: 'week' }, TODAY);
  assert.deepEqual(o.past_weeks, ['2026-11-29', '2026-11-22', '2026-11-15', '2026-11-08', '2026-11-01']);
  assert.deepEqual(o.period, { start: '2026-12-06', end: TODAY });
});

test('filters by sex, goal and age group leave out users without a profile', () => {
  const o = computeOverview(data(), { ...ALL, sex: 'male' }, TODAY);
  assert.equal(o.users.registered, 1);
  assert.deepEqual(o.composition.sex, [{ code: 'female', count: 0 }, { code: 'male', count: 1 }]);
  assert.equal(computeOverview(data(), { ...ALL, goal: 'lose_weight' }, TODAY).users.registered, 1);
  assert.equal(computeOverview(data(), { ...ALL, age_group: '46-55' }, TODAY).users.registered, 2); // born 1980: 46
});

test('a month: who had signed up by its end, and its weeks', () => {
  const o = computeOverview(data(), { ...ALL, period: '2026-11' }, TODAY);
  assert.equal(o.users.registered, 3); // d signed up in December
  assert.equal(o.weeks[0].week, '2026-11-01');
  assert.deepEqual(o.months, ['2026-12', '2026-11']);
});

test('attention: no update for 3 days, an ended cycle not closed, no profile; without the filters', () => {
  const o = computeOverview(data(), { ...ALL, sex: 'male' }, TODAY);
  const seen = o.attention.map((a) => `${a.user_id}:${a.reason}:${a.days ?? ''}`);
  assert.deepEqual(seen.sort(), ['a:no_update:9', 'b:cycle_not_closed:', 'b:no_update:6', 'c:no_update:34', 'd:no_profile:'].sort());
});

test('admin_overview checks the role and the filters before reading', async () => {
  let read = 0;
  const store = {
    getRole: async (id) => (id === 'admin' ? 'admin' : 'user'),
    overviewData: async () => { read += 1; return data(); },
  };
  const deps = { store, today: () => TODAY };
  await assert.rejects(getOverview('admin', { period: '2030-01' }, deps), /bad_request/);
  assert.equal(read, 0);
  const o = await getOverview('admin', {}, deps);
  assert.equal(o.users.registered, 4);
});

test('a deleted trainee: churned in the period of the deletion, still counted in the periods before', () => {
  const d = data();
  // e signed up in November, reported on 23.11 and deleted the account on 2.12. Only the birth year is left.
  d.users.push({ id: 'e', email: null, created_at: '2026-11-01T10:00:00Z', deleted_at: '2026-12-02T09:00:00Z' });
  d.profiles.push(profile('e', 'strengthen', {
    birth_date: null, birth_year: 2000, status: 'deleted', deleted_at: '2026-12-02T09:00:00Z',
  }));
  d.logs.push(full('e', '2026-11-23'));

  const week = computeOverview(d, { ...ALL, period: '2026-11-29' }, TODAY); // 29.11–5.12
  assert.equal(week.users.churned, 1);
  assert.equal(week.users.registered, 4); // a, b, c, d; e left during the week
  assert.ok(!week.attention.some((x) => x.user_id === 'e'));

  const before = computeOverview(d, { ...ALL, period: '2026-11-22' }, TODAY); // 22.11–28.11
  assert.deepEqual([before.users.registered, before.users.churned, before.users.active], [4, 0, 2]); // d not yet
  // The age group comes from the birth year: 2026 − 2000 = 26, like b (born 1.1.2000).
  assert.equal(computeOverview(d, { ...ALL, period: '2026-11-22', age_group: '26-35' }, TODAY).users.registered, 2);

  const after = computeOverview(d, { ...ALL, period: 'week' }, TODAY); // 6.12 on: gone, not churned again
  assert.deepEqual([after.users.registered, after.users.churned], [4, 0]);
});
