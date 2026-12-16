import { todayIL } from '../../shared/dates.js';
import { weightTable } from '../chart-basic.js';
import { balanceChart, caloriesChart, weightChart } from '../charts.js';
import { getLists, labelOf } from '../data.js';
import { icon } from '../icons.js';
import { errorMessage, fieldMessage } from '../messages.js';
import { callAsk } from '../api.js';
import { initPage } from '../nav.js';
import {
  clear, el, fatalCard, formatDate, loadingIndicator, nextId, noPlanCard, num, setFieldError, stateCard, waitingCard,
} from '../ui.js';

const signed = (n) => (n > 0 ? `+${num(n)}` : n < 0 ? `−${num(Math.abs(n))}` : '0');
const balanceWord = (n) => (n > 0 ? 'עודף' : n < 0 ? 'גרעון' : 'מאוזן');
const dash = (v, f = num) => (v === null || v === undefined ? '–' : f(v));

const TABS = [
  { code: 'week', label: 'שבועי' },
  { code: 'month', label: 'חודשי' },
  { code: 'all', label: 'כללי' },
];

// The same names as in the wizard.
const MEASURE_LABELS = { waist_cm: 'היקף מותן', arm_cm: 'היקף יד', leg_cm: 'היקף רגל' };

// One small KPI tile of the report row (M10: four tiles in one row, product owner request 16.12.2026).
const tile = (label, value, sub) => el('div', { class: 'day-kpi' },
  el('span', { class: 'day-kpi-label' }, label),
  el('span', { class: 'day-kpi-value' }, value),
  sub ? el('span', { class: 'day-kpi-sub' }, sub) : null);

// BMI with its class and the trend over the shown period, in words (never color only).
function bmiTile(b) {
  if (!b) return null;
  let trend = 'אין עדיין מגמה';
  if (b.change !== null) {
    if (b.change < 0) trend = `ירד ${num(Math.abs(b.change))}`;
    else if (b.change > 0) trend = `עלה ${num(b.change)}`;
    else trend = 'ללא שינוי';
  }
  // M10: every class but normal is red. The class is written under the number, so it is not color only.
  const value = b.class === 'תקין' ? String(b.current) : el('span', { class: 'tone-bad' }, String(b.current));
  return tile('BMI', value, `${b.class}, ${trend}`);
}

// The number of workouts, and under it the target (the planned number), when there is one.
function workoutsTile(w, perCycle) {
  let sub = perCycle ? 'במחזור' : 'בתקופה';
  if (w.planned !== null) sub = `יעד: ${w.planned}`;
  return tile('אימונים', String(w.done), sub);
}

// perDay: the weekly tab, one row per day with the estimate. Otherwise one row per cycle (daily averages).
function caloriesCard(cal, perDay) {
  const head = perDay
    ? ['תאריך', 'נצרכו', 'TDEE', 'מאזן', 'שריפה באימון (הערכה)']
    : ['שבוע שהתחיל ב-', 'נצרכו (ממוצע ליום)', 'TDEE (ממוצע)', 'מאזן (ממוצע)'];
  const rows = cal.series.map((d) => el('tr', {},
    el('td', {}, formatDate(d.date)),
    el('td', { class: 'num' }, num(d.in)),
    el('td', { class: 'num' }, num(d.tdee)),
    el('td', { class: 'num' }, el('span', { class: 'num-ltr' }, signed(d.balance)), ` ${balanceWord(d.balance)}`),
    perDay ? el('td', { class: 'num' }, dash(d.burn)) : null));
  // Each chart has its own name (M10). Without Chart.js there are no charts, and no names either.
  const intake = caloriesChart(cal.series);
  const daily = balanceChart(cal.series);
  // M10: no card title; each chart has its own name. The section is named for screen readers.
  return el('section', { class: 'card', 'aria-label': 'צריכת קלוריות ומאזן' },
    intake ? el('h3', { class: 'chart-title' }, perDay ? 'צריכת קלוריות מול TDEE, לפי יום' : 'צריכת קלוריות מול TDEE, ממוצע ליום') : null,
    intake,
    daily ? el('h3', { class: 'chart-title' }, perDay ? 'מאזן קלוריות לפי יום' : 'מאזן קלוריות, ממוצע ליום') : null,
    daily,
    el('div', { class: 'table-wrap' },
      el('table', {},
        el('caption', { class: 'small' }, perDay ? 'קלוריות לפי יום' : 'קלוריות לפי שבוע'),
        el('thead', {}, el('tr', {}, head.map((h, i) => el('th', { scope: 'col', class: i ? 'num' : '' }, h)))),
        el('tbody', {}, rows))),
    el('p', { class: 'small' }, `ממוצע ליום: ${num(cal.avg_in)} קלוריות נצרכו`),
    cal.avg_actual === null || cal.avg_actual === undefined ? null : el('p', { class: 'small' },
      'מאזן ממוצע לפי האימון בפועל: ',
      el('span', { class: 'num-ltr' }, signed(cal.avg_actual)), ` ${balanceWord(cal.avg_actual)} (הערכה)`),
    el('p', { class: 'small muted' }, 'השריפה באימון היא הערכה בלבד, לפי סוג האימון שדווח ולא לפי דקות.'));
}

