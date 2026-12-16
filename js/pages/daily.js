import { addDays, todayIL } from '../../shared/dates.js';
import { icon } from '../icons.js';
import { byId, getFoods, getLists, labelOf } from '../data.js';
import { errorMessage, fieldMessage } from '../messages.js';
import { callAsk } from '../api.js';
import { initPage } from '../nav.js';
import {
  MEAL_IMAGES, choiceGroup, clear, el, fatalCard, formatDate, loadingIndicator, noPlanCard, num, setFieldError,
  stateCard, textField,
} from '../ui.js';

const MAX_RESULTS = 20;
const WEIGHT_RANGE = [45, 150];

const signedText = (n) => (n > 0 ? `+${num(n)}` : n < 0 ? `−${num(Math.abs(n))}` : '0');
const balanceWord = (n) => (n > 0 ? 'עודף' : n < 0 ? 'גרעון' : 'מאוזן');

// Whether a balance suits the user's goal (M10, product owner decision 16.12.2026): a deficit for weight loss,
// a surplus for strengthening, and up to 200 calories either way for keeping the weight.
const MAINTAIN_BAND = 200;
function balanceTone(value, goal) {
  if (goal === 'lose_weight') return value <= 0 ? 'good' : 'bad';
  if (goal === 'strengthen') return value >= 0 ? 'good' : 'bad';
  if (goal === 'maintain_weight') return Math.abs(value) <= MAINTAIN_BAND ? 'good' : 'bad';
  return null;
}

// A balance number in green or red by the goal. The color is not the only sign: a hidden line says it in words.
function toned(text, value, goal) {
  const tone = balanceTone(value, goal);
  if (!tone) return text;
  return el('span', { class: `tone-${tone}` }, text,
    el('span', { class: 'sr-only' }, tone === 'good' ? ' (מתאים למטרה)' : ' (לא מתאים למטרה)'));
}

// One KPI card: a label, a big value and a line under it (M10).
const kpi = (label, value, ...sub) => el('div', { class: 'day-kpi' },
  el('span', { class: 'day-kpi-label' }, label),
  el('span', { class: 'day-kpi-value' }, value),
  ...sub.map((line) => line && el('span', { class: 'day-kpi-sub' }, line)));

// Three KPIs under the date, when the screen opens and after saving (M10, product owner request 16.12.2026):
// the day's balance (with yesterday's under it, PRD feature 23), the workout burn and the balance by the actual
// workout (M8, ADR-15). b is null for a day that was not saved yet. announce: read out after saving.
function kpiCards(b, announce, goal) {
  const saved = b !== null && b !== undefined;
  const hasWorkout = saved && b.actual !== null && b.actual !== undefined;
  const noWorkout = saved ? 'לא דווח אימון' : 'אין עדיין נתונים';
  return el('section', {
    class: 'day-kpis', 'aria-label': 'מאזן היום', tabindex: '-1', ...(announce ? { role: 'status' } : {}),
  },
    kpi('מאזן קלוריות', saved ? toned(signedText(b.today), b.today, goal) : '—',
      saved ? `קלוריות, ${balanceWord(b.today)}` : 'עוד לא נשמר עדכון',
      saved && b.yesterday !== null ? el('span', {}, 'אתמול: ', el('span', { class: 'num-ltr' }, toned(signedText(b.yesterday), b.yesterday, goal))) : null),
    kpi('שריפה באימון', hasWorkout ? num(b.burn) : '—', hasWorkout ? 'קלוריות (הערכה)' : noWorkout),
    kpi('מאזן לפי האימון בפועל', hasWorkout ? toned(signedText(b.actual), b.actual, goal) : '—',
      hasWorkout ? `${balanceWord(b.actual)} (הערכה)` : noWorkout));
}

