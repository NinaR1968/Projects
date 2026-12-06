// get_report and save_feedback (ARCHITECTURE 2.4d, 3.6.6, 3.6.7).
import { todayIL } from '../shared/dates.js';
import { bmiTrend, buildProgress, buildReport } from '../shared/report.js';
import { cleanFeedback, isCycleId } from './fields.js';
import { ApiError } from './http.js';
import * as store from './store.js';

// The time in Israel with its offset, e.g. 2026-11-03T09:12:00+02:00.
export function nowIL(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  const offset = parts.timeZoneName.replace('GMT', '') || '+00:00';
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
}

const DEFAULTS = { store, today: todayIL, now: nowIL };

// The user's own cycle, or not_found. An id that is not a uuid is treated as not found.
export async function ownCycle(s, userId, cycleId) {
  const cycle = isCycleId(cycleId) ? await s.getCycle(userId, cycleId) : null;
  if (!cycle) throw new ApiError(404, 'not_found');
  return cycle;
}

// The saved report, or one computed now for a cycle that is not closed yet.
// deps lets the tests replace the store and the date.
export async function getReport(userId, body, deps = {}) {
  const { store: s } = { ...DEFAULTS, ...deps };
  const cycle = await ownCycle(s, userId, body.cycle_id);
  const [profile, report] = await Promise.all([
    s.getProfile(userId),
    cycle.report ?? s.logsBetween(userId, cycle.cycle_start, cycle.cycle_end).then((logs) => buildReport(logs, cycle)),
  ]);
  return { cycle, report, bmi: await cycleBmi(s, userId, cycle, report, profile) };
}

// BMI is shown, not saved (M8): computed now, also for a closed cycle.
async function cycleBmi(s, userId, cycle, report, profile) {
  if (!profile) return null;
  const first = report.weight?.first_kg ?? null;
  const last = report.weight?.last_kg ?? null;
  const current = last ?? (await s.weightOnOrBefore(userId, cycle.cycle_end)) ?? Number(profile.weight_kg);
  return bmiTrend(last === null ? null : first, current, Number(profile.height_cm));
}

const PERIODS = ['month', 'all'];

// get_progress: the "חודשי" and "כללי" tabs (M8). Only the user's own rows, by the token's user id.
export async function getProgress(userId, body, deps = {}) {
  const { store: s, today } = { ...DEFAULTS, ...deps };
  if (!PERIODS.includes(body.period)) throw new ApiError(400, 'bad_request');
  const [profile, cycles] = await Promise.all([s.getProfile(userId), s.listCycles(userId)]);
  if (!profile) throw new ApiError(422, 'profile_missing');
  if (!cycles.length) return null;
  const used = body.period === 'month' ? cycles.slice(0, 4) : cycles;
  const from = [used[used.length - 1].cycle_start, profile.baseline?.date].filter(Boolean).sort()[0];
  const logs = await s.logsBetween(userId, from, today());
  return buildProgress(logs, cycles, profile, today(), body.period);
}

// Feedback can be saved at any time until the cycle is closed, also during the cycle (product owner decision,
// 6.12.2026, ADR-18). It only shapes the next plan, at close_cycle. Saving again replaces it.
export async function saveFeedback(userId, body, deps = {}) {
  const { store: s, now } = { ...DEFAULTS, ...deps };
  const cycle = await ownCycle(s, userId, body.cycle_id);
  if (cycle.report) throw new ApiError(409, 'cycle_closed');
  const { feedback, fields } = cleanFeedback(body, now());
  if (fields) throw new ApiError(400, 'invalid_fields', fields);
  const row = await s.saveFeedback(userId, cycle.id, feedback);
  if (!row) throw new ApiError(409, 'cycle_closed');
  return row;
}
