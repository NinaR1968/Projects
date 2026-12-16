// Nutrition values are per 100 grams in the food files.

export function itemNutrition(item, foodsById) {
  const food = foodsById.get(item.food_id);
  const r = item.grams / 100;
  return { kcal: food.kcal * r, protein: food.protein * r, fat: food.fat * r, carbs: food.carbs * r };
}

export function sumNutrition(items, foodsById) {
  const sum = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  for (const item of items) {
    const n = itemNutrition(item, foodsById);
    for (const k of Object.keys(sum)) sum[k] += n[k];
  }
  return sum;
}

export const roundTotals = (t) => ({
  kcal: Math.round(t.kcal), protein: Math.round(t.protein), fat: Math.round(t.fat), carbs: Math.round(t.carbs),
});

const roundTo5 = (g) => Math.max(5, Math.round(g / 5) * 5);

// A replacement meal scaled to the calories of the meal it replaces (M10, ADR-22).
// Returns null when the meal is too far from the target before scaling, or still off by more than
// SWAP_TOLERANCE after rounding to 5 grams.
export const SWAP_TOLERANCE = 0.1;
export function scaleMeal(items, foodsById, targetKcal) {
  const factor = targetKcal / sumNutrition(items, foodsById).kcal;
  if (!(factor >= 0.5 && factor <= 1.5)) return null;
  const scaled = items.map((i) => ({ food_id: i.food_id, grams: roundTo5(i.grams * factor) }));
  const kcal = sumNutrition(scaled, foodsById).kcal;
  return Math.abs(kcal - targetKcal) <= targetKcal * SWAP_TOLERANCE ? scaled : null;
}

// The menu with every meal's totals and the day's totals computed again (after a meal changed).
export function withTotals(menu, foodsById) {
  const meals = menu.meals.map((m) => ({ ...m, totals: roundTotals(sumNutrition(m.items, foodsById)) }));
  return { ...menu, meals, totals: roundTotals(sumNutrition(meals.flatMap((m) => m.items), foodsById)) };
}

// Shopping list (M10): the one-day menu the cycle started with, times the number of days, one line per food,
// sorted by name. A swapped meal counts as its original (product owner decision, 16.12.2026).
// Grams are rounded up to 10. Foods missing from foodsById are left out, as on the menu screen.
export function shoppingList(menu, days, foodsById) {
  const grams = new Map();
  for (const item of menu.meals.flatMap((m) => m.original?.items ?? m.items)) {
    if (!foodsById.has(item.food_id)) continue;
    grams.set(item.food_id, (grams.get(item.food_id) ?? 0) + item.grams * days);
  }
  return [...grams].map(([foodId, g]) => ({
    food_id: foodId, name: foodsById.get(foodId).name, grams: Math.ceil(g / 10) * 10,
  })).sort((a, b) => a.name.localeCompare(b.name, 'he'));
}

// Scales grams to the calorie target (ARCHITECTURE 5.5). Returns null when the menu is too far from the target.
export function scaleMenu(menu, foodsById, calorieTarget, proteinTarget) {
  const allItems = menu.meals.flatMap((m) => m.items);
  const factor = calorieTarget / sumNutrition(allItems, foodsById).kcal;
  if (!(factor >= 0.5 && factor <= 1.5)) return null;

  const meals = menu.meals.map((m) => {
    const items = m.items.map((i) => ({ food_id: i.food_id, grams: roundTo5(i.grams * factor) }));
    return { slot: m.slot, items, totals: roundTotals(sumNutrition(items, foodsById)) };
  });
  const totals = roundTotals(sumNutrition(meals.flatMap((m) => m.items), foodsById));
  return {
    calorie_target: Math.round(calorieTarget),
    protein_target: Math.round(proteinTarget),
    meals,
    totals,
  };
}
