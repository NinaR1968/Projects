// get_report and save_feedback with a fake store (spec/plans/milestone-6.md, 5.1). No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getProgress, getReport, nowIL, saveFeedback,
} from '../lib/report.js';

const ID = '11111111-2222-4333-8444-555555555555';
const NOW = '2026-11-03T09:00:00+02:00';

const cycle = (over = {}) => ({
  id: ID, cycle_start: '2026-10-25', cycle_end: '2026-10-31', training_plan: { workouts_per_week: 3 },
  report: null, feedback: null, ...over,
});

function fakeStore(row = cycle()) {
  const saved = [];
  return {
    saved,
    getCycle: async (_u, id) => (id === row.id ? row : null),
    logsBetween: async () => [{
      log_date: '2026-10-26', weight_kg: 80, meals: [{}], workout: { status: 'full', categories: ['legs'] }, calories_in: 2000, tdee: 2100,
    }],
    saveFeedback: async (_u, _id, feedback) => { saved.push(feedback); return { ...row, feedback }; },
    getProfile: async () => PROFILE,
    weightOnOrBefore: async () => null,
    listCycles: async () => [row],
  };
}

const PROFILE = {
  height_cm: '170', weight_kg: '82', waist_cm: '90', arm_cm: '0', leg_cm: '55',
  baseline: {
    weight_kg: 82, waist_cm: 94, arm_cm: 0, leg_cm: 0, date: '2026-10-20',
  },
};

const deps = (store, today = '2026-11-03') => ({ store, today: () => today, now: () => NOW });

test('get_report: the saved report of a closed cycle', async () => {
  const report = { days_total: 7, summary_text: 'x' };
  const out = await getReport('u1', { cycle_id: ID }, deps(fakeStore(cycle({ report }))));
  assert.equal(out.report, report);
});

test('get_report: computed for an open cycle, not_found for another user\'s or a bad id', async () => {
  const out = await getReport('u1', { cycle_id: ID }, deps(fakeStore()));
  assert.equal(out.report.days_logged, 1);
  assert.deepEqual(out.report.workouts, { done: 1, planned: 3 });
  assert.equal(out.report.summary_text, undefined);
  for (const id of ['99999999-2222-4333-8444-555555555555', 'abc', null]) {
    await assert.rejects(getReport('u1', { cycle_id: id }, deps(fakeStore())), { code: 'not_found', status: 404 });
  }
});

test('get_report: BMI from the cycle weights, with its class (M8)', async () => {
  const out = await getReport('u1', { cycle_id: ID }, deps(fakeStore()));
  // 80 / 1.7² = 27.68 → 27.7, "עודף משקל". One weigh-in: start = current, change 0.
  assert.deepEqual(out.bmi, {
    current: 27.7, class: 'עודף משקל', start: 27.7, change: 0,
  });
});

test('get_progress: month and all; a bad period is bad_request (M8)', async () => {
  const month = await getProgress('u1', { period: 'month' }, deps(fakeStore()));
  assert.equal(month.start, '2026-10-25');
  assert.equal(month.end, '2026-10-31');
  assert.deepEqual(month.workouts, { done: 1, planned: 3 });
  assert.equal(month.weight.change_kg, 0);
  assert.equal(month.measurements, undefined);

  const all = await getProgress('u1', { period: 'all' }, deps(fakeStore()));
  assert.equal(all.start, '2026-10-20');
  // From the baseline 82 to 80: −2; the series starts with the baseline.
  assert.equal(all.weight.change_kg, -2);
  assert.deepEqual(all.weight.series[0], { date: '2026-10-20', kg: 82 });
  assert.deepEqual(all.bmi, {
    current: 27.7, class: 'עודף משקל', start: 28.4, change: -0.7,
  });
  // 0 is "not entered" (ADR-12): no change without both values.
  assert.deepEqual(all.measurements, [
    {
      key: 'waist_cm', current: 90, start: 94, change: -4,
    },
    {
      key: 'arm_cm', current: null, start: null, change: null,
    },
    {
      key: 'leg_cm', current: 55, start: null, change: null,
    },
  ]);
  await assert.rejects(getProgress('u1', { period: 'year' }, deps(fakeStore())), { code: 'bad_request', status: 400 });
  await assert.rejects(getProgress('u1', {}, deps(fakeStore())), { code: 'bad_request' });
});

test('save_feedback: 500 characters pass and are trimmed, 501 are too_long', async () => {
  const store = fakeStore();
  const text = 'א'.repeat(500);
  const row = await saveFeedback('u1', { cycle_id: ID, training: `  ${text}  `, menu: 'טוב' }, deps(store));
  assert.deepEqual(row.feedback, { training: text, menu: 'טוב', submitted_at: NOW });
  await assert.rejects(saveFeedback('u1', { cycle_id: ID, training: `${text}א` }, deps(store)),
    { code: 'invalid_fields', fields: { training: 'too_long' } });
  await assert.rejects(saveFeedback('u1', { cycle_id: ID, menu: 5 }, deps(store)), { code: 'invalid_fields', fields: { menu: 'invalid' } });
  assert.equal(store.saved.length, 1);
});

test('save_feedback: two empty fields save no feedback', async () => {
  const store = fakeStore();
  await saveFeedback('u1', { cycle_id: ID, training: ' ', menu: '' }, deps(store));
  assert.deepEqual(store.saved, [null]);
});

test('save_feedback: closed, during the cycle, not found, and closed in the meantime', async () => {
  await assert.rejects(saveFeedback('u1', { cycle_id: ID, training: 'x' }, deps(fakeStore(cycle({ report: {} })))), { code: 'cycle_closed' });
  // ADR-18: during the cycle (even its first day) feedback is saved.
  const during = await saveFeedback('u1', { cycle_id: ID, training: 'x' }, deps(fakeStore(), '2026-10-25'));
  assert.equal(during.feedback.training, 'x');
  await assert.rejects(saveFeedback('u1', { cycle_id: 'x', training: 'x' }, deps(fakeStore())), { code: 'not_found' });
  const racing = { ...fakeStore(), saveFeedback: async () => null };
  await assert.rejects(saveFeedback('u1', { cycle_id: ID, training: 'x' }, deps(racing)), { code: 'cycle_closed', status: 409 });
});

test('nowIL gives the Israel time with its offset', () => {
  assert.equal(nowIL(new Date('2026-11-03T07:12:05Z')), '2026-11-03T09:12:05+02:00');
  assert.equal(nowIL(new Date('2026-07-01T07:00:00Z')), '2026-07-01T10:00:00+03:00');
});
