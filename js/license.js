/* MindWeave — Paddle license flow (client side).
   Buyout ($9 one-time) + /verify activation against the shared snapmark-license
   Worker. Zero credentials here; the Worker env PLAN_MINDWEAVE_LIFETIME_PRICE
   and the Paddle priceId are set by the user (see worker_patch note in README). */

// Shared license service (same Worker as D1/D2/E1/E3/D5). The `mw` branch +
// PLAN_MINDWEAVE_LIFETIME_PRICE env are already deployed on the live Worker.
const VERIFY_ENDPOINT = 'https://snapmark-license.463102527.workers.dev/verify';
// Paddle product MindWeave Pro (pro_01m8txtzbp4b2yeddqx3x6d6qf) — $9 one-time buyout.
const BUYOUT_LINK = 'https://snapmark-t3-checkout.pages.dev/pay?priceId=pri_01m8tysd2g83ey17zfynkd4hsj';

const KEY = 'mw_pro_key';

export function isPro() { return Boolean(localStorage.getItem(KEY)); }
export function setPro(key) { localStorage.setItem(KEY, key.trim()); }
export function clearPro() { localStorage.removeItem(KEY); }

/** Verify a MindWeave Pro license key via the shared Worker /verify. */
export async function verifyLicense(key) {
  const license = (key || '').trim();
  if (!license) return { valid: false, error: 'Enter a license key.' };
  try {
    const res = await fetch(VERIFY_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ license })
    });
    const data = await res.json();
    if (data.valid) { setPro(license); return { valid: true, plan: data.plan, billing: data.billing }; }
    return { valid: false, error: data.error || 'Invalid or expired license.' };
  } catch (e) {
    return { valid: false, error: 'Could not reach the license service: ' + (e.message || e) };
  }
}

/** Open the Paddle checkout (out-of-band buyout link). */
export function openCheckout() {
  window.open(BUYOUT_LINK, '_blank', 'noopener');
  return { ok: true };
}

export function proActive() { return isPro(); }
