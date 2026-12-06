// The automation path of /api/ask (M8, ADR-14): n8n calls it with x-automation-secret instead of a user token.
// Only the four actions below are allowed on it. Emails are read here, on the server, and never stored.
import { timingSafeEqual } from 'node:crypto';
import { addDays, todayIL } from '../shared/dates.js';
import { closeCycle } from './cycle.js';
import { ApiError } from './http.js';
import * as store from './store.js';

// Demo users (demoN@example.com) get their mail at the product owner's address, with their name in the subject.
const DEMO_EMAIL = /^(demo\d+)@example\.com$/;
// The one demo user closed by the weekly run (product owner decision, 5.12.2026): no check script relies on its cycles.
export const DEMO_AUTO_CLOSE = 'demo3@example.com';
const HOUR = /^([01]\d|2[0-3]):00$/;

const emailList = (text) => (text ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

// True only when the secret is set and the header matches it. Compared in constant time.
export function automationAllowed(header, secret = process.env.AUTOMATION_SECRET) {
  if (!secret || typeof header !== 'string') return false;
  const a = Buffer.from(header);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Where a user's mail goes: { to, tag }, or null when the user gets no mail.
export function mailRoute(email, env = process.env) {
  const address = (email ?? '').toLowerCase();
  const demo = DEMO_EMAIL.exec(address);
  if (demo) return env.AUTOMATION_OWNER_EMAIL ? { to: env.AUTOMATION_OWNER_EMAIL, tag: demo[1] } : null;
  return emailList(env.AUTOMATION_EMAILS).includes(address) ? { to: address, tag: '' } : null;
}

// Users the weekly run may close: the real users on the list, and DEMO_AUTO_CLOSE.
export function mayAutoClose(email, env = process.env) {
  const address = (email ?? '').toLowerCase();
  return address === DEMO_AUTO_CLOSE || (!DEMO_EMAIL.test(address) && emailList(env.AUTOMATION_EMAILS).includes(address));
}

const DEFAULTS = {
  store, today: todayIL, env: process.env, close: closeCycle,
};

// Profiles with a plan and a mail route, each with its email: [{ id, name, email, route, preferred_hours }].
async function mailable(s, env) {
  const [users, profiles, planned] = await Promise.all([s.authEmails(), s.allProfiles(), s.usersWithCycle()]);
  return profiles
    .filter((p) => planned.has(p.id))
    .map((p) => ({ ...p, email: users.get(p.id), route: mailRoute(users.get(p.id), env) }))
    .filter((p) => p.route);
}

const answer = (list) => list.map((p) => ({ to: p.route.to, tag: p.route.tag, name: p.name }));

// 08:00: no row at all for yesterday (Israel date).
export async function dailyReminders(_body, deps = {}) {
  const { store: s, today, env } = { ...DEFAULTS, ...deps };
  const [list, logged] = await Promise.all([mailable(s, env), s.usersWithLog(addDays(today(), -1))]);
  return answer(list.filter((p) => !logged.has(p.id)));
}

// Every round hour: the users whose preferred hour it is, who have not reported a workout today.
export async function workoutReminders(body, deps = {}) {
  const { store: s, today, env } = { ...DEFAULTS, ...deps };
  if (typeof body.hour !== 'string' || !HOUR.test(body.hour)) throw new ApiError(400, 'bad_request');
  const [list, worked] = await Promise.all([mailable(s, env), s.usersWithLog(today(), { workout: true })]);
  return answer(list.filter((p) => (p.preferred_hours ?? []).includes(body.hour) && !worked.has(p.id)));
}

// 20:00 on the last day of a cycle (ADR-18): whose cycle ends today and has no feedback yet.
export async function feedbackReminders(_body, deps = {}) {
  const { store: s, today, env } = { ...DEFAULTS, ...deps };
  const [list, ending] = await Promise.all([mailable(s, env), s.cyclesEndingWithoutFeedback(today())]);
  return answer(list.filter((p) => ending.has(p.id)));
}

// Without user_id: who has an ended, open cycle. With user_id: close that user's cycle (the same close_cycle).
export async function autoCloseCycle(body, deps = {}) {
  const { store: s, today, env, close } = { ...DEFAULTS, ...deps };
  const [users, due] = await Promise.all([s.authEmails(), s.openEndedCycles(today())]);
  const allowed = due.filter((c) => mayAutoClose(users.get(c.user_id), env));
  if (body.user_id === undefined) {
    return allowed.map((c) => ({ user_id: c.user_id, ...(mailRoute(users.get(c.user_id), env) ?? { to: null, tag: '' }) }));
  }
  const cycle = allowed.find((c) => c.user_id === body.user_id);
  if (!cycle) throw new ApiError(404, 'not_found');
  const { closed, next } = await close(cycle.user_id, { cycle_id: cycle.id });
  return { closed_id: closed.id, next_start: next.cycle_start, next_end: next.cycle_end };
}

export const AUTOMATION_ACTIONS = {
  auto_daily_reminders: dailyReminders,
  auto_workout_reminders: workoutReminders,
  auto_feedback_reminders: feedbackReminders,
  auto_close_cycle: autoCloseCycle,
};
