// Shared by the admin overview on the server (lib/overview.js) and its page (js/pages/admin.js), M9.
// Age groups by the product owner (7.12.2026): 18–25, then 10 years up to 55, then 5 years up to 70.
export const AGE_GROUPS = [
  { code: '18-25', min: 18, max: 25 },
  { code: '26-35', min: 26, max: 35 },
  { code: '36-45', min: 36, max: 45 },
  { code: '46-55', min: 46, max: 55 },
  { code: '56-60', min: 56, max: 60 },
  { code: '61-65', min: 61, max: 65 },
  { code: '66-70', min: 66, max: 70 },
];

export const ageGroupOf = (age) => AGE_GROUPS.find((g) => age >= g.min && age <= g.max)?.code ?? null;

// The default period: the current week, Sunday to today (product owner, 8.12.2026). A past week is its
// Sunday, 'YYYY-MM-DD'; a month is 'YYYY-MM'.
export const CURRENT_WEEK = 'week';
// The current week and the three before it.
export const LAST_4_WEEKS = '4w';

// A goal metric with a target (PRD 6): at least this percent.
export const TARGET_PERCENT = 80;
