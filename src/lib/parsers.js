/**
 * Multi-provider public Status Page JSON parsers, 7d/30d incident & MTTR analytics,
 * and composite Reliability Score (0–100) computation.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function indicatorToOperational(indicator, degradedCount, activeCount) {
  const ind = String(indicator || 'none').toLowerCase();
  if (ind === 'critical') return 'major_outage';
  if (ind === 'major') return 'partial_outage';
  if (ind === 'minor') return 'degraded';
  if (ind === 'maintenance') return 'maintenance';
  if (activeCount > 0 || degradedCount > 0) return 'degraded';
  return 'operational';
}

/**
 * Parse Atlassian Statuspage / Incident.io / Instatus `/api/v2/summary.json`
 */
export function parseStatuspageV2Summary(json, fallbackOrigin) {
  if (!json || typeof json !== 'object' || !json.status || typeof json.status.indicator !== 'string') {
    return null;
  }

  const page = json.page || {};
  const components = Array.isArray(json.components) ? json.components : [];
  const activeIncidentsRaw = Array.isArray(json.incidents) ? json.incidents : [];
  const maintRaw = Array.isArray(json.scheduled_maintenances) ? json.scheduled_maintenances : [];

  const degradedComponents = components
    .filter((c) => c && c.status && c.status !== 'operational' && !c.group)
    .map((c) => `${c.name} (${c.status})`);

  const activeIncidents = activeIncidentsRaw.map((inc) => {
    const updates = Array.isArray(inc.incident_updates) ? inc.incident_updates : [];
    const latest = updates[0];
    return {
      id: inc.id || null,
      name: inc.name || 'Unnamed Incident',
      impact: inc.impact || 'unknown',
      status: inc.status || 'investigating',
      startedAt: inc.started_at || inc.created_at || null,
      updatedAt: inc.updated_at || null,
      latestUpdate: latest && latest.body ? String(latest.body).slice(0, 280) : null,
      url: inc.shortlink || page.url || fallbackOrigin
    };
  });

  const upcomingMaintenances = maintRaw.map((m) => ({
    id: m.id || null,
    name: m.name || 'Scheduled Maintenance',
    status: m.status || 'scheduled',
    scheduledFor: m.scheduled_for || null,
    scheduledUntil: m.scheduled_until || null,
    url: m.shortlink || page.url || fallbackOrigin
  }));

  const statusIndicator = json.status.indicator.toLowerCase();
  const operationalStatus = indicatorToOperational(
    statusIndicator,
    degradedComponents.length,
    activeIncidents.length
  );

  return {
    providerFormat: 'statuspage_v2',
    vendorName: page.name || null,
    statusPageUrl: page.url || fallbackOrigin,
    statusIndicator,
    statusDescription: json.status.description || null,
    operationalStatus,
    hasActiveIncident: activeIncidents.length > 0 || (statusIndicator !== 'none' && statusIndicator !== 'maintenance'),
    activeIncidentCount: activeIncidents.length,
    activeIncidents,
    totalComponents: components.filter((c) => !c.group).length,
    degradedComponents,
    upcomingMaintenanceCount: upcomingMaintenances.length,
    nextMaintenance: upcomingMaintenances[0] || null,
    pageUpdatedAt: page.updated_at || null
  };
}

/**
 * Parse Stripe `/current` JSON status feed
 */
export function parseStripeCurrent(json, fallbackOrigin) {
  if (!json || typeof json !== 'object' || typeof json.largestatus !== 'string') {
    return null;
  }

  const rawState = json.largestatus.toLowerCase();
  const statuses = json.statuses && typeof json.statuses === 'object' ? json.statuses : {};
  const entries = Object.entries(statuses);
  const degradedComponents = entries
    .filter(([, state]) => String(state).toLowerCase() !== 'up')
    .map(([name, state]) => `${name} (${state})`);

  const statusIndicator =
    rawState === 'up' || rawState === 'ok'
      ? degradedComponents.length > 0
        ? 'minor'
        : 'none'
      : rawState === 'degraded'
        ? 'minor'
        : 'major';

  const operationalStatus = indicatorToOperational(statusIndicator, degradedComponents.length, degradedComponents.length);

  return {
    providerFormat: 'stripe_json',
    vendorName: 'Stripe',
    statusPageUrl: fallbackOrigin,
    statusIndicator,
    statusDescription: json.message || null,
    operationalStatus,
    hasActiveIncident: statusIndicator !== 'none',
    activeIncidentCount: degradedComponents.length > 0 ? 1 : 0,
    activeIncidents:
      degradedComponents.length > 0
        ? [
            {
              id: null,
              name: json.message || 'Stripe Service Degradation',
              impact: statusIndicator,
              status: 'investigating',
              startedAt: json.time || null,
              updatedAt: json.time || null,
              latestUpdate: `Affected services: ${degradedComponents.join(', ')}`,
              url: fallbackOrigin
            }
          ]
        : [],
    totalComponents: entries.length,
    degradedComponents,
    upcomingMaintenanceCount: 0,
    nextMaintenance: null,
    pageUpdatedAt: json.time || null
  };
}

/**
 * Parse Slack `/api/v2.0.0/current` JSON feed
 */
