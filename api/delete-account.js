// POST /api/delete-account: deletes the signed-in user (ARCHITECTURE 4.7, ADR-10).
// The user comes only from the verified token, so no other user can be deleted.
// The three tables go with it through on delete cascade (supabase/schema.sql).
import { getUserId } from '../lib/auth.js';
import { sendError, sendOk } from '../lib/http.js';
import { db } from '../lib/supabase.js';

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return sendError(res, 405, 'method_not_allowed');
    const userId = await getUserId(req);
    if (!userId) return sendError(res, 401, 'unauthorized');
    const { error } = await db().auth.admin.deleteUser(userId);
    if (error) throw error;
    return sendOk(res, { deleted: true });
  } catch (err) {
    console.error('delete-account failed:', err?.code ?? err?.name ?? 'unknown');
    return sendError(res, 500, 'server_error');
  }
}
