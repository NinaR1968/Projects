// Admin actions (M9, ARCHITECTURE 4.5): read the data of any user. Every action first reads the caller's role from
// the table and answers 403 forbidden unless it is 'admin'. Nothing here writes: no insert, update, upsert,
// delete or rpc.
import lists from '../data/lists.json' with { type: 'json' };
import { ageOn, bmi, bmiClass } from '../shared/calc.js';
import { todayIL } from '../shared/dates.js';
import { buildReport } from '../shared/report.js';
import { isCycleId } from './fields.js';
import { ApiError } from './http.js';
import { cleanFilters, computeOverview, resolvePeriod } from './overview.js';
import { targetsFor } from './plan.js';
import { getProgress } from './report.js';
import * as store from './store.js';

const DEFAULTS = { store, today: todayIL };

const round1 = (n) => Math.round(n * 10) / 10;

// The same uuid check as for cycle ids.
const targetId = (body) => {
  if (!isCycleId(body.user_id)) throw new ApiError(400, 'bad_request');
  return body.user_id;
};

export async function requireAdmin(s, userId) {
  if ((await s.getRole(userId)) !== 'admin') throw new ApiError(403, 'forbidden');
}

// Every user in Supabase Auth, also those who have not filled in the wizard yet, with the name from the profile.
// Sorted by name, and those without a profile by email after them.
export async function listUsers(_userId, _body, deps = {}) {
  const { store: s } = { ...DEFAULTS, ...deps };
  const [emails, profiles, planned] = await Promise.all([s.authEmails(), s.allProfiles(), s.usersWithCycle()]);
  const nameOf = new Map(profiles.map((p) => [p.id, p.name]));
  return [...emails]
    .map(([id, email]) => ({
      user_id: id, email: email ?? '', name: nameOf.get(id) ?? null, has_profile: nameOf.has(id), has_cycle: planned.has(id),
    }))
    .sort((a, b) => (a.name === null) - (b.name === null) || (a.name ?? a.email).localeCompare(b.name ?? b.email, 'he')
      || a.email.localeCompare(b.email));
}

// Targets now: by the last weight the user entered, or the profile weight (ARCHITECTURE 6). Computed, not saved.
export function currentTargets(profile, lastKg, today) {
  const kg = lastKg ?? Number(profile.weight_kg);
  const t = targetsFor(profile, kg, today, lists);
  const b = bmi(kg, Number(profile.height_cm));
  return {
    current_kg: kg,
    tdee: Math.round(t.tdee),
    calorie_target: Math.round(t.calorie_target),
    protein_target: Math.round(t.protein_target),
    bmi: round1(b),
    bmi_class: bmiClass(b),
  };
}

// One line per cycle, oldest first: the saved report of a closed cycle, or one computed now for an open one.
function cycleSummary(cycle, logs) {
  const report = cycle.report ?? buildReport(logs, cycle);
  return {
    id: cycle.id,
    cycle_start: cycle.cycle_start,
    cycle_end: cycle.cycle_end,
    closed: Boolean(cycle.report),
    days_logged: report.days_logged,
    workouts: report.workouts,
    categories: report.categories,
    summary_text: cycle.report?.summary_text ?? null,
    feedback: cycle.feedback ?? null,
  };
}

// The chosen user's start data, targets, cycles and every daily update. Never the role, the token or Google data.
export async function getUser(_userId, body, deps = {}) {
  const { store: s, today } = { ...DEFAULTS, ...deps };
  const id = targetId(body);
  const [email, profile, cycles, logs] = await Promise.all([
    s.authEmail(id), s.getProfile(id), s.listCycles(id), s.allLogs(id),
  ]);
  // A deleted account (ADR-21) is no longer in Auth: its anonymous profile is not shown one by one.
  if (email === null) throw new ApiError(404, 'not_found');
  const lastWeight = [...logs].reverse().find((l) => l.weight_kg !== null)?.weight_kg ?? null;
  // The name is shown so the admin can tell trainees apart (product owner, 8.12.2026). The birth date is not:
  // the age only (6.12.2026).
  const shown = profile && (({ name, birth_date: birthDate, ...rest }) => ({ ...rest, age: ageOn(birthDate, today()) }))(profile);
  return {
    email,
    name: profile?.name ?? null,
    profile: shown || null,
    targets: profile ? currentTargets(profile, lastWeight, today()) : null,
    cycles: [...cycles].reverse().map((c) => cycleSummary(c, logs)),
    // The meals themselves stay on the server; the page only needs to know whether food was reported.
    logs: logs.map(({ meals, ...l }) => ({ ...l, has_meals: Array.isArray(meals) && meals.length > 0 })),
  };
}

// The "כללי" progress of the chosen user: the same code and numbers the user sees in the app.
export async function getUserProgress(_userId, body, deps = {}) {
  return getProgress(targetId(body), { period: 'all' }, deps);
}

// The overview of all users, by the filters (lib/overview.js). The filters are checked before anything is read.
export async function getOverview(_userId, body, deps = {}) {
  const { store: s, today } = { ...DEFAULTS, ...deps };
  const filters = cleanFilters(body);
  resolvePeriod(filters.period, today());
  return computeOverview(await s.overviewData(), filters, today());
}

const guarded = (run) => async (userId, body, deps = {}) => {
  await requireAdmin({ ...DEFAULTS, ...deps }.store, userId);
  return run(userId, body, deps);
};

export const ADMIN_ACTIONS = {
  admin_overview: guarded(getOverview),
  admin_list_users: guarded(listUsers),
  admin_get_user: guarded(getUser),
  admin_get_progress: guarded(getUserProgress),
};
