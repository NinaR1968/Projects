// Admin dashboard (M9, spec/plans/milestone-9.md): an overview of all users first, with filters, and one chosen
// user's data and progress when needed. Read only.
// The server checks the role on every admin action (403 forbidden); this page only shapes what is shown.
// For a computer only: on a narrow screen the page shows a note and asks the server for nothing.
import { weightTable } from '../chart-basic.js';
import {
  GOAL_COLORS, balanceChart, caloriesChart, goalChart, weeklyChart, weightChart, workoutsChart,
} from '../charts.js';
import { addDays } from '../../shared/dates.js';
import { AGE_GROUPS, CURRENT_WEEK, LAST_4_WEEKS } from '../../shared/overview.js';
import { getLists, labelOf } from '../data.js';
import { icon } from '../icons.js';
import { callAsk } from '../api.js';
import { errorMessage } from '../messages.js';
import { initPage } from '../nav.js';
import {
  el, fatalCard, formatDate, loadingIndicator, num, selectField, stateCard,
} from '../ui.js';

const NARROW = window.matchMedia('(max-width: 767px)');
const RECENT_DAYS = 30;

const signed = (n) => (n > 0 ? `+${num(n)}` : n < 0 ? `−${num(Math.abs(n))}` : '0');
const balanceWord = (n) => (n > 0 ? 'עודף' : n < 0 ? 'גרעון' : 'מאוזן');
const kg = (v) => `${num(v)} ק"ג`;
const entered = (v) => v !== null && v !== undefined && Number(v) !== 0;
const cm = (v) => (entered(v) ? `${num(v)} ס"מ` : 'לא הוזן');
const range = (c) => `${formatDate(c.cycle_start)} - ${formatDate(c.cycle_end)}`;
const ltr = (text) => el('span', { class: 'num-ltr' }, text);
// A trainee by name, with the email in brackets; the email alone before the wizard (product owner, 8.12.2026).
// The email is isolated (FSI…PDI), so the brackets stay in place in right-to-left text, also inside a select.
const who = (name, email) => (name ? `${name} (⁨${email || 'ללא אימייל'}⁩)` : email || 'מתאמן ללא אימייל');

const dailyLink = () => el('a', { class: 'text-link', href: 'daily.html' }, 'לעדכון היומי', icon('left', 'icon-sm'));

// A list of label and value pairs.
const facts = (pairs) => el('dl', { class: 'facts' },
  pairs.filter(Boolean).flatMap(([label, value]) => [el('dt', {}, label), el('dd', {}, value)]));

const card = (title, ...children) => el('section', { class: 'card' }, el('h3', {}, title), ...children);

// body: a ready tbody, for a table whose rows change later.
function table(caption, head, rows, body = el('tbody', {}, rows)) {
  return el('div', { class: 'table-wrap' },
    el('table', {},
      el('caption', { class: 'small' }, caption),
      el('thead', {}, el('tr', {}, head.map((h, i) => el('th', { scope: 'col', class: i ? 'num' : '' }, h)))),
      body));
}

function baselineCard(profile, lists) {
  const b = profile.baseline;
  if (!b) return card('נתוני התחלה', el('p', {}, 'אין נתוני התחלה'));
  return card('נתוני התחלה', facts([
    ['תאריך התחלה', ltr(formatDate(b.date))],
    ['משקל', kg(b.weight_kg)],
    ['היקף מותן', cm(b.waist_cm)],
    ['היקף יד', cm(b.arm_cm)],
    ['היקף רגל', cm(b.leg_cm)],
    ['מטרה', labelOf(lists.goals, b.goal)],
  ]));
}

