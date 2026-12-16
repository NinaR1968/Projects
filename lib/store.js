// All table access. Every query is filtered by the user id from the verified token.
import { db } from './supabase.js';

// Everything but role, which never leaves the server (ARCHITECTURE 7.2).
const PROFILE_COLUMNS = 'id, name, birth_date, sex, height_cm, weight_kg, body_type, waist_cm, arm_cm, leg_cm, '
  + 'diet_preferences, goal, fitness_level, workouts_per_week, baseline, preferred_hours, created_at';

const UNIQUE_VIOLATION = '23505';

function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

export async function getProfile(userId) {
  return unwrap(await db().from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle());
}

// Returns false when the row already exists, so the caller can update instead.
export async function insertProfile(userId, profile, baseline) {
  const { error } = await db().from('profiles').insert({ ...profile, id: userId, baseline });
  if (error?.code === UNIQUE_VIOLATION) return false;
  if (error) throw error;
  return true;
}

// baseline, role and id are never part of an update.
export async function updateProfile(userId, profile) {
  unwrap(await db().from('profiles').update(profile).eq('id', userId));
}

const CYCLE_COLUMNS = 'id, cycle_start, cycle_end, menu, training_plan, report, feedback, created_at';

export async function hasCycle(userId) {
  const { count, error } = await db().from('weekly_cycles')
    .select('id', { count: 'exact', head: true }).eq('user_id', userId);
  if (error) throw error;
  return count > 0;
}

// The last weight the user entered in a daily log, or null.
export async function latestWeight(userId) {
  const rows = unwrap(await db().from('daily_logs').select('weight_kg').eq('user_id', userId)
    .not('weight_kg', 'is', null).order('log_date', { ascending: false }).limit(1));
  return rows.length ? Number(rows[0].weight_kg) : null;
}

// Returns null when a cycle with the same start already exists.
export async function insertCycle(userId, row) {
  const { data, error } = await db().from('weekly_cycles')
    .insert({ ...row, user_id: userId }).select(CYCLE_COLUMNS).single();
  if (error?.code === UNIQUE_VIOLATION) return null;
  if (error) throw error;
  return data;
}

// The user's cycles, newest first. The first one is the active plan (ARCHITECTURE 3.4).
export async function listCycles(userId) {
  return unwrap(await db().from('weekly_cycles').select(CYCLE_COLUMNS).eq('user_id', userId)
    .order('cycle_start', { ascending: false }).limit(52));
}

// The active plan: the newest cycle, or null.
export async function activeCycle(userId) {
  const rows = unwrap(await db().from('weekly_cycles').select(CYCLE_COLUMNS).eq('user_id', userId)
    .order('cycle_start', { ascending: false }).limit(1));
  return rows[0] ?? null;
}

const DAILY_COLUMNS = 'id, log_date, weight_kg, workout, meals, calories_in, tdee, created_at';

// numeric columns come back as strings; the answer uses numbers.
const dailyRow = (row) => row && {
  ...row,
  weight_kg: row.weight_kg === null ? null : Number(row.weight_kg),
  calories_in: row.calories_in === null ? null : Number(row.calories_in),
  tdee: row.tdee === null ? null : Number(row.tdee),
};

export async function getDailyLog(userId, date) {
  return dailyRow(unwrap(await db().from('daily_logs').select(DAILY_COLUMNS)
    .eq('user_id', userId).eq('log_date', date).maybeSingle()));
}

// The last weight entered on or before date, or null (ARCHITECTURE 6).
export async function weightOnOrBefore(userId, date) {
  const rows = unwrap(await db().from('daily_logs').select('weight_kg').eq('user_id', userId)
    .lte('log_date', date).not('weight_kg', 'is', null).order('log_date', { ascending: false }).limit(1));
  return rows.length ? Number(rows[0].weight_kg) : null;
}

// One row per user and day: saving the same day again replaces it.
export async function upsertDailyLog(userId, row) {
  return dailyRow(unwrap(await db().from('daily_logs')
    .upsert({ ...row, user_id: userId }, { onConflict: 'user_id,log_date' }).select(DAILY_COLUMNS).single()));
}

export async function getCycle(userId, cycleId) {
  return unwrap(await db().from('weekly_cycles').select(CYCLE_COLUMNS)
    .eq('user_id', userId).eq('id', cycleId).maybeSingle());
}

// The days of a cycle, oldest first. Days in the gap between cycles are never read (ARCHITECTURE 3.5).
export async function logsBetween(userId, start, end) {
  const rows = unwrap(await db().from('daily_logs').select(DAILY_COLUMNS).eq('user_id', userId)
    .gte('log_date', start).lte('log_date', end).order('log_date', { ascending: true }));
  return rows.map(dailyRow);
}

// swap_meal (M10): only while the cycle has no report. Returns null when it was closed in the meantime.
export async function updateCycleMenu(userId, cycleId, menu) {
  const rows = unwrap(await db().from('weekly_cycles').update({ menu })
    .eq('user_id', userId).eq('id', cycleId).is('report', null).select(CYCLE_COLUMNS));
  return rows[0] ?? null;
}

// Only while the cycle has no report. Returns null when it was closed in the meantime.
export async function saveFeedback(userId, cycleId, feedback) {
  const rows = unwrap(await db().from('weekly_cycles').update({ feedback })
    .eq('user_id', userId).eq('id', cycleId).is('report', null).select(CYCLE_COLUMNS));
  return rows[0] ?? null;
}

