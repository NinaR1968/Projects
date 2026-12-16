// The single function: POST /api/ask. Actions are listed in ARCHITECTURE 7.2.
import lists from '../data/lists.json' with { type: 'json' };
import { ageOn } from '../shared/calc.js';
import { todayIL } from '../shared/dates.js';
import { ADMIN_ACTIONS } from '../lib/admin.js';
import { getUserId } from '../lib/auth.js';
import { AUTOMATION_ACTIONS, automationAllowed } from '../lib/automation.js';
import { closeCycle, generatePlan } from '../lib/cycle.js';
import { getDaily, saveDaily } from '../lib/daily.js';
import { cleanProfile } from '../lib/fields.js';
import { ApiError, sendError, sendOk } from '../lib/http.js';
import { getProgress, getReport, saveFeedback } from '../lib/report.js';
import {
  getProfile, getRole, insertProfile, listCycles, updateProfile,
} from '../lib/store.js';
import { swapMeal } from '../lib/swap.js';

const MAX_BODY_BYTES = 10 * 1024;

const withAge = (profile) => (profile ? { ...profile, age: ageOn(profile.birth_date, todayIL()) } : null);

// is_admin only decides whether the menu shows "דשבורד מנהל" (ADR-19). The role itself never leaves the server,
// and every admin action checks it again.
async function getProfileAction(userId) {
  const [profile, role] = await Promise.all([getProfile(userId), getRole(userId)]);
  return profile ? { ...withAge(profile), is_admin: role === 'admin' } : null;
}

async function saveProfile(userId, body) {
  const today = todayIL();
  const { profile, fields } = cleanProfile(body, lists, today);
  if (fields) throw new ApiError(400, 'invalid_fields', fields);

  // baseline is written once, on the first save only.
  const existing = await getProfile(userId);
  const baseline = {
    weight_kg: profile.weight_kg,
    waist_cm: profile.waist_cm,
    arm_cm: profile.arm_cm,
    leg_cm: profile.leg_cm,
    goal: profile.goal,
    date: today,
  };
  const inserted = !existing && await insertProfile(userId, profile, baseline);
  if (!inserted) await updateProfile(userId, profile);
  return withAge(await getProfile(userId));
}

const ACTIONS = {
  get_profile: getProfileAction,
  save_profile: saveProfile,
  get_cycles: (userId) => listCycles(userId),
  generate_plan: generatePlan,
  get_daily: getDaily,
  save_daily: saveDaily,
  get_report: getReport,
  get_progress: getProgress,
  save_feedback: saveFeedback,
  close_cycle: closeCycle,
  swap_meal: swapMeal,
  ...ADMIN_ACTIONS,
};

function readBody(req) {
  try {
    const body = req.body;
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return sendError(res, 405, 'method_not_allowed');
    if (Number(req.headers['content-length']) > MAX_BODY_BYTES) return sendError(res, 413, 'too_large');

    // n8n (M8, ADR-14): a secret header instead of a user token, and only the automation actions.
    const secret = req.headers['x-automation-secret'];
    if (secret !== undefined) {
      if (!automationAllowed(secret)) return sendError(res, 401, 'unauthorized');
      const body = readBody(req);
      const auto = body && Object.hasOwn(AUTOMATION_ACTIONS, body.action) ? AUTOMATION_ACTIONS[body.action] : null;
      if (!auto) return sendError(res, 400, 'bad_request');
      return sendOk(res, await auto(body));
    }

    const userId = await getUserId(req);
    if (!userId) return sendError(res, 401, 'unauthorized');

    const body = readBody(req);
    const run = body && Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
    if (!run) return sendError(res, 400, 'bad_request');

    return sendOk(res, await run(userId, body));
  } catch (err) {
    if (err instanceof ApiError) return sendError(res, err.status, err.code, err.fields);
    console.error('ask failed:', err?.code ?? err?.name ?? 'unknown');
    return sendError(res, 500, 'server_error');
  }
}
