import { deduplicateTargets, buildCandidateEndpoints } from './resolver.js';
import {
  parseStatuspageV2Summary,
  parseStripeCurrent,
  parseSlackCurrent,
  analyzeIncidentHistory,
  computeReliabilityScore
} from './parsers.js';

const USER_AGENT = 'StatuspageIncidentRadar/1.0 (+https://apify.com/store)';

async function fetchJson(fetchFn, url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchFn(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json'
      }
    });
    if (!resp.ok) return { ok: false, status: resp.status, data: null };
    const text = await resp.text();
    return { ok: true, status: resp.status, url: resp.url || url, data: JSON.parse(text) };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err && err.name === 'AbortError' ? 'timeout' : (err && err.message) || 'network_error'
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkSingleVendorStatus(targetInfo, options = {}) {
  const fetchFn = options.fetchFn || globalThis.fetch;
  const timeoutMs = options.timeoutMs || 8000;
  const include30DayHistory = options.include30DayHistory !== false;
  const includeUpcomingMaintenance = options.includeUpcomingMaintenance !== false;
  const nowMs = options.nowMs || Date.now();

  const candidates = buildCandidateEndpoints(targetInfo);

  let matchedSummary = null;
  let matchedOrigin = null;

  for (const cand of candidates) {
    if (cand.format === 'slack') {
      const res = await fetchJson(fetchFn, `${cand.origin}/api/v2.0.0/current`, timeoutMs);
      if (res.ok && res.data) {
        const parsed = parseSlackCurrent(res.data, cand.origin);
        if (parsed) {
          matchedSummary = parsed;
          matchedOrigin = cand.origin;
          break;
        }
      }
    } else if (cand.format === 'stripe') {
      const res = await fetchJson(fetchFn, `${cand.origin}/current`, timeoutMs);
      if (res.ok && res.data) {
        const parsed = parseStripeCurrent(res.data, cand.origin);
        if (parsed) {
          matchedSummary = parsed;
          matchedOrigin = cand.origin;
          break;
        }
      }
    } else {
      const res = await fetchJson(fetchFn, `${cand.origin}/api/v2/summary.json`, timeoutMs);
      if (res.ok && res.data) {
        const parsed = parseStatuspageV2Summary(res.data, cand.origin);
        if (parsed) {
          matchedSummary = parsed;
          matchedOrigin = cand.origin;
          break;
        }
      }
    }
  }

  if (!matchedSummary) {
    return {
      vendor: targetInfo.domain,
      domain: targetInfo.domain,
      operationalStatus: 'unreachable',
      hasActiveIncident: false,
      billable: false,
      error: 'No supported public Statuspage/Instatus/Stripe/Slack JSON status API detected.',
      checkedAt: new Date(nowMs).toISOString()
    };
  }

  // Optional 30-day incident history + upcoming maintenance enrichment (for Statuspage v2 feeds)
  let history = {
    historyAvailable: false,
    incidentsLast7Days: null,
    incidentsLast30Days: null,
    majorIncidentsLast30Days: null,
    resolvedSampleCount30d: 0,
    avgMttrMinutes30d: null
  };

  if (matchedSummary.providerFormat === 'statuspage_v2' && matchedOrigin) {
    const [incRes, maintRes] = await Promise.all([
      include30DayHistory ? fetchJson(fetchFn, `${matchedOrigin}/api/v2/incidents.json`, timeoutMs) : Promise.resolve(null),
      includeUpcomingMaintenance && matchedSummary.upcomingMaintenanceCount === 0
        ? fetchJson(fetchFn, `${matchedOrigin}/api/v2/scheduled-maintenances/upcoming.json`, Math.min(timeoutMs, 5000))
        : Promise.resolve(null)
    ]);

    if (incRes && incRes.ok && incRes.data) {
      history = analyzeIncidentHistory(incRes.data, nowMs);
    }

    if (maintRes && maintRes.ok && maintRes.data && Array.isArray(maintRes.data.scheduled_maintenances)) {
      const up = maintRes.data.scheduled_maintenances;
      matchedSummary.upcomingMaintenanceCount = up.length;
      if (up[0]) {
        matchedSummary.nextMaintenance = {
          id: up[0].id || null,
          name: up[0].name || 'Scheduled Maintenance',
          status: up[0].status || 'scheduled',
          scheduledFor: up[0].scheduled_for || null,
          scheduledUntil: up[0].scheduled_until || null,
          url: up[0].shortlink || matchedSummary.statusPageUrl
        };
      }
    }
  }

  const { reliabilityScore, reliabilityGrade } = computeReliabilityScore({
    operationalStatus: matchedSummary.operationalStatus,
    hasActiveIncident: matchedSummary.hasActiveIncident,
    history: history.historyAvailable ? history : null
  });

  const vendorLabel = matchedSummary.vendorName || targetInfo.domain;
  const mttrPart =
    typeof history.avgMttrMinutes30d === 'number' ? `Avg MTTR: ${history.avgMttrMinutes30d}m.` : '';
  const histPart = history.historyAvailable
    ? `30d incidents: ${history.incidentsLast30Days} (${history.majorIncidentsLast30Days} major). ${mttrPart}`
    : 'Live check only.';
  const alertSummary = matchedSummary.hasActiveIncident
    ? `ALERT: ${vendorLabel} is ${matchedSummary.operationalStatus} (${matchedSummary.activeIncidentCount} active incident(s)). ${histPart}`.trim()
    : `OK: ${vendorLabel} operational (${reliabilityGrade}, ${reliabilityScore}/100). ${histPart}`.trim();

  return {
    vendor: vendorLabel,
    domain: targetInfo.domain,
    billable: true,
    providerFormat: matchedSummary.providerFormat,
    statusPageUrl: matchedSummary.statusPageUrl,
    operationalStatus: matchedSummary.operationalStatus,
    statusIndicator: matchedSummary.statusIndicator,
    statusDescription: matchedSummary.statusDescription,
    hasActiveIncident: matchedSummary.hasActiveIncident,
    activeIncidentCount: matchedSummary.activeIncidentCount,
    activeIncidents: matchedSummary.activeIncidents,
    totalComponents: matchedSummary.totalComponents,
    degradedComponents: matchedSummary.degradedComponents,
    incidentsLast7Days: history.incidentsLast7Days,
    incidentsLast30Days: history.incidentsLast30Days,
    majorIncidentsLast30Days: history.majorIncidentsLast30Days,
    avgMttrMinutes30d: history.avgMttrMinutes30d,
    reliabilityScore,
    reliabilityGrade,
    upcomingMaintenanceCount: matchedSummary.upcomingMaintenanceCount,
    nextMaintenance: matchedSummary.nextMaintenance,
    alertSummary,
    pageUpdatedAt: matchedSummary.pageUpdatedAt,
    checkedAt: new Date(nowMs).toISOString()
  };
}