// All seven categories in one row of small cards: the name and how many times, 0 when not done (M10).
// No visible title (product owner request 16.12.2026); screen readers get the list's name.
function categoriesCard(categories, lists) {
  const times = new Map(categories.map((c) => [c.category, c.times]));
  return el('ul', { class: 'category-tiles', 'aria-label': 'קטגוריות שבוצעו' },
    lists.training_categories.map((c) => el('li', { class: 'day-kpi' },
      el('span', { class: 'day-kpi-label' }, c.label),
      // A category that was not done is red; the 0 says it in text too.
      el('span', { class: `day-kpi-value ${times.get(c.code) ? '' : 'tone-bad'}` }, String(times.get(c.code) ?? 0)))));
}

function measurementsCard(rows) {
  const link = el('a', { class: 'text-link', href: 'profile.html' }, 'מעדכנים מידות ב"הנתונים שלי"', icon('left', 'icon-sm'));
  if (!rows.some((r) => r.current !== null || r.start !== null)) {
    return el('section', { class: 'card' }, el('h2', {}, 'היקפי גוף'), el('p', {}, 'עדיין לא הוזנו מידות.'), link);
  }
  const cm = (v) => dash(v, (x) => `${num(x)} ס"מ`);
  return el('section', { class: 'card' },
    el('h2', {}, 'היקפי גוף'),
    el('div', { class: 'table-wrap' },
      el('table', {},
        el('caption', { class: 'small' }, 'מידות עכשיו מול ההתחלה'),
        el('thead', {}, el('tr', {},
          el('th', { scope: 'col' }, 'מדד'),
          el('th', { scope: 'col', class: 'num' }, 'נוכחי'),
          el('th', { scope: 'col', class: 'num' }, 'שינוי'),
          el('th', { scope: 'col', class: 'num' }, 'בהתחלה'))),
        el('tbody', {}, rows.map((r) => el('tr', {},
          el('th', { scope: 'row' }, MEASURE_LABELS[r.key]),
          el('td', { class: 'num' }, cm(r.current)),
          el('td', { class: 'num' }, r.change === null ? '–' : el('span', { class: 'num-ltr' }, `${signed(r.change)} ס"מ`)),
          el('td', { class: 'num' }, cm(r.start))))))),
    el('p', { class: 'small' }, 'מידה שלא הוזנה מופיעה כ-"–".'),
    link);
}

// The figures shared by every tab. perCycle: the weekly tab.
function figures(report, bmi, lists, perCycle) {
  const { weight, calories } = report;
  const nodes = [
    el('div', { class: 'report-kpis' },
      tile('שינוי במשקל', weight.change_kg === null ? '–' : signed(weight.change_kg), 'ק"ג'),
      tile('מאזן ליום (ממוצע)', calories.avg_balance === null ? '–' : signed(calories.avg_balance),
        calories.avg_balance === null ? 'קלוריות' : balanceWord(calories.avg_balance)),
      bmiTile(bmi),
      workoutsTile(report.workouts, perCycle)),
  ];
  nodes.push(categoriesCard(report.categories, lists));
  if (weight.series.length) {
    // M10: only the chart's name above it, no weight number.
    nodes.push(el('section', { class: 'card', 'aria-labelledby': 'weight-title' },
      el('h3', { id: 'weight-title', class: 'chart-title' }, 'מגמת המשקל'),
      weightChart(weight.series),
      // M10: the table is not shown, only read by screen readers, so the chart still has its text twin.
      el('div', { class: 'sr-only' }, weightTable(weight.series))));
  }
  if (calories.series.length) nodes.push(caloriesCard(calories, perCycle));
  return nodes;
}