export function parseSlackCurrent(json, fallbackOrigin) {
  if (!json || typeof json !== 'object' || typeof json.status !== 'string') {
    return null;
  }

  const rawIncidents = Array.isArray(json.active_incidents) ? json.active_incidents : [];
  const activeIncidents = rawIncidents.map((inc) => {
    const notes = Array.isArray(inc.notes) ? inc.notes : [];
    const latest = notes[0];
    return {
      id: inc.id ? String(inc.id) : null,
      name: inc.title || 'Slack Incident',
      impact: inc.type === 'outage' ? 'major' : 'minor',
      status: inc.status || 'active',
      startedAt: inc.date_created || null,
      updatedAt: inc.date_updated || null,
      latestUpdate: latest && latest.body ? String(latest.body).slice(0, 280) : null,
      url: inc.url || fallbackOrigin
    };
  });

  const degradedComponents = Array.from(
    new Set(rawIncidents.flatMap((inc) => (Array.isArray(inc.services) ? inc.services : [])))
  );

  const hasOutage = rawIncidents.some((inc) => inc.type === 'outage');
  const statusIndicator =
    activeIncidents.length === 0 ? 'none' : hasOutage ? 'major' : 'minor';
  const operationalStatus = indicatorToOperational(statusIndicator, degradedComponents.length, activeIncidents.length);

  return {
    providerFormat: 'slack_v2',
    vendorName: 'Slack',
    statusPageUrl: fallbackOrigin,
    statusIndicator,
    statusDescription: activeIncidents.length === 0 ? 'Slack is up and running' : `${activeIncidents.length} active incident(s)`,
    operationalStatus,
    hasActiveIncident: activeIncidents.length > 0,
    activeIncidentCount: activeIncidents.length,
    activeIncidents,
    totalComponents: null,
    degradedComponents,
    upcomingMaintenanceCount: 0,
    nextMaintenance: null,
    pageUpdatedAt: json.date_updated || null
  };
}

/**
 * Analyze `/api/v2/incidents.json` for 7-day / 30-day frequency & Mean Time To Resolution (MTTR)
 */
export function analyzeIncidentHistory(incidentsJson, nowMs = Date.now()) {
  const list = Array.isArray(incidentsJson && incidentsJson.incidents) ? incidentsJson.incidents : [];
  const cutoff7d = nowMs - 7 * DAY_MS;
  const cutoff30d = nowMs - 30 * DAY_MS;

  let incidentsLast7Days = 0;
  let incidentsLast30Days = 0;
  let majorIncidentsLast30Days = 0;
  const resolutionDurationsMin = [];

  for (const inc of list) {
    if (!inc) continue;
    const createdMs = Date.parse(inc.started_at || inc.created_at || '');
    if (Number.isNaN(createdMs) || createdMs < cutoff30d) continue;

    incidentsLast30Days += 1;
    if (createdMs >= cutoff7d) incidentsLast7Days += 1;

    const impact = String(inc.impact || '').toLowerCase();
    if (impact === 'major' || impact === 'critical') {
      majorIncidentsLast30Days += 1;
    }

    const resolvedMs = Date.parse(inc.resolved_at || '');
    if (!Number.isNaN(resolvedMs) && resolvedMs >= createdMs) {
      const mins = (resolvedMs - createdMs) / 60000;
      if (mins <= 30 * 24 * 60) {
        resolutionDurationsMin.push(mins);
      }
    }
  }

  const avgMttrMinutes30d =
    resolutionDurationsMin.length > 0
      ? Math.round((resolutionDurationsMin.reduce((a, b) => a + b, 0) / resolutionDurationsMin.length) * 10) / 10
      : null;

  return {
    historyAvailable: list.length > 0,
    incidentsLast7Days,
    incidentsLast30Days,
    majorIncidentsLast30Days,
    resolvedSampleCount30d: resolutionDurationsMin.length,
    avgMttrMinutes30d
  };
}

/**
 * Compute deterministic 0–100 Reliability Score & A+ to F Grade
 */
export function computeReliabilityScore({ operationalStatus, hasActiveIncident, history }) {
  let score = 100;

  if (operationalStatus === 'major_outage') score -= 32;
  else if (operationalStatus === 'partial_outage') score -= 22;
  else if (operationalStatus === 'degraded') score -= 12;
  else if (hasActiveIncident) score -= 10;

  if (history) {
    const c30 = history.incidentsLast30Days || 0;
    if (c30 > 30) score -= 26;
    else if (c30 >= 16) score -= 20;
    else if (c30 >= 9) score -= 14;
    else if (c30 >= 4) score -= 9;
    else if (c30 >= 1) score -= 4;

    score -= Math.min(16, (history.majorIncidentsLast30Days || 0) * 4);

    if (typeof history.avgMttrMinutes30d === 'number') {
      if (history.avgMttrMinutes30d > 360) score -= 10;
      else if (history.avgMttrMinutes30d > 120) score -= 6;
      else if (history.avgMttrMinutes30d > 45) score -= 3;
    }
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  let grade = 'F';
  if (score >= 93) grade = 'A+';
  else if (score >= 85) grade = 'A';
  else if (score >= 74) grade = 'B';
  else if (score >= 60) grade = 'C';
  else if (score >= 45) grade = 'D';

  return { reliabilityScore: score, reliabilityGrade: grade };
}