export async function monitorVendorFleet(rawTargets, options = {}) {
  const { validTargets, invalidEntries } = deduplicateTargets(rawTargets);
  const concurrency = Math.max(1, Math.min(20, Number(options.maxConcurrency) || 8));
  const onlyWithIncidents = Boolean(options.onlyWithIncidents);
  const onResult = typeof options.onResult === 'function' ? options.onResult : null;

  const allChecked = [];
  const emitted = [];
  let cursor = 0;
  let stopEarly = false;

  async function worker() {
    while (!stopEarly) {
      const idx = cursor++;
      if (idx >= validTargets.length) break;
      const item = await checkSingleVendorStatus(validTargets[idx], options);
      allChecked.push(item);

      const shouldEmit = !onlyWithIncidents || item.hasActiveIncident || item.operationalStatus !== 'operational';
      if (shouldEmit) {
        emitted.push(item);
        if (onResult) {
          const sig = await onResult(item, { bill: item.billable });
          if (sig && sig.stop) stopEarly = true;
        }
      } else if (item.billable && onResult) {
        // Charge even when filtered out by onlyWithIncidents, without pushing noise to dataset
        const sig = await onResult(item, { bill: true, skipPush: true });
        if (sig && sig.stop) stopEarly = true;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, validTargets.length || 1) }, () => worker()));

  for (const bad of invalidEntries) {
    const rec = {
      vendor: String(bad.input || ''),
      domain: String(bad.input || ''),
      operationalStatus: 'invalid_target',
      hasActiveIncident: false,
      billable: false,
      error: bad.reason,
      checkedAt: new Date().toISOString()
    };
    allChecked.push(rec);
    if (!onlyWithIncidents) {
      emitted.push(rec);
      if (onResult) await onResult(rec, { bill: false });
    }
  }

  const monitored = allChecked.filter((r) => r.billable);
  const withActiveIncidents = monitored.filter((r) => r.hasActiveIncident);

  return {
    results: emitted,
    allChecked,
    summary: {
      totalRequested: Array.isArray(rawTargets) ? rawTargets.length : 0,
      monitoredCount: monitored.length,
      activeOutageVendors: withActiveIncidents.map((r) => r.vendor),
      activeOutageCount: withActiveIncidents.length,
      unreachableCount: allChecked.filter((r) => r.operationalStatus === 'unreachable').length,
      invalidCount: invalidEntries.length,
      generatedAt: new Date().toISOString()
    }
  };
}
