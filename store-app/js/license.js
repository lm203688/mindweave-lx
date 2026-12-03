/* MindWeave — Store edition license flow.
   The Microsoft Store edition is sold as a fully-unlocked build ($9.09 in-app,
   collected by Microsoft). There is no Paddle checkout and no license server:
   every user is Pro from the moment the app opens. Keep the same exported
   signatures so app.js imports are unchanged. */

const KEY = 'mw_pro_key';

export function isPro() { return true; }
export function setPro() { /* always Pro — no state to set */ }
export function clearPro() { /* always Pro — no state to clear */ }

/** Store edition always validates (there is no license server). */
export async function verifyLicense(key) {
  return { valid: true, plan: 'lifetime', billing: 'lifetime' };
}

/** Store edition has no external checkout. */
export function openCheckout() { return { ok: true }; }

export function proActive() { return true; }
