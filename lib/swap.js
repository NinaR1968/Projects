// swap_meal (M10, ADR-22): one meal of the active cycle's menu is replaced by the model, at the same calories.
// The first meal that was replaced is kept in `original`, so the user can go back to it.
import foods from '../data/foods.json' with { type: 'json' };
import lists from '../data/lists.json' with { type: 'json' };
import { scaleMeal, sumNutrition, withTotals } from '../shared/nutrition.js';
import { GeminiError, callGemini } from './gemini.js';
import { ApiError } from './http.js';
import { MIN_FOODS, menuFoods } from './plan.js';
import { buildSwapInput, swapInstruction } from './prompts.js';
import { ownCycle } from './report.js';
import { SWAP_SCHEMA } from './schemas.js';
import * as store from './store.js';

// retryWaitMs: a short pause before the second attempt when Gemini is busy (HTTP 503 was seen in M10).
const DEFAULTS = {
  store, call: callGemini, foods, retryWaitMs: 2000,
};
const MAX_ATTEMPTS = 2;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// The first problem as a short code, or null. A meal with exactly the same foods is not a swap.
export function swapProblem(output, sentIds, currentIds) {
  if (!isObject(output) || !Array.isArray(output.items)) return 'shape';
  if (output.items.length < 1 || output.items.length > 8) return 'meal_items';
  for (const i of output.items) {
    if (!isObject(i) || !sentIds.has(i.food_id)) return 'unknown_food';
    if (!Number.isInteger(i.grams) || i.grams < 5 || i.grams > 800) return 'grams';
  }
  const ids = new Set(output.items.map((i) => i.food_id));
  if (ids.size === currentIds.size && [...ids].every((id) => currentIds.has(id))) return 'same_meal';
  return null;
}

async function newItems({
  meal, profile, call, allFoods, retryWaitMs,
}) {
  const sent = menuFoods(allFoods, profile.diet_preferences);
  if (sent.length < MIN_FOODS) throw new ApiError(422, 'not_enough_foods');
  // Short ids, like generate_plan (ADR-4).
  const shortIds = new Map(sent.map((f, i) => [`f${i + 1}`, f.id]));
  const foodsById = new Map(allFoods.map((f) => [f.id, f]));
  const target = sumNutrition(meal.items, foodsById);
  const input = buildSwapInput({
    slot: meal.slot, meal, target, foods: sent.map((f, i) => ({ ...f, id: `f${i + 1}` })), foodsById,
  });
  const sentIds = new Set(sent.map((f) => f.id));
  const currentIds = new Set(meal.items.map((i) => i.food_id));
  const targetKcal = target.kcal;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let output;
    try {
      output = await call({ system: swapInstruction(), input, schema: SWAP_SCHEMA });
    } catch (err) {
      if (!(err instanceof GeminiError)) throw err;
      if (err.kind === 'quota') throw new ApiError(429, 'ai_quota');
      console.error(`swap attempt ${attempt} failed: ${err.kind}`);
      if (attempt < MAX_ATTEMPTS) await sleep(retryWaitMs);
      continue;
    }
    if (isObject(output) && Array.isArray(output.items)) {
      output = {
        items: output.items.map((i) => (isObject(i) ? { ...i, food_id: shortIds.get(i.food_id) ?? i.food_id } : i)),
      };
    }
    const problem = swapProblem(output, sentIds, currentIds);
    if (problem) {
      console.error(`swap attempt ${attempt} failed: invalid_output (${problem})`);
      continue;
    }
    const scaled = scaleMeal(output.items, foodsById, targetKcal);
    if (scaled) return scaled;
    console.error(`swap attempt ${attempt} failed: far_from_target`);
  }
  throw new ApiError(502, 'swap_failed');
}

// body: { cycle_id, slot, restore }. Every check runs before the model call, so a rejected request uses no quota.
export async function swapMeal(userId, body, deps = {}) {
  const {
    store: s, call, foods: allFoods, retryWaitMs,
  } = { ...DEFAULTS, ...deps };
  const slots = lists.meal_slots.map((m) => m.code);
  if (!slots.includes(body.slot) || (body.restore !== undefined && typeof body.restore !== 'boolean')) {
    throw new ApiError(400, 'bad_request');
  }
  const cycle = await ownCycle(s, userId, body.cycle_id);
  if (cycle.report) throw new ApiError(409, 'cycle_closed');
  const meal = cycle.menu.meals.find((m) => m.slot === body.slot);
  if (!meal) throw new ApiError(400, 'bad_request');

  let replaced;
  if (body.restore) {
    if (!meal.original) throw new ApiError(400, 'bad_request');
    replaced = { slot: meal.slot, items: meal.original.items };
  } else {
    const profile = await s.getProfile(userId);
    if (!profile) throw new ApiError(422, 'profile_missing');
    // The target is always the calories of the original meal, also after a few swaps in a row.
    const base = meal.original ? { ...meal, items: meal.original.items } : meal;
    const items = await newItems({
      meal: base, profile, call, allFoods, retryWaitMs,
    });
    replaced = { slot: meal.slot, items, original: { items: base.items } };
  }

  const foodsById = new Map(allFoods.map((f) => [f.id, f]));
  const menu = withTotals({
    ...cycle.menu,
    meals: cycle.menu.meals.map((m) => (m.slot === body.slot ? replaced : m)),
  }, foodsById);
  const saved = await s.updateCycleMenu(userId, cycle.id, menu);
  if (!saved) throw new ApiError(409, 'cycle_closed');
  return saved;
}