function feedbackForm(cycle, onSaved) {
  // The note is a tooltip over the two fields (product owner request, 6.12.2026): shown on hover and on focus
  // (a tap on a phone, or Tab), and always read by screen readers through aria-describedby.
  // Each field has its own tooltip (texts by the product owner, 6.12.2026).
  const fieldFor = (key, label, tipText) => {
    const id = nextId('fb');
    const tipId = nextId('fb-tip');
    const area = el('textarea', {
      id, maxlength: 500, placeholder: 'כאן כותבים...', 'aria-describedby': tipId,
    });
    area.value = cycle.feedback?.[key] ?? '';
    return {
      area,
      node: el('div', { class: 'field fb-field' },
        el('div', { class: 'fb-tip', id: tipId, role: 'tooltip' }, tipText),
        el('label', { for: id }, label), area),
    };
  };
  const training = fieldFor('training', 'פידבק על האימונים', 'השאירו פידבק שיעזור לנו לבנות תכנית האימונים להשגת המטרה האישית!');
  const menu = fieldFor('menu', 'פידבק על התפריט', 'השאירו פידבק כדי שנבנה את התפריט המושלם!');
  const status = el('div');
  const save = el('button', { class: 'btn btn-outline', type: 'button' }, 'שמירת פידבק');
  save.addEventListener('click', async () => {
    save.disabled = true;
    setFieldError(training.node, '');
    setFieldError(menu.node, '');
    const res = await callAsk('save_feedback', {
      cycle_id: cycle.id, training: training.area.value, menu: menu.area.value,
    });
    save.disabled = false;
    if (res.ok) {
      onSaved(res.data);
      status.replaceChildren(stateCard('success', 'הפידבק נשמר'));
    } else if (res.error.code === 'invalid_fields') {
      if (res.error.fields.training) setFieldError(training.node, fieldMessage(res.error.fields.training));
      if (res.error.fields.menu) setFieldError(menu.node, fieldMessage(res.error.fields.menu));
    } else status.replaceChildren(stateCard('error', errorMessage(res.error.code)));
  });
  return el('section', { class: 'card' },
    el('h2', {}, 'פידבק'),
    el('p', { class: 'small' }, 'עד 500 תווים בכל שדה'),
    training.node, menu.node,
    status, save);
}

function savedFeedback(feedback, received) {
  return el('section', { class: 'card' },
    el('h2', {}, 'הפידבק שנשמר'),
    received && feedback?.training ? el('p', {}, el('strong', {}, 'על האימונים: '), feedback.training) : null,
    received && feedback?.menu ? el('p', {}, el('strong', {}, 'על התפריט: '), feedback.menu) : null,
    !received ? el('p', {}, 'לא התקבל פידבק') : null);
}

// The tab row (WAI-ARIA tabs): arrows move between tabs, the chosen one is marked by weight and underline too.
function tabBar(active, onChoose, panelId) {
  const buttons = TABS.map((t) => el('button', {
    class: 'tab', type: 'button', role: 'tab', id: `tab-${t.code}`,
    'aria-selected': String(t.code === active), 'aria-controls': panelId, tabindex: t.code === active ? '0' : '-1',
    onClick: () => onChoose(t.code),
  }, t.label));
  const bar = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'תקופת הדוח' }, buttons);
  bar.addEventListener('keydown', (e) => {
    const i = buttons.indexOf(document.activeElement);
    if (i < 0) return;
    // In right-to-left, the next tab is to the left.
    const step = { ArrowLeft: 1, ArrowRight: -1, Home: -i, End: buttons.length - 1 - i }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = (i + step + buttons.length) % buttons.length;
    buttons[next].focus();
    onChoose(TABS[next].code);
  });
  return bar;
}

