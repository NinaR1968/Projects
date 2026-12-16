// swap_meal and the shopping list (spec/plans/milestone-10.md, 4–5), with a fake store and a fake model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GeminiError } from '../lib/gemini.js';
import { menuFoods } from '../lib/plan.js';
import { swapMeal, swapProblem } from '../lib/swap.js';
import {
  SWAP_TOLERANCE, shoppingList, sumNutrition, withTotals,
} from '../shared/nutrition.js';

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const foods = load('../data/foods.json');
const foodsById = new Map(foods.map((f) => [f.id, f]));
const CYCLE_ID = '11111111-2222-4333-8444-555555555555';
const profile = { diet_preferences: ['vegan'] };
const vegan = menuFoods(foods, ['vegan']);

function makeCycle({ report = null } = {}) {
  const meals = ['breakfast', 'snack_1', 'lunch', 'snack_2', 'dinner'].map((slot, i) => ({
    slot, items: [{ food_id: vegan[i].id, grams: 150 }, { food_id: vegan[i + 10].id, grams: 100 }],
  }));
  return {
    id: CYCLE_ID, cycle_start: '2026-12-06', cycle_end: '2026-12-12', report,
    menu: withTotals({ calorie_target: 2000, protein_target: 100, meals }, foodsById),
  };
}

function fakeStore(cycle) {
  const updates = [];
  return {
    updates,
    getCycle: async (userId, id) => (userId === 'u1' && id === cycle.id ? cycle : null),
    getProfile: async () => profile,
    updateCycleMenu: async (userId, id, menu) => {
      updates.push(menu);
      return cycle.report ? null : { ...cycle, menu };
    },
  };
}

// Answers with two other vegan foods, at grams that hit the input's calorie target.
function model({ shortIds = ['f50', 'f60'] } = {}) {
  const calls = [];
  const call = async ({ input }) => {
    calls.push(input);
    const byShort = new Map(input.foods.map((f) => [f.id, f]));
    const kcal = shortIds.reduce((s, id) => s + byShort.get(id).kcal, 0);
    const grams = Math.round((100 * input.target.kcal) / kcal);
    return { items: shortIds.map((id) => ({ food_id: id, grams })) };
  };
  return { call, calls };
}

const deps = (store, call) => ({ store, call, retryWaitMs: 0 });

test('swap keeps the calories, saves the original and recomputes the day', async () => {
  const cycle = makeCycle();
  const store = fakeStore(cycle);
  const m = model();
  const out = await swapMeal('u1', { cycle_id: CYCLE_ID, slot: 'lunch' }, deps(store, m.call));
  const before = cycle.menu.meals.find((x) => x.slot === 'lunch');
  const after = out.menu.meals.find((x) => x.slot === 'lunch');
  assert.notDeepEqual(after.items, before.items);
  assert.deepEqual(after.original.items, before.items);
  assert.ok(Math.abs(after.totals.kcal - before.totals.kcal) <= before.totals.kcal * SWAP_TOLERANCE);
  assert.ok(after.items.every((i) => vegan.some((f) => f.id === i.food_id)), 'only foods allowed by the preferences');
  const dayKcal = out.menu.meals.reduce((s, x) => s + x.totals.kcal, 0);
  assert.ok(Math.abs(out.menu.totals.kcal - dayKcal) <= 5);
  // The other meals did not change.
  for (const slot of ['breakfast', 'snack_1', 'snack_2', 'dinner']) {
    assert.deepEqual(out.menu.meals.find((x) => x.slot === slot).items, cycle.menu.meals.find((x) => x.slot === slot).items);
  }
  // The model got only the slot, the meal by names and the foods: no profile.
  assert.equal(m.calls[0].slot, 'lunch');
  assert.equal(m.calls[0].profile, undefined);
  assert.ok(m.calls[0].current_meal.every((i) => typeof i.name === 'string' && i.name.length > 0));
});

test('a second swap keeps the first original, and restore brings it back', async () => {
  const cycle = makeCycle();
  const first = await swapMeal('u1', { cycle_id: CYCLE_ID, slot: 'dinner' }, deps(fakeStore(cycle), model().call));
  const second = await swapMeal('u1', { cycle_id: CYCLE_ID, slot: 'dinner' },
    deps(fakeStore(first), model({ shortIds: ['f70', 'f80'] }).call));
  const original = cycle.menu.meals.find((x) => x.slot === 'dinner');
  assert.deepEqual(second.menu.meals.find((x) => x.slot === 'dinner').original.items, original.items);
  const restored = await swapMeal('u1', { cycle_id: CYCLE_ID, slot: 'dinner', restore: true }, deps(fakeStore(second), model().call));
  const meal = restored.menu.meals.find((x) => x.slot === 'dinner');
  assert.deepEqual(meal.items, original.items);
  assert.equal(meal.original, undefined);
  assert.deepEqual(restored.menu.totals, cycle.menu.totals);
});

