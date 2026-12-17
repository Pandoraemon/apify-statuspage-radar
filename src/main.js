import { Actor, log } from 'apify';
import { monitorVendorFleet } from './lib/monitor.js';
import { chargeStatusCheck } from './lib/billing.js';

await Actor.init();

try {
  const input = (await Actor.getInput()) || {};
  const targets = Array.isArray(input.targets) ? input.targets : [];

  if (targets.length === 0) {
    throw new Error('Input "targets" must be a non-empty array of vendor domains or status page URLs.');
  }

  const env = Actor.getEnv();
  const runId = env.actorRunId || `run_${Date.now()}`;
  let chargedCount = 0;

  log.info(`Checking live status & 30-day reliability for ${targets.length} SaaS vendor(s)...`);

  const { summary } = await monitorVendorFleet(targets, {
    include30DayHistory: input.include30DayHistory !== false,
    includeUpcomingMaintenance: input.includeUpcomingMaintenance !== false,
    onlyWithIncidents: Boolean(input.onlyWithIncidents),
    maxConcurrency: input.maxConcurrency || 8,
    timeoutMs: input.timeoutMs || 8000,
    onResult: async (record, meta) => {
      if (!meta || !meta.skipPush) {
        const { billable, ...datasetRecord } = record;
        await Actor.pushData(datasetRecord);
      }

      if (meta && meta.bill) {
        try {
          const chargeRes = await chargeStatusCheck(Actor, record.domain, runId);
          if (chargeRes.charged) chargedCount += 1;
          if (chargeRes.limitReached) {
            log.warning('User max charge limit reached — stopping remaining checks cleanly.');
            return { stop: true };
          }
        } catch (chargeErr) {
          log.warning(`Charge call warning for ${record.domain}: ${chargeErr.message}`);
        }
      }
      return { stop: false };
    }
  });

  const finalSummary = { ...summary, chargedCount };
  await Actor.setValue('SUMMARY', finalSummary);
  log.info('Status monitoring run completed.', finalSummary);
  await Actor.exit();
} catch (err) {
  log.exception(err, 'Status monitoring run failed');
  await Actor.fail(err && err.message ? err.message : String(err));
}