function detailsCard(profile, targets, lists) {
  const prefs = (profile.diet_preferences ?? []).map((p) => labelOf(lists.diet_preferences, p)).join(', ');
  return card('פרטים ויעדים',
    facts([
      ['מין', labelOf(lists.sexes, profile.sex)],
      ['גיל', String(profile.age)],
      ['גובה', `${num(profile.height_cm)} ס"מ`],
      ['משקל נוכחי', kg(targets.current_kg)],
      ['היקף מותן', cm(profile.waist_cm)],
      ['היקף יד', cm(profile.arm_cm)],
      ['היקף רגל', cm(profile.leg_cm)],
      ['מבנה גוף', labelOf(lists.body_types, profile.body_type)],
      ['העדפות תזונה', prefs || '–'],
      ['רמת כושר', labelOf(lists.fitness_levels, profile.fitness_level)],
      ['אימונים בשבוע', String(profile.workouts_per_week)],
      ['שעת אימון מועדפת', profile.preferred_hours?.[0] ? ltr(profile.preferred_hours[0]) : 'לא נבחרה'],
      ['מטרה', labelOf(lists.goals, profile.goal)],
    ]),
    el('h4', {}, 'יעדים, לפי המשקל האחרון'),
    facts([
      ['TDEE', `${num(targets.tdee)} קלוריות`],
      ['יעד קלוריות ליום', `${num(targets.calorie_target)} קלוריות`],
      ['יעד חלבון ליום', `${num(targets.protein_target)} גרם`],
      ['BMI', `${targets.bmi} (${targets.bmi_class})`],
    ]));
}

// Weight, BMI and the calorie balance against what the goal asks for, in words and signs (never color only).
function progressCard(profile, targets, progress) {
  const w = progress.weight;
  let weightText = 'אין עדיין שתי מדידות משקל';
  if (w.change_kg !== null) {
    const moved = w.change_kg < 0 ? `ירד ${kg(Math.abs(w.change_kg))}` : w.change_kg > 0 ? `עלה ${kg(w.change_kg)}` : 'ללא שינוי';
    weightText = `${moved}: מ-${kg(w.first_kg)} ל-${kg(w.last_kg)}`;
    if (profile.goal === 'lose_weight' && w.change_kg !== 0) {
      weightText += w.change_kg < 0 ? ', בכיוון המטרה' : ', בכיוון ההפוך למטרה';
    }
  }
  const b = progress.bmi;
  const bmiText = b.start === null ? `${b.current} (${b.class})` : `מ-${b.start} ל-${b.current} (${b.class})`;
  const goalBalance = targets.calorie_target - targets.tdee;
  const avg = progress.calories.avg_balance;
  return card('התקדמות מול היעד והמטרה',
    el('p', { class: 'small muted' }, 'מתאריך ההתחלה ועד היום: ', ltr(`${formatDate(progress.start)} - ${formatDate(progress.end)}`),
      `, ${progress.days_logged} ימים דווחו`),
    facts([
      ['מטרה', labelOf(lists.goals, profile.goal)],
      ['משקל', weightText],
      ['BMI', bmiText],
      ['מאזן יומי לפי היעד', el('span', {}, ltr(signed(goalBalance)), ` ${balanceWord(goalBalance)}`)],
      ['מאזן יומי ממוצע בפועל', avg === null ? 'אין עדיין דיווחי אכילה' : el('span', {}, ltr(signed(avg)), ` ${balanceWord(avg)}`)],
    ]));
}

function workoutsCard(progress, cycles) {
  const w = progress.workouts;
  const total = w.planned === null ? `בוצעו ${w.done} אימונים` : `בוצעו ${w.done} מתוך ${w.planned} שתוכננו`;
  const rows = [...cycles].reverse().map((c) => el('tr', {},
    el('td', {}, ltr(range(c))),
    el('td', { class: 'num' }, String(c.days_logged)),
    el('td', { class: 'num' }, String(c.workouts.done)),
    el('td', { class: 'num' }, c.workouts.planned === null ? '–' : String(c.workouts.planned)),
    el('td', {}, c.categories.map((x) => `${labelOf(lists.training_categories, x.category)} (${x.times})`).join(', ') || '–')));
  return card('אימונים שבוצעו מול המתוכנן',
    el('p', {}, total),
    workoutsChart(cycles),
    table('אימונים לפי מחזור', ['מחזור', 'ימים שדווחו', 'בוצעו', 'מתוכנן', 'קטגוריות'], rows),
    el('p', { class: 'small muted' }, 'במחזור שאינו בן 7 ימים מוצג רק מה שבוצע.'));
}

