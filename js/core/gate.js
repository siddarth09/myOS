/** The Offer Gate. Must agree with the SQL function public.gate_open(); both are tested on the same fixtures. */

/**
 * @param {{ offers?: object[], settings?: { manual_unlock?: boolean } | null }} state
 * @returns {boolean}
 */
export function gateOpen({ offers, settings } = {}) {
  if (settings?.manual_unlock === true && !settings.deleted_at) return true;
  return (offers ?? []).some((o) => Boolean(o.confirmed_at) && !o.revoked_at && !o.deleted_at);
}

/** A goal with no row yet counts as gated, so nothing opens early while data is still loading. */
export function isUnlocked(goalKey, { goals, offers, settings } = {}) {
  const goal = (goals ?? []).find((g) => g.key === goalKey && !g.deleted_at);
  return goal?.gated_by_offer === false || gateOpen({ offers, settings });
}
