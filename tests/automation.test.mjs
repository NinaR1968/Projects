// The automation path (spec/plans/milestone-8.md, 6) with a fake store. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoCloseCycle, automationAllowed, dailyReminders, feedbackReminders, mailRoute, mayAutoClose, workoutReminders,
} from '../lib/automation.js';

const ENV = { AUTOMATION_EMAILS: 'Real@Gmail.com, other@gmail.com', AUTOMATION_OWNER_EMAIL: 'owner@gmail.com' };
const TODAY = '2026-12-06';

const USERS = new Map([
  ['real', 'real@gmail.com'],
  ['d2', 'demo2@example.com'],
  ['d3', 'demo3@example.com'],
  ['stranger', 'someone@gmail.com'],
  ['noplan', 'other@gmail.com'],
]);

function fakeStore({ loggedYesterday = [], workedToday = [] } = {}) {
  return {
    authEmails: async () => USERS,
    allProfiles: async () => [
      { id: 'real', name: 'רינה', preferred_hours: ['18:00'] },
      { id: 'd2', name: 'דמו 2', preferred_hours: [] },
      { id: 'd3', name: 'דמו 3', preferred_hours: ['18:00'] },
      { id: 'stranger', name: 'זר', preferred_hours: ['18:00'] },
      { id: 'noplan', name: 'בלי תכנית', preferred_hours: ['18:00'] },
    ],
    usersWithCycle: async () => new Set(['real', 'd2', 'd3', 'stranger']),
    usersWithLog: async (date, { workout = false } = {}) => {
      if (workout) return date === TODAY ? new Set(workedToday) : new Set();
      return date === '2026-12-05' ? new Set(loggedYesterday) : new Set();
    },
    openEndedCycles: async () => [
      { id: 'c-real', user_id: 'real' }, { id: 'c-d2', user_id: 'd2' }, { id: 'c-d3', user_id: 'd3' }, { id: 'c-s', user_id: 'stranger' },
    ],
  };
}

const deps = (store, close) => ({
  store, today: () => TODAY, env: ENV, close,
});

test('the secret: missing, wrong, other length and right', () => {
  assert.equal(automationAllowed('abc', undefined), false);
  assert.equal(automationAllowed('abc', ''), false);
  assert.equal(automationAllowed(undefined, 'abc'), false);
  assert.equal(automationAllowed('abd', 'abc'), false);
  assert.equal(automationAllowed('abcd', 'abc'), false);
  assert.equal(automationAllowed('abc', 'abc'), true);
});

test('mail route: real users on the list to themselves, demo users to the owner with a tag, others none', () => {
  assert.deepEqual(mailRoute('REAL@gmail.com', ENV), { to: 'real@gmail.com', tag: '' });
  assert.deepEqual(mailRoute('demo2@example.com', ENV), { to: 'owner@gmail.com', tag: 'demo2' });
  assert.equal(mailRoute('someone@gmail.com', ENV), null);
  assert.equal(mailRoute('demo2@example.com', { AUTOMATION_EMAILS: '' }), null);
  assert.equal(mayAutoClose('demo3@example.com', ENV), true);
  assert.equal(mayAutoClose('demo2@example.com', ENV), false);
  assert.equal(mayAutoClose('real@gmail.com', ENV), true);
  assert.equal(mayAutoClose('someone@gmail.com', ENV), false);
});

test('daily reminders: only who has a plan, a route and no row for yesterday', async () => {
  const all = await dailyReminders({}, deps(fakeStore()));
  assert.deepEqual(all.map((r) => r.tag || r.to).sort(), ['demo2', 'demo3', 'real@gmail.com']);
  const some = await dailyReminders({}, deps(fakeStore({ loggedYesterday: ['real', 'd3'] })));
  assert.deepEqual(some, [{ to: 'owner@gmail.com', tag: 'demo2', name: 'דמו 2' }]);
});

test('workout reminders: the hour matches and no workout reported today; a bad hour is bad_request', async () => {
  const at18 = await workoutReminders({ hour: '18:00' }, deps(fakeStore()));
  assert.deepEqual(at18.map((r) => r.tag || r.to).sort(), ['demo3', 'real@gmail.com']);
  assert.deepEqual(await workoutReminders({ hour: '07:00' }, deps(fakeStore())), []);
  const done = await workoutReminders({ hour: '18:00' }, deps(fakeStore({ workedToday: ['real'] })));
  assert.deepEqual(done.map((r) => r.tag), ['demo3']);
  for (const hour of ['18:30', '24:00', 18, undefined]) {
    await assert.rejects(workoutReminders({ hour }, deps(fakeStore())), { code: 'bad_request' });
  }
});

test('feedback reminders: cycle ends today, no feedback, and a mail route (ADR-18)', async () => {
  const store = { ...fakeStore(), cyclesEndingWithoutFeedback: async (date) => (date === TODAY ? new Set(['real', 'd2', 'stranger']) : new Set()) };
  const out = await feedbackReminders({}, deps(store));
  assert.deepEqual(out.map((r) => r.tag || r.to).sort(), ['demo2', 'real@gmail.com']);
});

test('weekly close: lists real users on the list and demo3 only; closes only those', async () => {
  const closed = [];
  const close = async (userId, body) => {
    closed.push([userId, body.cycle_id]);
    return { closed: { id: body.cycle_id }, next: { cycle_start: '2026-12-06', cycle_end: '2026-12-12' } };
  };
  const list = await autoCloseCycle({}, deps(fakeStore(), close));
  assert.deepEqual(list, [
    { user_id: 'real', to: 'real@gmail.com', tag: '' },
    { user_id: 'd3', to: 'owner@gmail.com', tag: 'demo3' },
  ]);
  const out = await autoCloseCycle({ user_id: 'd3' }, deps(fakeStore(), close));
  assert.deepEqual(out, { closed_id: 'c-d3', next_start: '2026-12-06', next_end: '2026-12-12' });
  for (const id of ['d2', 'stranger', 'nobody', null]) {
    await assert.rejects(autoCloseCycle({ user_id: id }, deps(fakeStore(), close)), { code: 'not_found' });
  }
  assert.deepEqual(closed, [['d3', 'c-d3']]);
});
