import { icon } from '../icons.js';
import { byId, getFoods, getLists, labelOf } from '../data.js';
import { callAsk } from '../api.js';
import { errorMessage } from '../messages.js';
import { initPage } from '../nav.js';
import {
  MEAL_IMAGES, clear, el, expandable, fatalCard, loadingIndicator, noPlanCard, num, stateCard,
} from '../ui.js';

// target is shown under the label, in Deep Sage, for calories and protein.
const tile = (iconName, cls, label, value, target) => el('div', { class: 'tile' },
  icon(iconName, cls), el('span', { class: 'value' }, value), el('span', { class: 'label' }, label),
  target === undefined ? null : el('span', { class: 'target' }, `יעד ${num(target)}`));

const values = (t) => [
  ['קלוריות', num(t.kcal)], ['חלבון (ג)', num(t.protein)], ['פחמימות (ג)', num(t.carbs)], ['שומן (ג)', num(t.fat)],
];

// ---- Meal swap (M10, ADR-22) ----
function swapControls(cycle, meal, name, onSaved) {
  const status = el('div', { 'aria-live': 'polite' });
  const run = async (button, restore) => {
    for (const b of buttons) b.disabled = true;
    status.replaceChildren(stateCard('info', restore ? 'מחזירים את הארוחה המקורית' : 'מחפשים ארוחה חלופית. זה עשוי לקחת כמה שניות'));
    const res = await callAsk('swap_meal', { cycle_id: cycle.id, slot: meal.slot, ...(restore ? { restore: true } : {}) });
    if (res.ok) {
      onSaved(meal.slot, restore ? `${name} חזרה למקורית` : `${name} הוחלפה`);
      return;
    }
    for (const b of buttons) b.disabled = false;
    status.replaceChildren(stateCard('error', errorMessage(res.error.code)));
  };
  const swap = el('button', { class: 'btn btn-outline', type: 'button' }, icon('refresh'), 'החלפת ארוחה');
  swap.addEventListener('click', () => run(swap, false));
  const buttons = [swap];
  if (meal.original) {
    const restore = el('button', { class: 'btn btn-text', type: 'button' }, 'חזרה לארוחה המקורית');
    restore.addEventListener('click', () => run(restore, true));
    buttons.push(restore);
  }
  return el('div', { class: 'swap-controls stack' },
    meal.original ? el('p', { class: 'muted' }, 'הארוחה הזו הוחלפה. השינוי חל על כל ימי המחזור, וימים שכבר עודכנו לא משתנים.') : null,
    status, ...buttons);
}

// notice: { slot, text } after a swap, so the same meal opens again with a confirmation.
async function render(main, notice = null) {
  main.replaceChildren(loadingIndicator());
  const [lists, foods, cycles] = await Promise.all([getLists(), getFoods(), callAsk('get_cycles')]);
  clear(main);
  if (!cycles.ok) {
    main.append(fatalCard(cycles.error.code));
    return;
  }
  // The newest cycle is the active plan (ARCHITECTURE 3.4).
  const cycle = cycles.data[0];
  if (!cycle) {
    main.append(noPlanCard(() => render(main)));
    return;
  }
  const { menu } = cycle;
  const foodsById = byId(foods);
  const open = !cycle.report;
  const onSaved = (slot, text) => render(main, { slot, text });

  let focusTarget = null;
  main.append(
    el('section', { class: 'card', 'aria-labelledby': 'sum' },
      el('h2', { id: 'sum', class: 'center' }, 'סיכום יומי'),
      el('div', { class: 'tiles' },
        tile('flame', 'ic-kcal', 'קלוריות', num(menu.totals.kcal), menu.calorie_target),
        tile('dumbbell', 'ic-protein', 'חלבון (ג)', num(menu.totals.protein), menu.protein_target),
        tile('wheat', 'ic-carbs', 'פחמימות (ג)', num(menu.totals.carbs)),
        tile('droplet', 'ic-fat', 'שומן (ג)', num(menu.totals.fat)))),
    el('div', { class: 'stack' }, menu.meals.map((meal) => {
      const [src, alt] = MEAL_IMAGES[meal.slot];
      const name = labelOf(lists.meal_slots, meal.slot);
      // An item whose food is missing from foods.json is not shown (PRD feature 12).
      const items = meal.items.filter((item) => foodsById.has(item.food_id));
      const card = expandable(
        [el('img', {
          src, alt, width: '96', height: '96', loading: 'lazy',
        }), el('span', { class: 'exp-title' }, el('strong', {}, name),
          meal.original ? el('span', { class: 'swapped-tag' }, 'הוחלפה') : null)],
        [
          notice?.slot === meal.slot ? stateCard('success', notice.text) : null,
          el('ul', { class: 'line-list', 'aria-label': `רכיבי ${name}` }, items.map((item) => el('li', {},
            el('span', {}, foodsById.get(item.food_id).name),
            el('span', { class: 'amount' }, `${num(item.grams)} ג`)))),
          open ? swapControls(cycle, meal, name, onSaved) : null,
        ],
        el('div', { class: 'meal-values' }, values(meal.totals).map(([label, v]) => el('div', {},
          el('div', { class: 'value' }, v), el('div', { class: 'label' }, label)))),
      );
      if (notice?.slot === meal.slot) {
        card.querySelector('.exp-head').click();
        focusTarget = card.querySelector('.exp-head');
      }
      return card;
    })),
  );
  focusTarget?.focus();
}

const frame = await initPage({ title: 'תכנית תזונה', active: 'nutrition', shopping: true });
if (frame) await render(frame.main);