function trendsCard(progress) {
  const { weight, calories } = progress;
  const parts = [];
  if (weight.series.length) parts.push(el('h4', {}, 'משקל (ק"ג)'), weightChart(weight.series), weightTable(weight.series));
  if (calories.series.length) {
    parts.push(
      el('h4', {}, 'קלוריות ומאזן, ממוצע ליום בכל מחזור'),
      caloriesChart(calories.series),
      balanceChart(calories.series),
      table('קלוריות לפי מחזור', ['שבוע שהתחיל ב-', 'נצרכו (ממוצע)', 'TDEE (ממוצע)', 'מאזן (ממוצע)'],
        calories.series.map((d) => el('tr', {},
          el('td', {}, ltr(formatDate(d.date))),
          el('td', { class: 'num' }, num(d.in)),
          el('td', { class: 'num' }, num(d.tdee)),
          el('td', { class: 'num' }, ltr(signed(d.balance)), ` ${balanceWord(d.balance)}`)))),
    );
  }
  if (!parts.length) parts.push(el('p', {}, 'עדיין אין מספיק דיווחים לגרפים.'));
  return el('section', { class: 'card span-2' }, el('h3', {}, 'מגמות'), ...parts);
}

function workoutText(w) {
  if (!w) return '–';
  const label = labelOf(lists.workout_statuses, w.status);
  if (w.status !== 'partial') return label;
  return `${label}: ${(w.categories ?? []).map((c) => labelOf(lists.training_categories, c)).join(', ')}`;
}

// Every daily update, newest first. A long list shows the last 30 days first.
function updatesCard(logs) {
  const newest = [...logs].reverse();
  const body = el('tbody');
  const row = (l) => {
    const ate = l.has_meals && l.calories_in !== null;
    const bal = ate && l.tdee !== null ? Math.round(l.calories_in - l.tdee) : null;
    return el('tr', {},
      el('td', {}, ltr(formatDate(l.log_date))),
      el('td', { class: 'num' }, l.weight_kg === null ? '–' : num(l.weight_kg)),
      el('td', {}, workoutText(l.workout)),
      el('td', { class: 'num' }, ate ? num(Math.round(l.calories_in)) : '–'),
      el('td', { class: 'num' }, l.tdee === null ? '–' : num(Math.round(l.tdee))),
      el('td', { class: 'num' }, bal === null ? '–' : el('span', {}, ltr(signed(bal)), ` ${balanceWord(bal)}`)));
  };
  const show = (all) => body.replaceChildren(...(all ? newest : newest.slice(0, RECENT_DAYS)).map(row));
  show(false);
  const more = newest.length > RECENT_DAYS
    ? el('button', { class: 'btn btn-outline', type: 'button' }, `הצגת כל הימים (${newest.length})`)
    : null;
  more?.addEventListener('click', () => {
    show(true);
    more.remove();
  });
  return el('section', { class: 'card span-2' },
    el('h3', {}, 'כל העדכונים'),
    newest.length
      ? table('דיווחים יומיים, מהחדש לישן', ['תאריך', 'משקל (ק"ג)', 'אימון', 'נצרכו', 'TDEE', 'מאזן'], null, body)
      : el('p', {}, 'עדיין אין דיווחים יומיים.'),
    more);
}

function reportsCard(cycles) {
  const shown = [...cycles].reverse().filter((c) => c.closed || c.feedback);
  const items = shown.map((c) => el('article', { class: 'stack' },
    el('h4', {}, ltr(range(c)), c.closed ? '' : ' (מחזור פתוח)'),
    c.summary_text ? el('p', {}, c.summary_text) : null,
    c.feedback?.training ? el('p', {}, el('strong', {}, 'פידבק על האימונים: '), c.feedback.training) : null,
    c.feedback?.menu ? el('p', {}, el('strong', {}, 'פידבק על התפריט: '), c.feedback.menu) : null,
    c.feedback ? null : el('p', {}, 'לא התקבל פידבק')));
  return el('section', { class: 'card span-2' },
    el('h3', {}, 'דוחות ופידבק'),
    items.length ? items : el('p', {}, 'עדיין אין מחזור שנסגר ואין פידבק.'));
}

let lists;

