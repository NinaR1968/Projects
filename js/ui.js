// Shared building blocks for the pages. Data text always goes in as text nodes, never as HTML.
import { icon } from './icons.js';
import { callAsk } from './api.js';
import { errorMessage, fieldMessage } from './messages.js';

let idCounter = 0;
export const nextId = (prefix) => `${prefix}-${++idCounter}`;

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'class') node.className = value;
    else if (key === 'value') node.value = value;
    else if (key === 'checked' || key === 'disabled' || key === 'hidden' || key === 'selected') node[key] = true;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export const clear = (node) => node.replaceChildren();

export const formatDate = (date) => {
  const [y, m, d] = date.split('-').map(Number);
  return `${d}.${m}.${y}`;
};

export const num = (n) => Number(n).toLocaleString('en-US');

export const MEAL_IMAGES = {
  breakfast: ['images/thumbs/breakfast.webp', 'ארוחת בוקר בריאה'],
  snack_1: ['images/thumbs/snack_1.webp', 'חטיף בריא'],
  lunch: ['images/thumbs/lunch.webp', 'ארוחת צהריים בריאה'],
  snack_2: ['images/thumbs/snack_2.webp', 'חטיף בריא'],
  dinner: ['images/thumbs/dinner.webp', 'ארוחת ערב בריאה'],
  extra: ['images/thumbs/extra.webp', 'מזון או שתייה נוספים'],
};

export const CATEGORY_INFO = {
  aerobic: { img: 'images/thumbs/aerobic.webp', alt: 'גבר ואישה רצים בפארק', text: 'שיפור סיבולת לב ריאה' },
  legs: { img: 'images/thumbs/legs.webp', alt: 'אימון רגליים', text: 'חיזוק פלג גוף תחתון' },
  arms: { img: 'images/thumbs/arms.webp', alt: 'אימון ידיים עם משקולת', text: 'חיזוק ידיים וזרועות' },
  abs: { img: 'images/thumbs/abs.webp', alt: 'אימון בטן', text: 'חיזוק שרירי בטן' },
  shoulders: { img: 'images/thumbs/shoulders.webp', alt: 'אימון כתפיים', text: 'חיזוק כתפיים' },
  back: { img: 'images/thumbs/back.webp', alt: 'אימון גב', text: 'חיזוק שרירי גב' },
  stretching: { img: 'images/thumbs/stretching.webp', alt: 'גבר ואישה מותחים את הרגליים בישיבה על מזרן', text: 'גמישות ושחרור בסוף האימון' },
};

export const SAFETY_TEXT = 'המידע באפליקציה הוא כללי ואינו ייעוץ רפואי או תזונתי. אם יש לך מצב רפואי, הריון, אלרגיה או רגישות, יש להתייעץ עם איש מקצוע לפני שמתחילים.';
export const safetyNote = () => el('p', { class: 'safety' }, SAFETY_TEXT);

// ---- State cards ----
export function stateCard(kind, message, ...extra) {
  const icons = {
    info: 'info', error: 'alert', success: 'checkCircle', plain: 'info',
  };
  const live = kind === 'error' ? { role: 'alert' } : { role: 'status' };
  return el('div', { class: `state-card state-${kind}`, ...live },
    icon(icons[kind]),
    el('div', { class: 'body' }, el('p', {}, message), ...extra));
}

// Shown while a page waits for its data. The text is there for screen readers and without motion.
export const loadingIndicator = () => el('div', { class: 'loading', role: 'status' },
  el('span', { class: 'spinner', 'aria-hidden': 'true' }),
  el('span', {}, 'הנתונים בטעינה'));

export const waitingCard = () =>stateCard('info', 'התכנית בהכנה. זה עשוי לקחת כמה שניות');

// Shows the waiting card in box while generate_plan runs. Returns null on success, or the error code.
// plan_exists counts as success: a plan is there either way.
export async function generatePlanIn(box) {
  box.replaceChildren(waitingCard());
  const res = await callAsk('generate_plan');
  return res.ok || res.error.code === 'plan_exists' ? null : res.error.code;
}

// "No plan yet" card with the create button, including its waiting and error states.
// errorCode shows a failed earlier attempt above the card.
export function noPlanCard(onCreated, errorCode) {
  const box = el('div', { class: 'stack' });
  const show = (code) => {
    const button = el('button', { class: 'btn btn-primary', type: 'button' }, 'יצירת תכנית');
    button.addEventListener('click', async () => {
      button.disabled = true;
      const failed = await generatePlanIn(box);
      if (failed) show(failed);
      else onCreated();
    });
    box.replaceChildren(...[
      code ? stateCard('error', errorMessage(code)) : null,
      stateCard('plain', 'עדיין אין תכנית. אפשר ליצור אותה עכשיו', button),
    ].filter(Boolean));
  };
  show(errorCode);
  return box;
}

export function fatalCard(code) {
  return stateCard('error', errorMessage(code));
}

