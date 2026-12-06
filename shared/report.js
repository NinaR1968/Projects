// The cycle report (ARCHITECTURE 3.6.6), without summary_text. Missing days are simply skipped.
import {
  OPTIONAL_MEASURES, actualBalance, balance, bmi, bmiClass,
} from './calc.js';
import { datesBetween } from './dates.js';

const round1 = (n) => Math.round(n * 10) / 10;
const avg = (nums) => (nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : null);

export function buildReport(logs, cycle) {
  const days = datesBetween(cycle.cycle_start, cycle.cycle_end);
  const inCycle = logs
    .filter((l) => l.log_date >= cycle.cycle_start && l.log_date <= cycle.cycle_end)
    .sort((a, b) => a.log_date.localeCompare(b.log_date));

  const weights = inCycle.filter((l) => l.weight_kg != null);
  const weight = {
    first_kg: weights.length ? weights[0].weight_kg : null,
    last_kg: weights.length ? weights[weights.length - 1].weight_kg : null,
    change_kg: weights.length ? round1(weights[weights.length - 1].weight_kg - weights[0].weight_kg) : null,
    series: weights.map((l) => ({ date: l.log_date, kg: l.weight_kg })),
  };

  // A day with no reported food says nothing about intake, so it stays out of the calorie figures.
  const eaten = inCycle.filter((l) => l.meals && l.meals.length > 0);
  // burn and actual are the M8 estimate; null for days saved before it, or without a workout report.
  const calorieSeries = eaten.map((l) => ({
    date: l.log_date,
    in: l.calories_in,
    tdee: l.tdee,
    balance: balance(l.calories_in, l.tdee),
    burn: l.workout?.estimate?.burn_kcal ?? null,
    actual: actualBalance(l),
  }));
  const actuals = calorieSeries.map((s) => s.actual).filter((v) => v !== null);

  const worked = inCycle.filter((l) => l.workout && l.workout.status !== 'none');
  const times = new Map();
  for (const l of worked) {
    for (const c of l.workout.categories) times.set(c, (times.get(c) || 0) + 1);
  }

  return {
    days_total: days.length,
    days_logged: inCycle.length,
    days_complete: inCycle.filter((l) => l.weight_kg != null && l.meals && l.meals.length > 0 && l.workout).length,
    weight,
    calories: {
      avg_in: avg(calorieSeries.map((s) => s.in)),
      avg_tdee: avg(calorieSeries.map((s) => s.tdee)),
      avg_balance: avg(calorieSeries.map((s) => s.balance)),
      avg_actual: avg(actuals),
      series: calorieSeries,
    },
    workouts: {
      done: worked.length,
      planned: days.length === 7 ? cycle.training_plan.workouts_per_week : null,
    },
    categories: [...times].map(([category, n]) => ({ category, times: n })),
    feedback_received: Boolean(cycle.feedback),
  };
}

// BMI now and at the start of a period, with its WHO class (M8). startKg may be null: then there is no trend.
export function bmiTrend(startKg, currentKg, heightCm) {
  const value = (kg) => round1(bmi(kg, heightCm));
  const current = value(currentKg);
  const start = startKg === null || startKg === undefined ? null : value(startKg);
  return {
    current, class: bmiClass(current), start, change: start === null ? null : round1(current - start),
  };
}

// The weekly figures over a longer period (M8, "חודשי" and "כללי").
// cycles: newest first. period 'month' = the last 4 cycles; 'all' = from baseline.date to today.
// Calories are averaged per cycle, so a long chart stays readable.
export function buildProgress(logs, cycles, profile, today, period) {
  const used = period === 'month' ? cycles.slice(0, 4) : cycles;
  const oldest = used.length ? used[used.length - 1].cycle_start : today;
  const start = period === 'all' && profile.baseline?.date && profile.baseline.date < oldest ? profile.baseline.date : oldest;
  const newestEnd = used.length ? used[0].cycle_end : today;
  const end = newestEnd < today ? newestEnd : today;
  const inRange = logs.filter((l) => l.log_date >= start && l.log_date <= end)
    .sort((a, b) => a.log_date.localeCompare(b.log_date));

  // One report per cycle, from the same code as the weekly tab, so the numbers match.
  const perCycle = [...used].reverse().map((c) => ({ cycle: c, report: buildReport(inRange, c) }));

  const weights = inRange.filter((l) => l.weight_kg !== null && l.weight_kg !== undefined);
  const baselineKg = period === 'all' && profile.baseline?.weight_kg ? Number(profile.baseline.weight_kg) : null;
  const firstKg = baselineKg ?? (weights.length ? weights[0].weight_kg : null);
  const lastKg = weights.length ? weights[weights.length - 1].weight_kg : null;
  const series = weights.map((l) => ({ date: l.log_date, kg: l.weight_kg }));
  if (baselineKg !== null && (!series.length || series[0].date > profile.baseline.date)) {
    series.unshift({ date: profile.baseline.date, kg: baselineKg });
  }

  const calSeries = perCycle.filter((p) => p.report.calories.series.length).map((p) => ({
    date: p.cycle.cycle_start,
    in: p.report.calories.avg_in,
    tdee: p.report.calories.avg_tdee,
    balance: p.report.calories.avg_balance,
    actual: p.report.calories.avg_actual,
  }));
  const dayRows = perCycle.flatMap((p) => p.report.calories.series);
  const actuals = dayRows.map((d) => d.actual).filter((v) => v !== null);

  const times = new Map();
  for (const p of perCycle) {
    for (const c of p.report.categories) times.set(c.category, (times.get(c.category) || 0) + c.times);
  }
  const plannedCycles = perCycle.filter((p) => p.report.workouts.planned !== null);

  const currentKg = lastKg ?? Number(profile.weight_kg);
  const result = {
    period,
    start,
    end,
    days_logged: inRange.length,
    weight: {
      first_kg: firstKg,
      last_kg: lastKg,
      change_kg: firstKg !== null && lastKg !== null ? round1(lastKg - firstKg) : null,
      series,
    },
    calories: {
      avg_in: avg(dayRows.map((d) => d.in)),
      avg_tdee: avg(dayRows.map((d) => d.tdee)),
      avg_balance: avg(dayRows.map((d) => d.balance)),
      avg_actual: avg(actuals),
      series: calSeries,
    },
    workouts: {
      done: perCycle.reduce((n, p) => n + p.report.workouts.done, 0),
      planned: plannedCycles.length ? plannedCycles.reduce((n, p) => n + p.report.workouts.planned, 0) : null,
    },
    categories: [...times].map(([category, n]) => ({ category, times: n })),
    bmi: bmiTrend(firstKg, currentKg, Number(profile.height_cm)),
  };
  if (period === 'all') result.measurements = measurements(profile);
  return result;
}

// Body measurements now (profile) and at the start (baseline). 0 means "not entered" (ADR-12).
export function measurements(profile) {
  const entered = (v) => (v === null || v === undefined || Number(v) === 0 ? null : Number(v));
  return OPTIONAL_MEASURES.map((key) => {
    const current = entered(profile[key]);
    const start = entered(profile.baseline?.[key]);
    return {
      key, current, start, change: current !== null && start !== null ? round1(current - start) : null,
    };
  });
}
