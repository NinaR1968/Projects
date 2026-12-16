// Shopping list (M10, ADR-23): opened from the cart button next to the logo, on the daily update and the nutrition plan.
// It is the menu the cycle started with (a swapped meal counts as its original), times all the days of the cycle,
// so it stays the same for the whole cycle and does not follow the daily reports.
import { callAsk } from './api.js';
import { byId, getFoods } from './data.js';
import {
  el, fatalCard, formatDate, num, stateCard,
} from './ui.js';
import { datesBetween } from '../shared/dates.js';
import { shoppingList } from '../shared/nutrition.js';

// "Bought" marks are kept in this browser only, per cycle.
const boughtKey = (cycle) => `shopping:${cycle.id}`;
function readBought(cycle) {
  try {
    return new Set(JSON.parse(localStorage.getItem(boughtKey(cycle)) ?? '[]'));
  } catch {
    return new Set();
  }
}
function writeBought(cycle, set) {
  try {
    localStorage.setItem(boughtKey(cycle), JSON.stringify([...set]));
  } catch {
    // Private mode: the marks just are not kept.
  }
}

const listText = (lines, cycle) => [
  `רשימת קניות למחזור, מ-${formatDate(cycle.cycle_start)} עד ${formatDate(cycle.cycle_end)}`,
  ...lines.map((l) => `- ${l.name}: ${num(l.grams)} ג`),
].join('\n');

function listBody(cycle, foodsById) {
  const days = datesBetween(cycle.cycle_start, cycle.cycle_end).length;
  const lines = shoppingList(cycle.menu, days, foodsById);
  const bought = readBought(cycle);
  const status = el('div', { 'aria-live': 'polite' });
  const copy = el('button', { class: 'btn btn-primary', type: 'button' }, 'העתקת הרשימה');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(listText(lines, cycle));
      status.replaceChildren(stateCard('success', 'הרשימה הועתקה'));
    } catch {
      status.replaceChildren(stateCard('error', 'ההעתקה לא הצליחה'));
    }
  });
  const share = navigator.share ? el('button', { class: 'btn btn-outline', type: 'button' }, 'שיתוף') : null;
  share?.addEventListener('click', () => {
    navigator.share({ title: 'רשימת קניות', text: listText(lines, cycle) }).catch(() => {});
  });
  return [
    el('p', { class: 'muted' }, `לפי התפריט שניתן בתחילת המחזור, ל-${days} ימים `
      + `(מ-${formatDate(cycle.cycle_start)} עד ${formatDate(cycle.cycle_end)}). הכמויות הן משקל המזון כמו שהוא מופיע בתפריט.`),
    el('ul', { class: 'line-list shopping-list', 'aria-label': 'מזונות לקנייה' }, lines.map((line) => {
      const box = el('input', { type: 'checkbox', checked: bought.has(line.food_id) });
      box.addEventListener('change', () => {
        if (box.checked) bought.add(line.food_id);
        else bought.delete(line.food_id);
        writeBought(cycle, bought);
      });
      return el('li', {}, el('label', { class: 'check-row' }, box, el('span', {}, line.name)),
        el('span', { class: 'amount' }, `${num(line.grams)} ג`));
    })),
    status, copy, share,
  ];
}

async function openShoppingList(button) {
  const content = el('div', { 'aria-live': 'polite' }, stateCard('info', 'הרשימה בטעינה'));
  const dialog = el('dialog', { class: 'leave-dialog shopping-dialog', 'aria-labelledby': 'shop-title' });
  dialog.addEventListener('close', () => {
    dialog.remove();
    button.focus();
  });
  dialog.append(
    el('h2', { id: 'shop-title' }, 'רשימת קניות'),
    content,
    el('button', { class: 'btn btn-text', type: 'button', onClick: () => dialog.close() }, 'סגירה'),
  );
  document.body.append(dialog);
  dialog.showModal();

  const [foods, cycles] = await Promise.all([getFoods(), callAsk('get_cycles')]);
  if (!cycles.ok) {
    content.replaceChildren(fatalCard(cycles.error.code));
    return;
  }
  // The newest cycle is the active plan (ARCHITECTURE 3.4).
  const cycle = cycles.data[0];
  // replaceChildren would write "null" for a missing share button, so empty parts are dropped.
  content.replaceChildren(...(cycle
    ? listBody(cycle, byId(foods))
    : [el('p', {}, 'עדיין אין תכנית. רשימת הקניות תיווצר מהתפריט של התכנית.')]).filter(Boolean));
}

export function shoppingButton() {
  // The icon is the product owner's picture (images-original/shopping-list.jpeg, built by scripts/build-images.mjs).
  const button = el('button', { class: 'icon-btn shopping-btn', type: 'button', 'aria-label': 'רשימת קניות' },
    el('img', {
      src: 'images/thumbs/shopping-list.webp', alt: '', width: '36', height: '36',
    }));
  button.addEventListener('click', () => openShoppingList(button));
  return button;
}