function renderUser(box, user, progress) {
  const { profile, targets, cycles, logs } = user;
  const heading = el('h2', {}, who(user.name, user.email));
  if (!profile) {
    box.replaceChildren(heading, stateCard('plain', 'המתאמן עוד לא מילא נתונים.'));
    return;
  }
  const grid = el('div', { class: 'admin-grid' }, baselineCard(profile, lists), detailsCard(profile, targets, lists));
  if (progress) {
    grid.append(progressCard(profile, targets, progress), workoutsCard(progress, cycles), trendsCard(progress));
  } else {
    grid.append(el('div', { class: 'span-2' }, stateCard('plain', 'אין עדיין תכנית ועדכונים.')));
  }
  grid.append(updatesCard(logs), reportsCard(cycles));
  box.replaceChildren(heading, grid);
}

// ---- Overview of all trainees (product owner decisions, 7.12.2026 and 8.12.2026): the metric tiles in one row,
// a ring per goal under them, the weekly trends, who needs attention, and who the trainees are. ----

const percent = (v) => (v === null ? '–' : `${v}%`);
const monthLabel = (m) => new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' })
  .format(new Date(`${m}-01T12:00:00`));
// "18 עד 25": a word between the numbers keeps their order in right-to-left text.
const ageLabel = (code) => code.replace('-', ' עד ');
const weekLabel = (sunday) => `שבוע ${formatDate(sunday)} עד ${formatDate(addDays(sunday, 6))}`;
// A week is shown Sunday to Saturday, also the current one; a month to its end or today.
const isWeek = (period) => period === CURRENT_WEEK || period.length === 10;
const periodDates = (o) => `${formatDate(o.period.start)} עד ${formatDate(isWeek(o.filters.period) ? addDays(o.period.start, 6) : o.period.end)}`;

const sectionTitle = (text, ...extra) => el('h3', { class: 'ov-section' }, text, ...extra);
const panel = (title, ...children) => el('section', { class: 'ov-panel' }, title ? el('h4', {}, title) : null, ...children);

// A table that is there for screen readers and for exact numbers, folded so the page stays light.
const folded = (summary, content) => el('details', { class: 'ov-details' }, el('summary', {}, summary), content);

// A line against the 80% target: green and a check at or above it, red and a warning below. Words, not color only.
const targetLine = (text, met) => el('p', { class: `kpi-status ${met ? 'kpi-ok' : 'kpi-below'}` },
  icon(met ? 'checkCircle' : 'alert', 'icon-sm'), text);

function tile(title, value, ...lines) {
  return el('section', { class: 'kpi' }, el('h4', {}, title), el('p', { class: 'kpi-value' }, value), ...lines.filter(Boolean));
}

const previousName = (period) => ({ week: 'השבוע הקודם', '4w': '4 השבועות הקודמים' }[period]
  ?? (period.length === 7 ? 'החודש הקודם' : 'השבוע הקודם'));

// The goal share against the period before: an arrow up in green when higher, down in red when lower.
function comparison(o) {
  const now = o.goals.percent;
  const before = o.previous.goals_percent;
  const name = previousName(o.filters.period);
  if (now === null || before === null) return el('p', { class: 'kpi-line' }, `אין נתון להשוואה עם ${name}`);
  const diff = now - before;
  if (diff === 0) return el('p', { class: 'kpi-line' }, `ללא שינוי לעומת ${name}`);
  const up = diff > 0;
  return el('p', { class: `kpi-status ${up ? 'kpi-ok' : 'kpi-below'}` },
    icon(up ? 'arrowUp' : 'arrowDown', 'icon-sm'), `${up ? 'עלייה' : 'ירידה'} של ${Math.abs(diff)}% לעומת ${name}`);
}