test('restore without a swap is a bad request, and no model call is made', async () => {
  const m = model();
  await assert.rejects(swapMeal('u1', { cycle_id: CYCLE_ID, slot: 'lunch', restore: true }, deps(fakeStore(makeCycle()), m.call)),
    { code: 'bad_request', status: 400 });
  assert.equal(m.calls.length, 0);
});

test('another user\'s cycle is not found, before any model call', async () => {
  const m = model();
  const store = fakeStore(makeCycle());
  await assert.rejects(swapMeal('u2', { cycle_id: CYCLE_ID, slot: 'lunch' }, deps(store, m.call)), { code: 'not_found', status: 404 });
  assert.equal(m.calls.length, 0);
  assert.equal(store.updates.length, 0);
});

test('a closed cycle is rejected before any model call', async () => {
  const m = model();
  await assert.rejects(swapMeal('u1', { cycle_id: CYCLE_ID, slot: 'lunch' }, deps(fakeStore(makeCycle({ report: {} })), m.call)),
    { code: 'cycle_closed', status: 409 });
  assert.equal(m.calls.length, 0);
});

test('an unknown slot is a bad request', async () => {
  await assert.rejects(swapMeal('u1', { cycle_id: CYCLE_ID, slot: 'brunch' }, deps(fakeStore(makeCycle()), model().call)),
    { code: 'bad_request' });
});

test('model failure twice changes nothing', async () => {
  const store = fakeStore(makeCycle());
  let n = 0;
  const call = async () => { n++; throw new GeminiError('invalid'); };
  await assert.rejects(swapMeal('u1', { cycle_id: CYCLE_ID, slot: 'lunch' }, deps(store, call)), { code: 'swap_failed', status: 502 });
  assert.equal(n, 2);
  assert.equal(store.updates.length, 0);
});

test('quota is reported as ai_quota', async () => {
  const call = async () => { throw new GeminiError('quota'); };
  await assert.rejects(swapMeal('u1', { cycle_id: CYCLE_ID, slot: 'lunch' }, deps(fakeStore(makeCycle()), call)), { code: 'ai_quota' });
});

test('the same meal, an unknown food and bad grams are invalid', () => {
  const sent = new Set(['a', 'b', 'c']);
  const current = new Set(['a', 'b']);
  assert.equal(swapProblem({ items: [{ food_id: 'b', grams: 50 }, { food_id: 'a', grams: 90 }] }, sent, current), 'same_meal');
  assert.equal(swapProblem({ items: [{ food_id: 'x', grams: 50 }] }, sent, current), 'unknown_food');
  assert.equal(swapProblem({ items: [{ food_id: 'c', grams: 2 }] }, sent, current), 'grams');
  assert.equal(swapProblem({ items: [{ food_id: 'c', grams: 50 }, { food_id: 'a', grams: 50 }] }, sent, current), null);
});

test('shopping list: grams times days, one line per food, rounded up to 10', () => {
  const [a, b] = vegan;
  const menu = {
    meals: [
      { slot: 'breakfast', items: [{ food_id: a.id, grams: 35 }, { food_id: b.id, grams: 100 }] },
      { slot: 'lunch', items: [{ food_id: a.id, grams: 20 }, { food_id: 'missing', grams: 50 }] },
    ],
  };
  const list = shoppingList(menu, 3, foodsById);
  assert.equal(list.length, 2);
  assert.equal(list.find((l) => l.food_id === a.id).grams, 170); // (35 + 20) * 3 = 165, up to 170
  assert.equal(list.find((l) => l.food_id === b.id).grams, 300);
  assert.deepEqual(list.map((l) => l.name), [...list.map((l) => l.name)].sort((x, y) => x.localeCompare(y, 'he')));
  assert.ok(sumNutrition([{ food_id: a.id, grams: 100 }], foodsById).kcal > 0);
});

test('shopping list: a swapped meal counts as its original', () => {
  const [a, b, c] = vegan;
  const menu = {
    meals: [{ slot: 'lunch', items: [{ food_id: c.id, grams: 100 }], original: { items: [{ food_id: a.id, grams: 50 }, { food_id: b.id, grams: 20 }] } }],
  };
  const list = shoppingList(menu, 7, foodsById);
  assert.deepEqual(list.map((l) => [l.food_id, l.grams]).sort(), [[a.id, 350], [b.id, 140]].sort());
});
