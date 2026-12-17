/**
 * Fair, idempotent Pay-Per-Event (PPE) billing helper for `status-checked`.
 */

export const EVENT_STATUS_CHECKED = 'status-checked';

export async function chargeStatusCheck(actorApi, vendorKey, runId = 'local') {
  if (!actorApi || typeof actorApi.charge !== 'function') {
    return { charged: false, reason: 'no_actor_charge_api' };
  }

  const idempotencyKey = `${runId}:${vendorKey}`;
  const res = await actorApi.charge({
    eventName: EVENT_STATUS_CHECKED,
    count: 1,
    idempotencyKey
  });

  return {
    charged: true,
    eventName: EVENT_STATUS_CHECKED,
    idempotencyKey,
    limitReached: Boolean(res && res.eventChargeLimitReached)
  };
}