function kpiTiles(o) {
  const { users, goals, workouts: w, completion: c, continuity: d } = o;
  const target = o.target_percent;
  const met = (v) => v !== null && v >= target;
  return el('div', { class: 'kpi-grid' },
    el('section', { class: 'kpi kpi-users' },
      el('h4', {}, 'מתאמנים'),
      el('p', { class: 'kpi-value' }, String(users.registered)),
      // One status per line, each with its number.
      el('ul', { class: 'status-list' },
        el('li', {}, `פעילים ${users.active}`),
        el('li', {}, `מצטרפים ${users.new}`),
        el('li', { class: 'kpi-churn' }, `נוטשים ${users.churned}`))),
    tile('הגיעו ליעד', goals.judged ? `${goals.reached} מתוך ${goals.judged} (${goals.percent}%)` : '–',
      goals.judged ? comparison(o) : el('p', { class: 'kpi-line' }, 'אין עדיין נתונים')),
    tile('ממוצע ימי אימון בשבוע', w.avg_done === null ? '–' : `${num(w.avg_done)} מתוך ${w.avg_planned === null ? '–' : num(w.avg_planned)}`,
      w.percent === null
        ? el('p', { class: 'kpi-line' }, w.cycles ? '' : 'אין בתקופה שבוע שהסתיים')
        : targetLine(`${w.percent}% מהמתוכנן`, met(w.percent))),
    tile('השלמת מחזור', percent(c.percent),
      c.percent === null ? null : targetLine(met(c.percent) ? `עומד ביעד ${target}%` : `מתחת ליעד ${target}%`, met(c.percent)),
      el('p', { class: 'kpi-line' }, c.cycles ? `${c.completed} מתוך ${c.cycles} מחזורים` : 'אין בתקופה מחזור שהסתיים')),
    tile('רצף דיווח יומי', percent(d.percent),
      d.percent === null ? null : targetLine(met(d.percent) ? `עומד ביעד ${target}%` : `מתחת ליעד ${target}%`, met(d.percent)),
      el('p', { class: 'kpi-line' }, d.days ? `${d.complete_days} מתוך ${d.days} ימים מלאים` : 'אין בתקופה מחזור שהסתיים')));
}

// A row of a bar list: label, bar, and the number in words. The bar only repeats the number.
const barRow = (label, share, text) => el('li', {},
  el('span', { class: 'bar-label' }, el('span', {}, label), el('span', { class: 'bar-count' }, text)),
  el('span', { class: 'bar-track', 'aria-hidden': 'true' }, el('span', { class: 'bar-fill', style: `width: ${share}%` })));

// The section title with a question mark: a click opens how "reached the goal" is counted.
function goalsTitle() {
  const help = el('div', { class: 'help-box', id: 'goal-help', hidden: true },
    el('ul', { class: 'small defs' },
      el('li', {}, 'ירידה במשקל: ירידה של 10% ממשקל ההתחלה, בתוך חצי שנה מתאריך ההתחלה. "בדרך": עוד לא עברה חצי שנה.'),
      el('li', {}, 'שמירה על משקל: המשקל האחרון בטווח של עד 1 ק"ג ממשקל ההתחלה.'),
      el('li', {}, 'חיזוק וכושר: לפחות 80% מהאימונים שתוכננו בתקופה בוצעו.'),
      el('li', {}, 'מי שעוד אין לו נתונים לא נספר.')));
  const button = el('button', {
    class: 'help-button', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'goal-help', 'aria-label': 'איך זה מחושב',
    onClick: () => {
      help.hidden = !help.hidden;
      button.setAttribute('aria-expanded', String(!help.hidden));
    },
  }, icon('help', 'icon-sm'));
  return [sectionTitle('הגעה ליעד לפי מטרה', button), help];
}

// One panel per goal, three in a row: a ring and the numbers in words.
function goalPanels(o) {
  return el('div', { class: 'ov-grid-3' }, lists.goals.map((g) => {
    const x = o.goals.by_goal[g.code];
    const judged = x.total - x.no_data;
    const parts = [
      { key: 'reached', label: 'הגיעו ליעד', value: x.reached },
      { key: 'on_way', label: 'בדרך', value: x.on_way },
      { key: 'not_reached', label: 'לא הגיעו', value: x.not_reached },
    ].filter((p) => p.key !== 'on_way' || g.code === 'lose_weight');
    const ring = judged ? goalChart(parts) : null;
    return panel(g.label,
      el('div', { class: 'goal-body' },
        ring ? el('div', { class: 'ring-wrap' }, ring, el('span', { class: 'ring-center' }, `${pct(x.reached, judged)}%`)) : null,
        el('div', {},
          el('p', { class: 'kpi-value' }, judged ? `${x.reached} מתוך ${judged}` : '–'),
          judged
            ? el('ul', { class: 'legend-list small' }, parts.map((p) => el('li', {},
              el('span', { class: 'swatch', style: `background: ${GOAL_COLORS[p.key]}`, 'aria-hidden': 'true' }), `${p.label}: ${p.value}`)))
            : el('p', { class: 'kpi-line' }, 'אין עדיין נתונים'),
          x.no_data ? el('p', { class: 'kpi-line' }, `${x.no_data} בלי נתונים`) : null)));
  }));
}

