// get_daily and save_daily (ARCHITECTURE 2.4c, 3.3).
import foods from '../data/foods.json' with { type: 'json' };
import lists from '../data/lists.json' with { type: 'json' };
import met from '../data/met.json' with { type: 'json' };
import {
  actualBalance, ageOn, balance, bmr, restingDay, tdee, workoutBurn,
} from '../shared/calc.js';
import { addDays, todayIL } from '../shared/dates.js';
import { sumNutrition } from '../shared/nutrition.js';
import { cleanDaily, dateProblem } from './fields.js';
import { ApiError } from './http.js';
import * as store from './store.js';

const foodsById = new Map(foods.map((f) => [f.id, f]));
const DEFAULTS = { store, today: todayIL };

const planCategories = (cycle) => cycle.training_plan.categories.map((c) => c.category);

// The day's balance, yesterday's, the workout burn and the balance by the actual workout (M5, M8).
// null when the day has no saved row. Shown on the daily screen when it opens and after saving (M10).
async function balanceOf(s, userId, log, date) {
  if (!log || log.calories_in === null || log.tdee === null) return null;
  const yesterday = await s.getDailyLog(userId, addDays(date, -1));
  return {
    today: balance(log.calories_in, log.tdee),
    yesterday: yesterday && yesterday.calories_in !== null && yesterday.tdee !== null
      ? balance(yesterday.calories_in, yesterday.tdee) : null,
    burn: log.workout?.estimate?.burn_kcal ?? null,
    actual: actualBalance(log),
  };
}

// The row of the chosen date, with the menu and categories of the active plan, and its balance (M10).
// deps lets the tests replace the store and the date.
export async function getDaily(userId, body, deps = {}) {
  const { store: s, today } = { ...DEFAULTS, ...deps };
  const problem = dateProblem(body.date, today());
  if (problem) throw new ApiError(400, 'invalid_fields', { date: problem });
  const [log, cycle] = await Promise.all([s.getDailyLog(userId, body.date), s.activeCycle(userId)]);
  return {
    log,
    menu: cycle?.menu ?? null,
    categories: cycle ? planCategories(cycle) : [],
    balance: await balanceOf(s, userId, log, body.date),
  };
}

// Builds the saved meals: checked meals are copied from the active menu, extras go under "extra" (3.6.3).
function buildMeals(checkedSlots, extraItems, menu) {
  const meals = menu.meals.filter((m) => checkedSlots.includes(m.slot)).map((m) => ({
    slot: m.slot,
    source: 'plan',
    items: m.items.map(({ food_id: foodId, grams }) => ({ food_id: foodId, grams })),
  }));
  if (extraItems.length) {
    meals.push({
      slot: 'extra',
      source: 'manual',
      items: extraItems.map(({ food_id: foodId, grams }) => ({ food_id: foodId, grams })),
    });
  }
  return meals;
}

// "full" means every category of the active plan (3.6.2).
function buildWorkout(workout, cycle) {
  if (!workout) return null;
  if (workout.status === 'full') return { status: 'full', categories: planCategories(cycle) };
  return { status: workout.status, categories: workout.status === 'partial' ? workout.categories : [] };
}

export async function saveDaily(userId, body, deps = {}) {
  const { store: s, today } = { ...DEFAULTS, ...deps };
  const profile = await s.getProfile(userId);
  if (!profile) throw new ApiError(422, 'profile_missing');
  const cycle = await s.activeCycle(userId);
  if (!cycle) throw new ApiError(422, 'no_plan');

  const { daily, fields } = cleanDaily(body, lists, foodsById, planCategories(cycle), today());
  if (fields) throw new ApiError(400, 'invalid_fields', fields);

  const meals = buildMeals(daily.checked_slots, daily.extra_items, cycle.menu);
  // TDEE weight: the day's weight, else the last one entered up to that day, else the profile (ARCHITECTURE 6).
  const weightKg = daily.weight_kg
    ?? (await s.weightOnOrBefore(userId, daily.date))
    ?? Number(profile.weight_kg);
  const profileForCalc = { ...profile, height_cm: Number(profile.height_cm) };

  // The estimate (M8, ADR-15): a day at rest plus the burn of the reported categories. Only when a workout is reported.
  const workout = buildWorkout(daily.workout, cycle);
  if (workout) {
    const rest = restingDay(bmr(profile.sex, weightKg, profileForCalc.height_cm, ageOn(profile.birth_date, daily.date)));
    workout.estimate = {
      burn_kcal: Math.round(workoutBurn(workout.categories, weightKg, met)),
      rest_kcal: Math.round(rest),
    };
  }

  const log = await s.upsertDailyLog(userId, {
    log_date: daily.date,
    weight_kg: daily.weight_kg,
    workout,
    meals,
    calories_in: Math.round(sumNutrition(meals.flatMap((m) => m.items), foodsById).kcal),
    tdee: Math.round(tdee(profileForCalc, weightKg, daily.date, lists)),
  });

  return { log, balance: await balanceOf(s, userId, log, daily.date) };
}