// The user's role, read from the table and never from the browser (ARCHITECTURE 4.5). null when there is no profile.
export async function getRole(userId) {
  const row = unwrap(await db().from('profiles').select('role').eq('id', userId).maybeSingle());
  return row?.role ?? null;
}

// ---- Admin only (lib/admin.js, M9). Reached only after getRole says 'admin'. Read only.

// The email of one user from Supabase Auth, or null when the user does not exist.
export async function authEmail(userId) {
  const { data, error } = await db().auth.admin.getUserById(userId);
  if (error) return null;
  return data?.user?.email ?? null;
}

const ADMIN_LOG_COLUMNS = 'log_date, weight_kg, workout, meals, calories_in, tdee';
export const ADMIN_MAX_LOGS = 400;

// The newest days of a user, returned oldest first.
export async function allLogs(userId) {
  const rows = unwrap(await db().from('daily_logs').select(ADMIN_LOG_COLUMNS).eq('user_id', userId)
    .order('log_date', { ascending: false }).limit(ADMIN_MAX_LOGS));
  return rows.map(dailyRow).reverse();
}

// ---- Automation (lib/automation.js, M8) and admin (lib/admin.js, M9). These read across users; they are reached
// only with the automation secret, or with the token of a user whose role is 'admin'.

// Every user in Supabase Auth: id, email and sign-up time.
export async function authUsers() {
  const out = [];
  for (let page = 1; ; page++) {
    const { data, error } = await db().auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    out.push(...data.users.map((u) => ({ id: u.id, email: u.email, created_at: u.created_at })));
    if (data.users.length < 1000) return out;
  }
}

// user id → email, from Supabase Auth.
export async function authEmails() {
  return new Map((await authUsers()).map((u) => [u.id, u.email]));
}

// Supabase returns at most 1000 rows per request, so a long table is read page by page (by a stable order).
async function allRows(query) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = unwrap(await query().range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// The admin overview (lib/overview.js): only the light columns it counts with. The meals and the plan stay in the
// table: only whether a meal was reported, and how many workouts were planned.
export async function overviewData() {
  const [authList, profiles, cycles, logs] = await Promise.all([
    authUsers(),
    allRows(() => db().from('profiles')
      .select('id, name, sex, birth_date, birth_year, goal, fitness_level, baseline, status, deleted_at, signed_up_at').order('id')),
    allRows(() => db().from('weekly_cycles')
      .select('user_id, cycle_start, cycle_end, planned:training_plan->workouts_per_week, report_days:report->days_total, feedback')
      .order('user_id').order('cycle_start')),
    allRows(() => db().from('daily_logs')
      .select('user_id, log_date, weight_kg, workout_status:workout->>status, first_meal:meals->0')
      .order('user_id').order('log_date')),
  ]);
  // A deleted account is no longer in Auth; its anonymous profile stands for it, with no email
  // (supabase/deleted-accounts.sql, ADR-21).
  const deleted = profiles.filter((p) => p.status === 'deleted')
    .map((p) => ({ id: p.id, email: null, created_at: p.signed_up_at ?? p.deleted_at, deleted_at: p.deleted_at }));
  return {
    users: [...authList.map((u) => ({ ...u, deleted_at: null })), ...deleted],
    profiles,
    cycles,
    logs: logs.map(({ first_meal: meal, ...l }) => ({
      ...l, weight_kg: l.weight_kg === null ? null : Number(l.weight_kg), first_meal: meal == null ? null : true,
    })),
  };
}

export async function allProfiles() {
  return unwrap(await db().from('profiles').select('id, name, preferred_hours').eq('status', 'active'));
}

export async function usersWithCycle() {
  return new Set(unwrap(await db().from('weekly_cycles').select('user_id')).map((r) => r.user_id));
}

// Users with a row on date; with { workout: true }, only rows that report a workout.
export async function usersWithLog(date, { workout = false } = {}) {
  let query = db().from('daily_logs').select('user_id').eq('log_date', date);
  if (workout) query = query.not('workout', 'is', null);
  return new Set(unwrap(await query).map((r) => r.user_id));
}

// Users whose open cycle ends on date and has no feedback yet.
export async function cyclesEndingWithoutFeedback(date) {
  return new Set(unwrap(await db().from('weekly_cycles').select('user_id')
    .eq('cycle_end', date).is('report', null).is('feedback', null)).map((r) => r.user_id));
}

// Cycles that ended before today and have no report yet.
export async function openEndedCycles(today) {
  return unwrap(await db().from('weekly_cycles').select('id, user_id, cycle_end')
    .is('report', null).lt('cycle_end', today));
}

// The report and the next cycle in one transaction (ARCHITECTURE 4.4). Returns the new cycle id,
// or null when the cycle already has a report or the next cycle already exists.
export async function commitCloseCycle(userId, cycleId, report, next, menu, trainingPlan) {
  const { data, error } = await db().rpc('commit_close_cycle', {
    p_user_id: userId,
    p_cycle_id: cycleId,
    p_report: report,
    p_next_start: next.cycle_start,
    p_next_end: next.cycle_end,
    p_menu: menu,
    p_training_plan: trainingPlan,
  });
  if (error?.message === 'cycle_closed' || error?.code === UNIQUE_VIOLATION) return null;
  if (error) throw error;
  return data;
}