const pct = (part, whole) => (whole ? Math.round((100 * part) / whole) : 0);

function trendsPanels(o) {
  const weeks = o.weeks.map((w) => w.week);
  const target = o.target_percent;
  const charts = [
    ['מתאמנים פעילים בכל שבוע', weeklyChart({ weeks, bars: [{ label: 'פעילים', data: o.weeks.map((w) => w.active) }], yTitle: 'מתאמנים' })],
    ['ממוצע ימי אימון בשבוע, למתאמן', weeklyChart({
      weeks,
      bars: [
        { label: 'תוכננו', data: o.weeks.map((w) => w.workouts.avg_planned), outlined: true },
        { label: 'בוצעו', data: o.weeks.map((w) => w.workouts.avg_done) },
      ],
      yTitle: 'ימים',
    })],
    ['השלמת מחזור (%)', weeklyChart({
      weeks, bars: [{ label: 'השלמת מחזור', data: o.weeks.map((w) => w.completion.percent) }], yTitle: '%', target, max: 100,
    })],
    ['רצף דיווח יומי (%)', weeklyChart({
      weeks, bars: [{ label: 'רצף', data: o.weeks.map((w) => w.continuity.percent) }], yTitle: '%', target, max: 100,
    })],
  ];
  const rows = o.weeks.map((w) => el('tr', {},
    el('td', {}, ltr(formatDate(w.week))),
    el('td', { class: 'num' }, String(w.active)),
    el('td', { class: 'num' }, w.workouts.avg_done === null ? '–' : num(w.workouts.avg_done)),
    el('td', { class: 'num' }, w.workouts.avg_planned === null ? '–' : num(w.workouts.avg_planned)),
    el('td', { class: 'num' }, percent(w.completion.percent)),
    el('td', { class: 'num' }, percent(w.continuity.percent))));
  return [
    el('div', { class: 'ov-grid' }, charts.filter(([, c]) => c).map(([title, c]) => panel(title, c))),
    folded('הנתונים לפי שבוע בטבלה',
      table('הנתונים לפי שבוע', ['שבוע שהתחיל ב-', 'פעילים', 'ימי אימון שבוצעו (ממוצע)', 'ימי אימון שתוכננו (ממוצע)', 'השלמת מחזור', 'רצף דיווח'], rows)),
  ];
}

// Worded for every gender.
const reasonText = (a) => ({
  no_update: a.last_date ? `אין דיווח ${a.days} ימים (אחרון ב-${formatDate(a.last_date)})` : `אין דיווח מתחילת התכנית, ${a.days} ימים`,
  cycle_not_closed: 'מחזור הסתיים ולא נסגר',
  no_profile: 'הרשמה בלי מילוי נתונים',
}[a.reason]);

function attentionPanel(items, openUser) {
  return panel('דורשים תשומת לב',
    el('p', { class: 'kpi-line' }, 'נכון להיום, לכל המתאמנים, בלי המסננים. לחיצה על מתאמן פותחת אותו.'),
    items.length
      ? el('ul', { class: 'attention-list' }, items.map((a) => el('li', {},
        el('button', { class: 'text-link', type: 'button', onClick: () => openUser(a.user_id) }, who(a.name, a.email)),
        el('span', { class: 'muted' }, reasonText(a)))))
      : el('p', {}, 'אין כרגע מתאמנים שדורשים תשומת לב.'));
}