// ---- Fields ----
export function setFieldError(wrapper, message) {
  wrapper.querySelector('.field-error')?.remove();
  wrapper.classList.toggle('has-error', Boolean(message));
  const control = wrapper.querySelector('input, select, textarea');
  if (!message) {
    control?.removeAttribute('aria-invalid');
    control?.removeAttribute('aria-describedby');
    return;
  }
  const id = nextId('err');
  wrapper.append(el('p', { class: 'field-error', id }, icon('alert', 'icon-sm'), message));
  if (control) {
    control.setAttribute('aria-invalid', 'true');
    control.setAttribute('aria-describedby', id);
  }
}

export function textField({ label, type = 'text', value, iconName, attrs = {}, onInput }) {
  const id = nextId('f');
  const input = el('input', {
    id, type, value: value ?? '', ...attrs, onInput: (e) => onInput?.(e.target.value),
  });
  return el('div', { class: 'field' },
    el('label', { for: id }, label),
    el('div', { class: `input-wrap ${iconName ? 'has-icon' : ''}` }, iconName ? icon(iconName) : null, input));
}

// On a computer the browser's list is small, so a sheet like the phone's picker opens from the bottom instead.
// Phones keep their own picker. The select stays the real field: value, label, errors and arrow keys.
function openPicker(select, label) {
  const dialog = el('dialog', { class: 'picker', 'aria-label': label });
  const close = () => {
    dialog.close();
    dialog.remove();
    select.focus();
  };
  const choose = (value) => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    close();
  };
  const options = [...select.options].filter((o) => o.value !== '').map((o) => {
    const current = o.value === select.value;
    return el('li', {},
      el('button', {
        class: 'picker-option', type: 'button', disabled: o.disabled, 'aria-current': current ? 'true' : undefined,
        onClick: () => choose(o.value),
      }, el('span', {}, o.textContent), current ? icon('check') : null));
  });
  dialog.append(
    el('h2', { class: 'picker-title' }, label),
    el('ul', { class: 'picker-list' }, options),
    el('button', { class: 'btn btn-outline picker-cancel', type: 'button', onClick: close }, 'ביטול'),
  );
  // A click on the dimmed area outside the sheet closes it, like Escape.
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  document.body.append(dialog);
  dialog.showModal();
  (dialog.querySelector('[aria-current="true"]') ?? dialog.querySelector('.picker-option:not(:disabled)'))?.focus();
}

const OPEN_KEYS = ['Enter', ' ', 'F4'];

// options: { code, label, disabled? }
// native: keep the browser's own list, also on a computer (the admin dashboard, M10). Otherwise a computer
// opens the bottom sheet of ADR-9.
export function selectField({
  label, value, options, onChange, emptyLabel = 'בחירת אפשרות', hint, native = false,
}) {
  const id = nextId('f');
  const select = el('select', { id, onChange: (e) => onChange(e.target.value) },
    el('option', { value: '', selected: !value }, emptyLabel),
    options.map((o) => el('option', {
      value: o.code, selected: String(o.code) === String(value), disabled: o.disabled,
    }, o.label)));
  const computer = () => !native && window.matchMedia('(pointer: fine)').matches;
  select.addEventListener('mousedown', (e) => {
    if (!computer()) return;
    e.preventDefault();
    openPicker(select, label);
  });
  select.addEventListener('keydown', (e) => {
    if (!computer() || !(OPEN_KEYS.includes(e.key) || (e.altKey && e.key === 'ArrowDown'))) return;
    e.preventDefault();
    openPicker(select, label);
  });
  if (hint) {
    const hintId = nextId('h');
    select.setAttribute('aria-describedby', hintId);
    return el('div', { class: 'field' }, el('label', { for: id }, label), select, el('p', { class: 'hint', id: hintId }, hint));
  }
  return el('div', { class: 'field' }, el('label', { for: id }, label), select);
}

export function choiceGroup({ legend, name, value, options, onChange }) {
  const box = el('fieldset', { class: 'field' },
    el('legend', {}, legend),
    el('div', { class: 'choices' }, options.map((o) => el('label', { class: 'choice' },
      el('input', {
        type: 'radio', name, value: o.code, checked: o.code === value, onChange: () => onChange(o.code),
      }),
      icon('check', 'icon-sm'),
      o.label))));
  return box;
}

export function fieldErrorText(code, range) {
  return fieldMessage(code, range);
}

// ---- Expandable card ----
export function expandable(head, body, extra) {
  const bodyId = nextId('exp');
  const panel = el('div', { class: 'exp-body', id: bodyId, hidden: true }, body);
  const button = el('button', {
    class: 'exp-head', type: 'button', 'aria-expanded': 'false', 'aria-controls': bodyId,
  }, head, icon('left', 'chev'));
  button.addEventListener('click', () => {
    const open = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded', String(!open));
    panel.hidden = open;
  });
  return el('article', { class: 'exp-card' }, button, extra, panel);
}

// ---- Popover for the user menu ----
export function popover(button, panel) {
  const close = (refocus) => {
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (refocus) button.focus();
  };
  button.setAttribute('aria-expanded', 'false');
  panel.hidden = true;
  button.addEventListener('click', () => {
    const opening = panel.hidden;
    panel.hidden = !opening;
    button.setAttribute('aria-expanded', String(opening));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) close(true);
  });
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !button.contains(e.target)) close(false);
  });
}
