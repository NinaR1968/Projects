// The one way to reach the server.
import { currentSession } from './auth.js';

// POST to a function with the user's token. Always resolves to { ok, data } or { ok: false, error }.
async function post(path, body) {
  try {
    const session = await currentSession();
    const res = await fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch {
    return { ok: false, error: { code: 'server_error', fields: {} } };
  }
}

export const callAsk = (action, params = {}) => post('/api/ask', { ...params, action });

// Deletes the signed-in user and all their rows (ARCHITECTURE 4.7).
export const deleteAccount = () => post('/api/delete-account', {});