function counts(title, rows, labelFor) {
  const total = rows.reduce((n, r) => n + r.count, 0);
  const most = Math.max(1, ...rows.map((r) => r.count));
  return el('div', {},
    el('h5', {}, title),
    el('ul', { class: 'bars' }, rows.map((r) => barRow(labelFor(r.code), (100 * r.count) / most,
      total ? `${r.count} (${Math.round((100 * r.count) / total)}%)` : '0'))));
}

function compositionPanel(o) {
  const c = o.composition;
  return panel(null,
    el('p', { class: 'kpi-line' }, 'מי שמילאו נתונים, לפי המסננים.'),
    el('div', { class: 'comp-grid' },
      counts('מטרה', c.goal, (x) => labelOf(lists.goals, x)),
      counts('מגדר', c.sex, (x) => labelOf(lists.sexes, x)),
      counts('קבוצת גיל', c.age_group, ageLabel),
      counts('רמת כושר', c.fitness_level, (x) => labelOf(lists.fitness_levels, x))));
}

function renderOverview(box, o, openUser) {
  box.replaceChildren(
    sectionTitle('מדדים מרכזיים'),
    kpiTiles(o),
    ...goalsTitle(),
    goalPanels(o),
    sectionTitle('מגמות לאורך השבועות'),
    ...trendsPanels(o),
    attentionPanel(o.attention, openUser),
    sectionTitle('הרכב המתאמנים'),
    compositionPanel(o),
  );
}

// Compact filters on the right. Every field keeps a visible label.
function filterBar(o, filters, onChange) {
  const field = (label, key, options) => {
    const f = selectField({
      label, value: filters[key], options, onChange: (v) => onChange(key, v || 'all'), native: true,
    });
    f.classList.add('filter-chip');
    return f;
  };
  const all = { code: 'all', label: 'הכל' };
  return el('div', { class: 'filter-bar' },
    field('תקופה', 'period', [
      { code: CURRENT_WEEK, label: 'השבוע הנוכחי' },
      ...o.past_weeks.map((w) => ({ code: w, label: weekLabel(w) })),
      { code: LAST_4_WEEKS, label: '4 שבועות אחרונים' },
      ...o.months.map((m) => ({ code: m, label: monthLabel(m) })),
    ]),
    field('מגדר', 'sex', [all, ...lists.sexes]),
    field('מטרה', 'goal', [all, ...lists.goals]),
    field('קבוצת גיל', 'age_group', [all, ...AGE_GROUPS.map((g) => ({ code: g.code, label: ageLabel(g.code) }))]));
}

// Two tabs: the overview first, and one user when needed (WAI-ARIA tabs, like the progress screen).
function tabBar(onChoose) {
  const tabs = [{ code: 'overview', label: 'כל המתאמנים' }, { code: 'user', label: 'מתאמן בודד' }];
  const buttons = tabs.map((t, i) => el('button', {
    class: 'tab', type: 'button', role: 'tab', id: `admin-tab-${t.code}`, 'aria-controls': `admin-panel-${t.code}`,
    'aria-selected': String(i === 0), tabindex: i === 0 ? '0' : '-1', onClick: () => onChoose(t.code),
  }, t.label));
  const bar = el('div', { class: 'tabs tabs-2', role: 'tablist', 'aria-label': 'תצוגת הדשבורד' }, buttons);
  bar.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next = buttons.find((b) => b.getAttribute('aria-selected') !== 'true');
    onChoose(next.id.replace('admin-tab-', ''));
    next.focus();
  });
  const select = (code) => buttons.forEach((b) => {
    const on = b.id === `admin-tab-${code}`;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  });
  return { bar, select };
}

