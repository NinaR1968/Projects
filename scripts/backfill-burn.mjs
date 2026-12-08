// One-time fill-in of the M8 workout estimate (ADR-15) for days saved before M8.
// Adds workout.estimate to every daily log that has a workout report and no estimate, the same way
// save_daily does, and then refreshes only the calories part of the saved report of each closed cycle
// that holds such a day (the AI summary and the rest of the report stay as they are).
// Development database only. Without --apply it only lists what would change.
// Run: node --env-file=.env.local scripts/backfill-burn.mjs [--apply]
import met from '../data/met.json' with { type: 'json' };
import {
  ageOn, bmr, restingDay, workoutBurn,
} from '../shared/calc.js';
import { buildReport } from '../shared/report.js';
import { SUPABASE_URL } from '../js/config.js';
import { db } from '../lib/supabase.js';

// SUPABASE_URL is not a secret, so it is not in .env.local (ARCHITECTURE 8): the copy in js/config.js is used.
process.env.SUPABASE_URL ??= SUPABASE_URL;

const apply = process.argv.includes('--apply');

function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

// Every row of a query, page by page (Supabase returns at most 1000 at a time).
async function allRows(build) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const page = unwrap(await build().range(from, from + 999));
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

const num = (v) => (v === null || v === undefined ? null : Number(v));

const logs = (await allRows(() => db().from('daily_logs')
  .select('id, user_id, log_date, weight_kg, workout, meals, calories_in, tdee')
  .order('user_id').order('log_date')))
  .map((l) => ({ ...l, weight_kg: num(l.weight_kg), calories_in: num(l.calories_in), tdee: num(l.tdee) }));
const profiles = new Map(unwrap(await db().from('profiles').select('id, sex, birth_date, height_cm, weight_kg'))
  .map((p) => [p.id, p]));

// The weight of the day, else the last one entered up to that day, else the profile (as in save_daily).
function weightFor(log) {
  if (log.weight_kg !== null) return log.weight_kg;
  const before = logs.filter((l) => l.user_id === log.user_id && l.log_date <= log.log_date && l.weight_kg !== null);
  if (before.length) return before[before.length - 1].weight_kg;
  return Number(profiles.get(log.user_id).weight_kg);
}

const changed = [];
for (const log of logs) {
  if (!log.workout || log.workout.estimate) continue;
  const profile = profiles.get(log.user_id);
  if (!profile) continue;
  const kg = weightFor(log);
  const estimate = {
    burn_kcal: Math.round(workoutBurn(log.workout.categories ?? [], kg, met)),
    rest_kcal: Math.round(restingDay(bmr(profile.sex, kg, Number(profile.height_cm), ageOn(profile.birth_date, log.log_date)))),
  };
  log.workout = { ...log.workout, estimate };
  changed.push(log);
}
console.log(`Days to fill in: ${changed.length}`);
for (const l of changed) console.log(`  ${l.user_id.slice(0, 8)} ${l.log_date} ${l.workout.status}: burn ${l.workout.estimate.burn_kcal}, rest ${l.workout.estimate.rest_kcal}`);

// Closed cycles (with a saved report) that hold a changed day.
const cycles = unwrap(await db().from('weekly_cycles')
  .select('id, user_id, cycle_start, cycle_end, training_plan, feedback, report').not('report', 'is', null));
const touched = cycles.filter((c) => changed.some((l) => l.user_id === c.user_id
  && l.log_date >= c.cycle_start && l.log_date <= c.cycle_end));
console.log(`Closed cycles to refresh: ${touched.length}`);

if (!apply) {
  console.log('Nothing written. Run again with --apply to save.');
  process.exit(0);
}

for (const l of changed) {
  unwrap(await db().from('daily_logs').update({ workout: l.workout }).eq('id', l.id).select('id'));
}
for (const c of touched) {
  const calories = buildReport(logs.filter((l) => l.user_id === c.user_id), c).calories;
  unwrap(await db().from('weekly_cycles').update({ report: { ...c.report, calories } }).eq('id', c.id).select('id'));
  console.log(`  cycle ${c.cycle_start}–${c.cycle_end}: average balance by the actual workout ${calories.avg_actual}`);
}
console.log('Done.');