async function start() {
  const frame = await initPage({ title: 'התקדמות ודוחות', active: 'progress' });
  if (!frame) return;
  const { main } = frame;
  main.classList.add('progress');
  const lists = await getLists();
  let cycles = [];
  let index = 0;
  let closing = false;
  let tab = 'week';
  const panelId = 'report-panel';
  const panel = el('div', { id: panelId, role: 'tabpanel', class: 'stack' });

  const drawTabs = () => {
    const bar = tabBar(tab, (code) => {
      if (code === tab) return;
      tab = code;
      const focused = document.activeElement?.id;
      drawTabs();
      if (focused?.startsWith('tab-')) document.getElementById(`tab-${tab}`).focus();
      showTab();
    }, panelId);
    panel.setAttribute('aria-labelledby', `tab-${tab}`);
    main.replaceChildren(bar, panel);
  };

  const showTab = () => (tab === 'week' ? load() : showPeriod(tab));

  const load = async () => {
    panel.replaceChildren(loadingIndicator());
    const res = await callAsk('get_cycles');
    clear(panel);
    if (!res.ok) {
      panel.append(fatalCard(res.error.code));
      return;
    }
    cycles = res.data;
    if (!cycles.length) {
      panel.append(noPlanCard(load));
      return;
    }
    await showCycle();
  };

  async function showPeriod(period) {
    panel.replaceChildren(loadingIndicator());
    const res = await callAsk('get_progress', { period });
    if (tab !== period) return;
    clear(panel);
    if (!res.ok) {
      panel.append(fatalCard(res.error.code));
      return;
    }
    const p = res.data;
    if (!p) {
      panel.append(noPlanCard(() => showPeriod(period)));
      return;
    }
    panel.append(el('p', { class: 'period-range num-ltr' }, `${formatDate(p.start)} - ${formatDate(p.end)}`));
    if (period === 'month') panel.append(el('p', { class: 'small' }, 'ארבעת המחזורים האחרונים'));
    else panel.append(el('p', { class: 'small' }, 'מההתחלה ועד היום, מול נתוני ההתחלה'));
    if (p.days_logged === 0) panel.append(stateCard('plain', 'עדיין אין דיווחים בתקופה הזו. הדוח ייבנה מהימים שיוזנו בעדכון היומי.'));
    else panel.append(...figures(p, p.bmi, lists, false));
    if (period === 'all') panel.append(measurementsCard(p.measurements));
  }

  const closeButton = (cycle, status) => {
    const ended = todayIL() > cycle.cycle_end;
    const hintId = nextId('close-hint');
    const button = el('button', {
      class: 'btn btn-primary', type: 'button', disabled: !ended, ...(ended ? {} : { 'aria-describedby': hintId }),
    }, 'סיום מחזור וקבלת תכנית חדשה');
    button.addEventListener('click', async () => {
      if (closing) return;
      closing = true;
      button.disabled = true;
      status.replaceChildren(waitingCard());
      const res = await callAsk('close_cycle', { cycle_id: cycle.id });
      closing = false;
      if (res.ok || res.error.code === 'cycle_closed') {
        const list = await callAsk('get_cycles');
        if (!list.ok) {
          panel.replaceChildren(fatalCard(list.error.code));
          return;
        }
        cycles = list.data;
        index = cycles.findIndex((c) => c.id === cycle.id);
        await showCycle();
        main.focus();
        return;
      }
      button.disabled = false;
      status.replaceChildren(stateCard('error', errorMessage(res.error.code)));
    });
    return el('div', { class: 'stack' },
      status,
      button,
      ended ? null : el('p', { class: 'small', id: hintId }, 'המחזור הנוכחי טרם הסתיים'));
  };

  async function showCycle() {
    const shown = cycles[index];
    panel.replaceChildren(loadingIndicator());
    const res = await callAsk('get_report', { cycle_id: shown.id });
    if (tab !== 'week') return;
    clear(panel);
    if (!res.ok) {
      panel.append(fatalCard(res.error.code));
      return;
    }
    const { cycle, report, bmi } = res.data;
    const closed = Boolean(cycle.report);
    const go = (delta) => () => {
      index += delta;
      showCycle();
    };

    panel.append(el('div', { class: 'week-bar' },
      el('button', {
        class: 'icon-btn', type: 'button', 'aria-label': 'השבוע הקודם', disabled: index >= cycles.length - 1, onClick: go(1),
      }, icon('right')),
      el('span', { class: 'num-ltr' }, `${formatDate(cycle.cycle_start)} - ${formatDate(cycle.cycle_end)}`),
      el('button', {
        class: 'icon-btn', type: 'button', 'aria-label': 'השבוע הבא', disabled: index === 0, onClick: go(-1),
      }, icon('left'))));

    // The most recently closed cycle: its report and the updated plan appear together.
    if (closed && index === 1) {
      // M10: only the two links, in one row (product owner request 16.12.2026).
      panel.append(el('nav', { class: 'plan-links', 'aria-label': 'התכנית המעודכנת' },
        el('a', { class: 'text-link', href: 'nutrition.html' }, 'לתכנית תזונה', icon('left', 'icon-sm')),
        el('a', { class: 'text-link', href: 'training.html' }, 'לתכנית אימונים', icon('left', 'icon-sm'))));
    }

    if (report.days_logged === 0) {
      panel.append(stateCard('plain', 'עדיין אין דיווחים במחזור הזה. הדוח ייבנה מהימים שיוזנו בעדכון היומי.'));
    } else {
      panel.append(...figures(report, bmi, lists, true));
    }

    if (closed) {
      panel.append(el('section', { class: 'card' }, el('h2', {}, 'סיכום'), el('p', {}, report.summary_text)));
      panel.append(savedFeedback(cycle.feedback, report.feedback_received));
    } else {
      // Feedback is open all through the cycle (ADR-18); it only shapes the next plan.
      panel.append(feedbackForm(cycle, (updated) => { cycles[index] = updated; }));
      panel.append(closeButton(cycle, el('div', { class: 'stack' })));
    }
  }

  drawTabs();
  await load();
}

start();