async function start() {
  const frame = await initPage({ title: 'דשבורד מנהל', nav: false });
  if (!frame) return;
  const { main } = frame;
  const narrow = el('div', { class: 'admin-narrow stack' }, stateCard('plain', 'מסך המנהל זמין במחשב בלבד.'), dailyLink());
  // Under the page title: the dates of the period shown, the current week when the page opens.
  const dates = el('p', { class: 'page-dates' });
  const wide = el('div', { class: 'admin-wide stack' });
  main.append(narrow, dates, wide);
  const showDates = (o) => { dates.textContent = periodDates(o); };

  let loaded = false;
  let shownId = null;
  const details = el('div', { class: 'stack' });

  const showUser = async (id) => {
    shownId = id;
    if (!id) {
      details.replaceChildren(stateCard('plain', 'יש לבחור מתאמן'));
      return;
    }
    details.replaceChildren(loadingIndicator());
    const [user, progress] = await Promise.all([
      callAsk('admin_get_user', { user_id: id }),
      callAsk('admin_get_progress', { user_id: id }),
    ]);
    if (shownId !== id) return; // another user was chosen meanwhile
    if (!user.ok) {
      details.replaceChildren(user.error.code === 'not_found' ? stateCard('error', 'המתאמן לא נמצא.') : fatalCard(user.error.code));
      return;
    }
    // A user without a profile or a plan has no progress; that is shown as an empty state, not an error.
    if (!progress.ok && progress.error.code !== 'profile_missing') {
      details.replaceChildren(fatalCard(progress.error.code));
      return;
    }
    renderUser(details, user.data, progress.ok ? progress.data : null);
  };

  // The overview, again on every filter change. An answer that comes after a newer request is dropped.
  const results = el('div', { class: 'stack' });
  let filters = {
    period: CURRENT_WEEK, sex: 'all', goal: 'all', age_group: 'all',
  };
  let request = 0;
  const loadOverview = async (openUser) => {
    const mine = ++request;
    results.replaceChildren(loadingIndicator());
    const res = await callAsk('admin_overview', filters);
    if (mine !== request) return null;
    if (!res.ok) {
      results.replaceChildren(fatalCard(res.error.code));
      return res;
    }
    renderOverview(results, res.data, openUser);
    showDates(res.data);
    return res;
  };

  const load = async () => {
    if (loaded || NARROW.matches) return;
    loaded = true;
    wide.replaceChildren(loadingIndicator());
    const [res, overview, l] = await Promise.all([
      callAsk('admin_list_users'), callAsk('admin_overview', filters), getLists(),
    ]);
    lists = l;
    if (!res.ok || !overview.ok) {
      const code = res.ok ? overview.error.code : res.error.code;
      wide.replaceChildren(code === 'forbidden'
        ? el('div', { class: 'stack' }, stateCard('error', errorMessage('forbidden')), dailyLink())
        : fatalCard(code));
      return;
    }
    // The dashboard is used on a computer only: its lists open like a computer's (M10).
    const select = selectField({
      native: true,
      label: 'בחירת מתאמן',
      emptyLabel: 'בחירת מתאמן',
      value: '',
      options: res.data.map((u) => ({
        code: u.user_id, label: u.has_profile ? who(u.name, u.email) : `${u.email} (עוד לא מילא נתונים)`,
      })),
      onChange: showUser,
    });
    select.classList.add('admin-select');

    const overviewPanel = el('div', {
      id: 'admin-panel-overview', role: 'tabpanel', 'aria-labelledby': 'admin-tab-overview', class: 'stack',
    });
    const userPanel = el('div', {
      id: 'admin-panel-user', role: 'tabpanel', 'aria-labelledby': 'admin-tab-user', class: 'stack', hidden: true,
    }, select, el('p', { class: 'small muted' }, `${res.data.length} מתאמנים. המסך לקריאה בלבד.`), details);
    const tabs = tabBar((code) => {
      tabs.select(code);
      overviewPanel.hidden = code !== 'overview';
      userPanel.hidden = code !== 'user';
    });
    // From the attention list: the user tab, with that user chosen.
    const openUser = (id) => {
      tabs.select('user');
      overviewPanel.hidden = true;
      userPanel.hidden = false;
      select.querySelector('select').value = id;
      showUser(id);
      userPanel.scrollIntoView({ block: 'start' });
    };
    const bar = filterBar(overview.data, filters, (key, value) => {
      filters = { ...filters, [key]: value };
      loadOverview(openUser);
    });
    overviewPanel.append(bar, results);
    renderOverview(results, overview.data, openUser);
    showDates(overview.data);
    wide.replaceChildren(tabs.bar, overviewPanel, userPanel);
    showUser('');
  };

  // Widening the window later loads the data then.
  NARROW.addEventListener('change', load);
  await load();
}

start();
