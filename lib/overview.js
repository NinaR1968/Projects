// The admin overview of all users (M9, product owner decisions 7.12.2026, spec/plans/milestone-9.md section 8).
// A pure function over rows read once by store.overviewData(), so the tests need no database. Read only.
import lists from '../data/lists.json' with { type: 'json' };
import { ageOn } from '../shared/calc.js';
import { addDays, datesBetween, todayIL, weekday } from '../shared/dates.js';
import {
  AGE_GROUPS, CURRENT_WEEK, LAST_4_WEEKS, TARGET_PERCENT, ageGroupOf,
} from '../shared/overview.js';
import { ApiError } from './http.js';

// "Reached the goal", per goal (product owner, 7.12.2026).
const LOSE_SHARE = 0.9; // lose 10% of the start weight...
const LOSE_DAYS = 182; // ...within half a year of the start date
const MAINTAIN_KG = 1; // within 1 kg of the start weight
const STRENGTHEN_SHARE = 0.8; // at least 80% of the planned workouts
const ATTENTION_DAYS = 3; // no daily update for this many days or more

const round1 = (n) => Math.round(n * 10) / 10;
const pct = (part, whole) => (whole ? Math.round((100 * part) / whole) : null);
const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0);
const daysSince = (from, to) => datesBetween(from, to).length - 1;

