// Full charts with Chart.js 4.5.1 (M8). Every chart has a table next to it, so the canvas is hidden from screen
// readers. Time runs left to right (product owner decision in M6). Without Chart.js (the CDN failed), the weight
// chart falls back to the basic SVG one and the calorie charts are left out: the tables still carry the data.
import { weightChart as basicWeightChart } from './chart-basic.js';
import { el, formatDate } from './ui.js';

const COLORS = {
  sage: '#477568', mint: '#A8D5BA', charcoal: '#27332F', grid: '#E6E6E6', coral: '#E98B73',
};

export const hasCharts = () => typeof window.Chart === 'function';

const shortDate = (d) => formatDate(d).split('.').slice(0, 2).join('.');

function canvasBox(build, note) {
  const canvas = el('canvas', { 'aria-hidden': 'true' });
  const box = el('div', { class: 'chart chart-full' }, canvas);
  // Drawn after the box is in the page, so Chart.js can measure it.
  requestAnimationFrame(() => build(canvas));
  return note ? el('div', {}, box, el('p', { class: 'small muted' }, note)) : box;
}

const baseOptions = (yTitle) => ({
  responsive: true,
  maintainAspectRatio: false,
  animation: false,
  locale: 'he-IL',
  font: { family: 'Heebo' },
  plugins: {
    legend: { position: 'bottom', labels: { font: { family: 'Heebo' }, usePointStyle: true } },
    tooltip: { rtl: true, titleFont: { family: 'Heebo' }, bodyFont: { family: 'Heebo' } },
  },
  scales: {
    x: { grid: { display: false }, ticks: { font: { family: 'Heebo' } } },
    y: {
      grid: { color: COLORS.grid },
      ticks: { font: { family: 'Heebo' } },
      title: { display: true, text: yTitle, font: { family: 'Heebo' } },
    },
  },
});

export function weightChart(series) {
  if (!hasCharts()) return basicWeightChart(series);
  return canvasBox((canvas) => new window.Chart(canvas, {
    type: 'line',
    data: {
      labels: series.map((p) => shortDate(p.date)),
      datasets: [{
        label: 'משקל', data: series.map((p) => p.kg), borderColor: COLORS.sage, backgroundColor: COLORS.sage, pointRadius: 4, tension: 0.2,
      }],
    },
    options: { ...baseOptions('ק"ג'), plugins: { ...baseOptions().plugins, legend: { display: false } } },
  }));
}

// Calories eaten (bars) against TDEE (a dashed line): told apart by shape and the legend, not by color alone.
export function caloriesChart(series) {
  if (!hasCharts()) return null;
  return canvasBox((canvas) => new window.Chart(canvas, {
    data: {
      labels: series.map((p) => shortDate(p.date)),
      datasets: [
        {
          type: 'bar', label: 'נצרכו', data: series.map((p) => p.in), backgroundColor: COLORS.mint, borderColor: COLORS.sage, borderWidth: 1, order: 2,
        },
        {
          type: 'line', label: 'TDEE', data: series.map((p) => p.tdee), borderColor: COLORS.charcoal, borderDash: [6, 4], pointStyle: 'rectRot', pointRadius: 4, order: 1,
        },
      ],
    },
    options: baseOptions('קלוריות'),
  }));
}

// Workouts done against planned, per cycle (admin, M9). Planned is an outlined bar and done a filled one, so they
// differ by shape and the legend, not by color alone. A cycle that is not 7 days long has no planned bar.
export function workoutsChart(rows) {
  if (!hasCharts()) return null;
  return canvasBox((canvas) => new window.Chart(canvas, {
    type: 'bar',
    data: {
      labels: rows.map((r) => shortDate(r.cycle_start)),
      datasets: [
        {
          label: 'מתוכנן', data: rows.map((r) => r.workouts.planned), backgroundColor: '#FFFFFF', borderColor: COLORS.sage, borderWidth: 2,
        },
        {
          label: 'בוצע', data: rows.map((r) => r.workouts.done), backgroundColor: COLORS.sage, borderColor: COLORS.sage, borderWidth: 2,
        },
      ],
    },
    options: {
      ...baseOptions('אימונים'),
      scales: { ...baseOptions('אימונים').scales, y: { ...baseOptions('אימונים').scales.y, beginAtZero: true, ticks: { precision: 0, font: { family: 'Heebo' } } } },
    },
  }));
}

// Admin overview (M9): one bar group per week. An outlined bar and a filled one differ by shape and the legend;
// a target is a dashed line with its value in the legend. Not color alone.
export function weeklyChart({
  weeks, bars, yTitle, target = null, max,
}) {
  if (!hasCharts()) return null;
  const datasets = bars.map((b) => ({
    type: 'bar', label: b.label, data: b.data, backgroundColor: b.outlined ? '#FFFFFF' : COLORS.sage, borderColor: COLORS.sage, borderWidth: 2, order: 2,
  }));
  if (target !== null) {
    datasets.push({
      type: 'line', label: `יעד: ${target}%`, data: weeks.map(() => target), borderColor: COLORS.charcoal, borderDash: [6, 4], pointRadius: 0, order: 1,
    });
  }
  const base = baseOptions(yTitle);
  return canvasBox((canvas) => new window.Chart(canvas, {
    data: { labels: weeks.map(shortDate), datasets },
    options: {
      ...base,
      plugins: { ...base.plugins, legend: { ...base.plugins.legend, display: datasets.length > 1 } },
      scales: {
        ...base.scales,
        y: {
          ...base.scales.y, beginAtZero: true, max, ticks: { precision: 0, font: { family: 'Heebo' } },
        },
      },
    },
  }));
}

// Admin overview (M9): one goal's trainees by status, as a ring. The numbers are also in words beside it.
export const GOAL_COLORS = { reached: COLORS.sage, on_way: COLORS.mint, not_reached: COLORS.grid };
export function goalChart(parts) {
  if (!hasCharts()) return null;
  const canvas = el('canvas', { 'aria-hidden': 'true' });
  const box = el('div', { class: 'chart chart-ring' }, canvas);
  requestAnimationFrame(() => new window.Chart(canvas, {
    type: 'doughnut',
    data: {
      labels: parts.map((p) => p.label),
      datasets: [{
        data: parts.map((p) => p.value), backgroundColor: parts.map((p) => GOAL_COLORS[p.key]), borderColor: '#FFFFFF', borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      cutout: '62%',
      plugins: { legend: { display: false }, tooltip: { rtl: true, bodyFont: { family: 'Heebo' } } },
    },
  }));
  return box;
}

// The daily balance: above zero is a surplus, below is a deficit. The sign is on the axis, not only in the color.
export function balanceChart(series) {
  if (!hasCharts()) return null;
  return canvasBox((canvas) => new window.Chart(canvas, {
    type: 'bar',
    data: {
      labels: series.map((p) => shortDate(p.date)),
      datasets: [{
        label: 'מאזן', data: series.map((p) => p.balance), backgroundColor: COLORS.sage,
      }],
    },
    options: { ...baseOptions('מאזן קלוריות'), plugins: { ...baseOptions().plugins, legend: { display: false } } },
  }), 'מעל 0: עודף. מתחת ל-0: גרעון.');
}