async function start() {
  const frame = await initPage({
    title: 'עדכון יומי', active: 'daily', greet: true, shopping: true,
  });
  if (!frame) return;
  const { main, profile } = frame;
  main.replaceChildren(loadingIndicator());
  let lists;
  let foods;
  try {
    [lists, foods] = await Promise.all([getLists(), getFoods()]);
  } catch {
    main.replaceChildren(fatalCard('server_error'));
    return;
  }
  const foodsById = byId(foods);
  const today = todayIL();
  let date = today;
  let form;
  let saving = false;

  const load = async () => {
    main.replaceChildren(loadingIndicator());
    const res = await callAsk('get_daily', { date });
    clear(main);
    if (!res.ok) {
      main.append(fatalCard(res.error.code));
      return;
    }
    if (!res.data.menu) {
      main.append(noPlanCard(load));
      return;
    }
    const { log } = res.data;
    form = {
      status: log?.workout?.status ?? '',
      categories: log?.workout?.status === 'partial' ? [...log.workout.categories] : [],
      checked: (log?.meals ?? []).filter((m) => m.source === 'plan').map((m) => m.slot),
      // A saved food that is no longer in foods.json is not shown (PRD feature 12).
      extras: (log?.meals ?? []).filter((m) => m.source === 'manual').flatMap((m) => m.items)
        .filter((item) => foodsById.has(item.food_id)),
      weight: log?.weight_kg ?? '',
    };
    render(res.data);
  };

  const dateBar = () => {
    const native = el('input', {
      class: 'date-native',
      type: 'date',
      value: date,
      max: today,
      'aria-label': `בחירת תאריך, נבחר ${formatDate(date)}`,
      onClick: (e) => e.target.showPicker?.(),
      onChange: (e) => {
        if (e.target.value && e.target.value <= today) {
          date = e.target.value;
          load();
        }
      },
    });
    const go = (n) => () => {
      date = addDays(date, n);
      load();
    };
    return el('div', { class: 'date-bar' },
      el('button', {
        class: 'icon-btn', type: 'button', 'aria-label': 'היום הקודם', onClick: go(-1),
      }, icon('right')),
      el('div', { class: 'date-center' },
        icon('calendar'),
        el('span', {}, formatDate(date)),
        native),
      el('button', {
        class: 'icon-btn', type: 'button', 'aria-label': 'היום הבא', disabled: date >= today, onClick: go(1),
      }, icon('left')));
  };

  const workoutCard = (categories) => {
    const partialBox = el('fieldset', { class: 'field', hidden: form.status !== 'partial' },
      el('legend', { class: 'small' }, 'אילו קטגוריות בוצעו?'),
      categories.map((code) => el('label', { class: 'check-row' },
        el('input', {
          type: 'checkbox',
          checked: form.categories.includes(code),
          onChange: (e) => {
            form.categories = e.target.checked
              ? [...form.categories, code]
              : form.categories.filter((c) => c !== code);
          },
        }),
        labelOf(lists.training_categories, code))));
    const group = choiceGroup({
      legend: 'מה בוצע היום?',
      name: 'workout',
      value: form.status,
      options: lists.workout_statuses,
      onChange: (v) => {
        form.status = v;
        partialBox.hidden = v !== 'partial';
      },
    });
    return el('section', { class: 'card', 'aria-labelledby': 'wk', 'data-section': 'workout' },
      el('h2', { id: 'wk' }, 'ביצוע אימון'), group, partialBox);
  };

  const mealsCard = (menu) => el('section', { class: 'card', 'aria-labelledby': 'ml' },
    el('h2', { id: 'ml' }, 'ארוחות'),
    menu.meals.map((meal) => {
      const [src, alt] = MEAL_IMAGES[meal.slot];
      return el('label', { class: 'meal-row' },
        el('input', {
          type: 'checkbox',
          checked: form.checked.includes(meal.slot),
          onChange: (e) => {
            form.checked = e.target.checked
              ? [...form.checked, meal.slot]
              : form.checked.filter((s) => s !== meal.slot);
          },
        }),
        el('img', { src, alt, width: '56', height: '56' }),
        el('span', { class: 'name' }, labelOf(lists.meal_slots, meal.slot)),
        el('span', { class: 'small muted' }, `${num(meal.totals.kcal)} קלוריות`));
    }),
    extrasBlock());

  function extrasBlock() {
    // Each added food is a row like the meals. It is added ticked; an unticked row is not saved.
    const list = el('div', { class: 'extras-list', role: 'group', 'aria-label': 'מזון ושתייה שנוספו' });
    const [extraSrc, extraAlt] = MEAL_IMAGES.extra;
    const drawList = () => {
      list.hidden = form.extras.length === 0;
      list.replaceChildren(...form.extras.map((item) => {
        const food = foodsById.get(item.food_id);
        return el('label', { class: 'meal-row' },
          el('input', {
            type: 'checkbox',
            checked: item.checked !== false,
            onChange: (e) => { item.checked = e.target.checked; },
          }),
          el('img', { src: extraSrc, alt: extraAlt, width: '56', height: '56' }),
          el('span', { class: 'name' }, food.name, el('span', { class: 'small muted grams' }, `${num(item.grams)} ג`)),
          el('span', { class: 'small muted' }, `${num(Math.round((food.kcal * item.grams) / 100))} קלוריות`));
      }));
    };
    drawList();

    let selected = null;
    const results = el('div', { 'aria-live': 'polite' });
    const search = textField({
      label: 'חיפוש במאגר',
      type: 'search',
      attrs: { autocomplete: 'off' },
      onInput: (v) => drawResults(v),
    });
    const grams = textField({ label: 'כמות בגרמים', type: 'number', attrs: { min: 1, max: 2000, inputmode: 'numeric' } });
    const adder = el('div', { class: 'stack', hidden: true });

    function drawResults(q) {
      selected = null;
      const term = q.trim();
      if (term.length < 2) {
        results.replaceChildren();
        return;
      }
      const found = foods.filter((f) => f.name.includes(term)).slice(0, MAX_RESULTS);
      if (!found.length) {
        results.replaceChildren(el('p', { class: 'small' }, 'לא נמצא מזון במאגר. אפשר להוסיף רק מזון שקיים במאגר.'));
        return;
      }
      results.replaceChildren(el('ul', { class: 'search-results' }, found.map((f) => el('li', {},
        el('button', {
          type: 'button',
          onClick: () => {
            // M10: the list closes once a food is picked, and the field shows the chosen food.
            selected = f;
            search.querySelector('input').value = f.name;
            results.replaceChildren();
            setFieldError(search, '');
            grams.querySelector('input').focus();
          },
        }, `${f.name} (${num(f.kcal)} קלוריות ל-100 ג)`)))));
    }

    const add = el('button', {
      class: 'btn btn-primary',
      type: 'button',
      onClick: () => {
        const g = Number(grams.querySelector('input').value);
        setFieldError(search, selected ? '' : 'יש לבחור מזון מהרשימה');
        const okGrams = g > 0 && g <= 2000;
        setFieldError(grams, okGrams ? '' : fieldMessage('out_of_range', [1, 2000]));
        if (!selected || !okGrams) return;
        form.extras.push({ food_id: selected.id, grams: g });
        selected = null;
        search.querySelector('input').value = '';
        grams.querySelector('input').value = '';
        results.replaceChildren();
        drawList();
        // M10: the search closes after adding; "+" opens it again for another food.
        adder.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        toggle.focus();
      },
    }, 'הוספה');
    adder.append(search, results, grams, add);

    const toggle = el('button', {
      class: 'btn btn-outline',
      type: 'button',
      'aria-expanded': 'false',
      onClick: () => {
        adder.hidden = !adder.hidden;
        toggle.setAttribute('aria-expanded', String(!adder.hidden));
        if (!adder.hidden) search.querySelector('input').focus();
      },
    }, icon('plus'), 'הוספת מזון או שתייה');

    return el('div', { class: 'stack' }, list, toggle, adder);
  }

  function render(data, balance, error) {
    const weightField = textField({
      label: 'משקל (ק"ג)',
      type: 'number',
      value: form.weight,
      attrs: { inputmode: 'decimal', step: '0.1', min: WEIGHT_RANGE[0], max: WEIGHT_RANGE[1] },
      onInput: (v) => { form.weight = v; },
    });
    const workoutSection = workoutCard(data.categories);
    const status = el('div', { class: 'stack' });
    if (error) status.append(stateCard('error', errorMessage(error)));

    const save = el('button', { class: 'btn btn-primary', type: 'button' }, 'שמירת עדכון יומי');
    save.addEventListener('click', async () => {
      if (saving) return;
      status.replaceChildren();
      setFieldError(weightField, '');
      setFieldError(workoutSection, '');
      // The same checks the function runs, so a clear mistake does not need a request.
      const weight = form.weight === '' ? null : Number(form.weight);
      const badWeight = weight !== null && !(weight >= WEIGHT_RANGE[0] && weight <= WEIGHT_RANGE[1]);
      const noCategory = form.status === 'partial' && form.categories.length === 0;
      if (badWeight || noCategory) {
        showFieldErrors({ workout: noCategory && 'no_category', weight_kg: badWeight && 'out_of_range' });
        return;
      }
      saving = true;
      save.disabled = true;
      const res = await callAsk('save_daily', {
        date,
        weight_kg: weight,
        workout: form.status ? { status: form.status, categories: form.categories } : null,
        checked_slots: form.checked,
        extra_items: form.extras.filter((x) => x.checked !== false).map(({ food_id: foodId, grams }) => ({ food_id: foodId, grams })),
      });
      saving = false;
      save.disabled = false;
      if (res.ok) {
        // Unticked added foods were not saved, so they leave the list.
        form.extras = form.extras.filter((x) => x.checked !== false);
        render(data, res.data.balance);
        window.scrollTo(0, 0);
        main.querySelector('.day-kpis').focus();
        return;
      }
      if (res.error.code !== 'invalid_fields') {
        status.replaceChildren(stateCard('error', errorMessage(res.error.code)));
        return;
      }
      showFieldErrors(res.error.fields);
    });

    // Shows each error next to its field, and a card above the save button, where the user is looking.
    // The first field with an error, in page order, is scrolled into view and focused.
    function showFieldErrors(fields) {
      if (fields.workout) setFieldError(workoutSection, fieldMessage(fields.workout));
      if (fields.weight_kg) setFieldError(weightField, fieldMessage(fields.weight_kg, WEIGHT_RANGE));
      const shown = [fields.workout, fields.weight_kg].filter(Boolean);
      let message = errorMessage('invalid_fields');
      if (fields.date) message = fieldMessage(fields.date);
      else if (shown.length === 1 && !fields.checked_slots && !fields.extra_items) {
        message = fields.workout ? fieldMessage(fields.workout) : fieldMessage(fields.weight_kg, WEIGHT_RANGE);
      }
      status.replaceChildren(stateCard('error', message));

      const target = fields.workout
        ? workoutSection.querySelector('.field-error')
        : fields.weight_kg && weightField;
      if (!target) return;
      target.scrollIntoView({ block: 'center' });
      const control = fields.workout
        ? workoutSection.querySelector('fieldset:not([hidden]) input[type=checkbox]')
          ?? workoutSection.querySelector('input[type=radio]')
        : weightField.querySelector('input');
      control?.focus({ preventScroll: true });
    }

    clear(main);
    main.classList.add('daily');
    main.append(
      dateBar(),
      kpiCards(balance === undefined ? data.balance : balance, balance !== undefined, profile?.goal),
      workoutSection,
      mealsCard(data.menu),
      el('section', { class: 'card', 'aria-labelledby': 'wg' }, el('h2', { id: 'wg' }, 'משקל'), weightField),
      // M10: the save button stays in view at the bottom, like the wizard's footer.
      el('div', { class: 'wizard-footer daily-footer' }, status, save),
    );
  }

  await load();
}

start();