const sundayOf = (date) => addDays(date, -weekday(date));
const monthEnd = (y, m) => addDays(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`, -1);
const upTo = (date, today) => (date < today ? date : today);

// period: 'week' (the current week, Sunday to today), a past week by its Sunday 'YYYY-MM-DD', '4w' (the current
// week and the three before it) or a month 'YYYY-MM', up to the current one. Also the period before it, of the
// same length, for the comparison in the goal tile.
export function resolvePeriod(period, today) {
  const p = typeof period === 'string' ? period : '';
  if (p === CURRENT_WEEK) {
    const start = sundayOf(today);
    return { start, end: today, previous: { start: addDays(start, -7), end: addDays(start, -1) } };
  }
  if (p === LAST_4_WEEKS) {
    const start = addDays(sundayOf(today), -21);
    return { start, end: today, previous: { start: addDays(start, -28), end: addDays(start, -1) } };
  }
  const realDay = (d) => !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().startsWith(d);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(p) && realDay(p) ? p : null;
  if (day) {
    if (day > today || weekday(day) !== 0) throw new ApiError(400, 'bad_request');
    return { start: day, end: upTo(addDays(day, 6), today), previous: { start: addDays(day, -7), end: addDays(day, -1) } };
  }
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(p);
  if (!m || p > today.slice(0, 7)) throw new ApiError(400, 'bad_request');
  const [y, mo] = [Number(m[1]), Number(m[2])];
  const [py, pm] = mo === 1 ? [y - 1, 12] : [y, mo - 1];
  return {
    start: `${p}-01`,
    end: upTo(monthEnd(y, mo), today),
    previous: { start: `${py}-${String(pm).padStart(2, '0')}-01`, end: monthEnd(py, pm) },
  };
}

// Every filter is 'all' or one of the codes in the lists. Anything else: 400.
export function cleanFilters(body = {}) {
  const pick = (value, codes) => {
    const v = value ?? 'all';
    if (v !== 'all' && !codes.includes(v)) throw new ApiError(400, 'bad_request');
    return v;
  };
  return {
    period: body.period ?? CURRENT_WEEK,
    sex: pick(body.sex, lists.sexes.map((x) => x.code)),
    goal: pick(body.goal, lists.goals.map((x) => x.code)),
    age_group: pick(body.age_group, AGE_GROUPS.map((x) => x.code)),
  };
}

const groupBy = (rows) => {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.user_id)) map.set(r.user_id, []);
    map.get(r.user_id).push(r);
  }
  for (const list of map.values()) list.sort((a, b) => (a.log_date ?? a.cycle_start).localeCompare(b.log_date ?? b.cycle_start));
  return map;
};

// One ended cycle with what the metrics need: workouts done and planned, complete days, closed with feedback.
function cycleFigures(cycle, logs) {
  const days = datesBetween(cycle.cycle_start, cycle.cycle_end);
  const inCycle = logs.filter((l) => l.log_date >= cycle.cycle_start && l.log_date <= cycle.cycle_end);
  return {
    user_id: cycle.user_id,
    week: addDays(cycle.cycle_start, -weekday(cycle.cycle_start)),
    // As in the cycle report: planned only for a 7 day cycle (shared/report.js).
    planned: days.length === 7 && cycle.planned != null ? Number(cycle.planned) : null,
    done: inCycle.filter((l) => l.workout_status && l.workout_status !== 'none').length,
    days: days.length,
    complete_days: inCycle.filter((l) => l.weight_kg !== null && l.first_meal != null && l.workout_status).length,
    completed: cycle.report_days != null && Boolean(cycle.feedback),
  };
}

// Workouts per week, cycle completion (KPI 1) and daily continuity (KPI 2) over a set of ended cycles.
function cycleMetrics(cycles) {
  const planned = cycles.filter((c) => c.planned !== null);
  const completed = cycles.filter((c) => c.completed).length;
  const completeDays = sum(cycles, 'complete_days');
  const days = sum(cycles, 'days');
  return {
    workouts: {
      cycles: cycles.length,
      avg_done: cycles.length ? round1(sum(cycles, 'done') / cycles.length) : null,
      avg_planned: planned.length ? round1(sum(planned, 'planned') / planned.length) : null,
      percent: pct(sum(planned, 'done'), sum(planned, 'planned')),
    },
    completion: { completed, cycles: cycles.length, percent: pct(completed, cycles.length) },
    continuity: { complete_days: completeDays, days, percent: pct(completeDays, days) },
  };
}

// reached | on_way (lose weight, still inside the half year) | not_reached | no_data, as of the period's end.
export function goalStatus(profile, logs, periodCycles, end) {
  const base = Number(profile.baseline.weight_kg);
  const from = profile.baseline.date;
  const weights = logs.filter((l) => l.weight_kg !== null && l.log_date >= from && l.log_date <= end);
  if (profile.goal === 'lose_weight') {
    const deadline = addDays(from, LOSE_DAYS);
    if (weights.some((l) => l.log_date <= deadline && l.weight_kg <= round1(base * LOSE_SHARE))) return 'reached';
    return end < deadline ? 'on_way' : 'not_reached';
  }
  if (profile.goal === 'maintain_weight') {
    if (!weights.length) return 'no_data';
    return Math.abs(weights[weights.length - 1].weight_kg - base) <= MAINTAIN_KG ? 'reached' : 'not_reached';
  }
  const planned = periodCycles.filter((c) => c.planned !== null);
  if (!planned.length) return 'no_data';
  return sum(planned, 'done') >= STRENGTHEN_SHARE * sum(planned, 'planned') ? 'reached' : 'not_reached';
}

// Who needs attention now, over all users and without the filters: no profile yet, a cycle that ended and was
// not closed, or no daily update for 3 days or more.
function attentionList(users, profileOf, logsOf, cyclesOf, today) {
  const out = [];
  for (const u of users) {
    const base = { user_id: u.id, email: u.email ?? '', name: profileOf.get(u.id)?.name ?? null };
    if (!profileOf.has(u.id)) {
      out.push({ ...base, reason: 'no_profile' });
      continue;
    }
    const cycles = cyclesOf.get(u.id) ?? [];
    if (!cycles.length) continue;
    if (cycles.some((c) => c.cycle_end < today && c.report_days == null)) out.push({ ...base, reason: 'cycle_not_closed' });
    const logs = logsOf.get(u.id) ?? [];
    const last = logs.length ? logs[logs.length - 1].log_date : null;
    const days = last ? daysSince(last, today) : daysSince(cycles[0].cycle_start, today);
    if (days >= ATTENTION_DAYS) out.push({ ...base, reason: 'no_update', days, last_date: last });
  }
  const order = ['no_update', 'cycle_not_closed', 'no_profile'];
  return out.sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason) || (b.days ?? 0) - (a.days ?? 0)
    || a.email.localeCompare(b.email));
}

function countBy(rows, key, codes) {
  return codes.map((code) => ({ code, count: rows.filter((r) => r[key] === code).length }));
}

// Months for the period filter, newest first: from the month of the first sign-up to this month.
function monthsSince(first, today) {
  const out = [];
  let [y, m] = today.slice(0, 7).split('-').map(Number);
  const [fy, fm] = (first ?? today).slice(0, 7).split('-').map(Number);
  while (y > fy || (y === fy && m >= fm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
  }
  return out;
}

// Past weeks for the period filter, by their Sunday, newest first: from the week of the first sign-up to last week.
function weeksSince(first, today) {
  const out = [];
  for (let w = addDays(sundayOf(today), -7); w >= sundayOf(first ?? today); w = addDays(w, -7)) out.push(w);
  return out;
}

// data: { users: [{ id, email, created_at }], profiles, cycles, logs } from store.overviewData().
export function computeOverview(data, filters, today = todayIL()) {
  const { start, end, previous } = resolvePeriod(filters.period, today);
  const signupDate = (u) => todayIL(new Date(u.created_at));
  const deletedDate = (u) => (u.deleted_at ? todayIL(new Date(u.deleted_at)) : null);
  // A deleted profile keeps only the birth year: its age is by the year.
  const ageOf = (p) => (p.birth_date ? ageOn(p.birth_date, today)
    : p.birth_year ? Number(today.slice(0, 4)) - p.birth_year : null);
  const profileOf = new Map(data.profiles.map((p) => [p.id, { ...p, age: ageOf(p) }]));
  const logsOf = groupBy(data.logs);
  const cyclesOf = groupBy(data.cycles);

  // The users the metrics count: everyone who had signed up by the period's end. A filter on sex, goal or age
  // needs a profile, so it leaves out who has not filled in the wizard.
  const byPerson = filters.sex !== 'all' || filters.goal !== 'all' || filters.age_group !== 'all';
  const fits = (p) => p && (filters.sex === 'all' || p.sex === filters.sex)
    && (filters.goal === 'all' || p.goal === filters.goal)
    && (filters.age_group === 'all' || ageGroupOf(p.age) === filters.age_group);
  // Who was a trainee at some time in a period: signed up by its end and not deleted before its start.
  // A trainee who deleted the account still counts in the periods before (ADR-21).
  const peopleIn = (from, to) => data.users.filter((u) => signupDate(u) <= to
    && !(deletedDate(u) && deletedDate(u) < from) && (!byPerson || fits(profileOf.get(u.id))));
  // A period's cycles: those that started in it and have already ended.
  const cyclesIn = (who, from, to) => who.flatMap((u) => (cyclesOf.get(u.id) ?? [])
    .filter((c) => c.cycle_start >= from && c.cycle_start <= to && c.cycle_end < today)
    .map((c) => cycleFigures(c, logsOf.get(u.id) ?? [])));

  // Who reached their goal, per goal, as of a period's end.
  const goalsIn = (from, to) => {
    const who = peopleIn(from, to);
    const cycles = cyclesIn(who, from, to);
    const goals = Object.fromEntries(lists.goals.map((g) => [g.code, {
      total: 0, reached: 0, on_way: 0, not_reached: 0, no_data: 0,
    }]));
    for (const p of who.map((u) => profileOf.get(u.id)).filter(Boolean)) {
      if (!p.baseline?.date || p.baseline.date > to || !goals[p.goal]) continue;
      const status = goalStatus(p, logsOf.get(p.id) ?? [], cycles.filter((c) => c.user_id === p.id), to);
      goals[p.goal].total += 1;
      goals[p.goal][status] += 1;
    }
    const rows = Object.values(goals);
    const reached = sum(rows, 'reached');
    const judged = sum(rows, 'total') - sum(rows, 'no_data');
    return {
      reached, judged, percent: pct(reached, judged), by_goal: goals,
    };
  };

  const people = peopleIn(start, end);
  // Still trainees at the period's end: the total and the composition. Those deleted in the period are churned.
  const stayed = people.filter((u) => !(deletedDate(u) && deletedDate(u) <= end));
  const withProfile = stayed.map((u) => profileOf.get(u.id)).filter(Boolean);
  const periodCycles = cyclesIn(people, start, end);
  const reported = (u, from, to) => (logsOf.get(u.id) ?? []).some((l) => l.log_date >= from && l.log_date <= to);
  const goals = goalsIn(start, end);

  // One row per week (Sunday to Saturday) of the period, for the trend charts.
  const weeks = [];
  for (let w = addDays(start, -weekday(start)); w <= end; w = addDays(w, 7)) {
    const from = w < start ? start : w;
    const to = addDays(w, 6) < end ? addDays(w, 6) : end;
    weeks.push({
      week: w,
      active: people.filter((u) => reported(u, from, to)).length,
      ...cycleMetrics(periodCycles.filter((c) => c.week === w)),
    });
  }

  const firstSignup = data.users.map(signupDate).sort()[0];
  return {
    filters,
    period: { start, end },
    // The goal share in the period before, of the same length; null when no one could be judged then.
    previous: { ...previous, goals_percent: goalsIn(previous.start, previous.end).percent },
    target_percent: TARGET_PERCENT,
    users: {
      registered: stayed.length,
      with_profile: withProfile.length,
      with_plan: stayed.filter((u) => (cyclesOf.get(u.id) ?? []).some((c) => c.cycle_start <= end)).length,
      active: people.filter((u) => reported(u, start, end)).length,
      new: people.filter((u) => signupDate(u) >= start).length,
      churned: people.length - stayed.length,
    },
    goals,
    ...cycleMetrics(periodCycles),
    weeks,
    composition: {
      goal: countBy(withProfile, 'goal', lists.goals.map((x) => x.code)),
      fitness_level: countBy(withProfile, 'fitness_level', lists.fitness_levels.map((x) => x.code)),
      sex: countBy(withProfile, 'sex', lists.sexes.map((x) => x.code)),
      age_group: countBy(withProfile.map((p) => ({ age_group: ageGroupOf(p.age) })), 'age_group', AGE_GROUPS.map((x) => x.code)),
    },
    attention: attentionList(data.users.filter((u) => !u.deleted_at), profileOf, logsOf, cyclesOf, today),
    months: monthsSince(firstSignup, today),
    past_weeks: weeksSince(firstSignup, today),
  };
}
