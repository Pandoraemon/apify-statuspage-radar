import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { normalizeTarget, buildCandidateEndpoints } from '../src/lib/resolver.js';
import {
  parseStatuspageV2Summary,
  parseStripeCurrent,
  parseSlackCurrent,
  analyzeIncidentHistory,
  computeReliabilityScore
} from '../src/lib/parsers.js';
import { monitorVendorFleet } from '../src/lib/monitor.js';
import { chargeStatusCheck } from '../src/lib/billing.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function jsonRes(body, ok = true, status = 200) {
  return {
    ok,
    status,
    url: '',
    text: async () => JSON.stringify(body)
  };
}

describe('Target Resolver & SSRF Protection', () => {
  it('resolves curated odd-domain SaaS status portals and blocks private IPs', () => {
    const gh = normalizeTarget('https://github.com');
    assert.equal(gh.valid, true);
    const cands = buildCandidateEndpoints(gh);
    assert.equal(cands[0].origin, 'https://www.githubstatus.com');

    for (const bad of ['localhost', '127.0.0.1', '169.254.169.254', '10.0.0.2', 'internal.local']) {
      assert.equal(normalizeTarget(bad).valid, false);
    }
  });
});

describe('Multi-Provider Parsers, 30-Day MTTR & Reliability Scoring', () => {
  it('parses Statuspage v2 summary, degraded components, active incidents, and MTTR', () => {
    const nowMs = Date.parse('2026-12-17T06:00:00Z');
    const summary = parseStatuspageV2Summary(
      {
        page: { name: 'Acme Cloud', url: 'https://status.acme.com', updated_at: '2026-12-17T05:55:00Z' },
        status: { indicator: 'minor', description: 'Partially Degraded Service' },
        components: [
          { name: 'API', status: 'degraded_performance', group: false },
          { name: 'Docs', status: 'operational', group: false }
        ],
        incidents: [
          {
            id: 'inc1',
            name: 'Elevated API Latency',
            impact: 'minor',
            status: 'monitoring',
            started_at: '2026-12-17T05:00:00Z',
            incident_updates: [{ body: 'Mitigation deployed.' }]
          }
        ],
        scheduled_maintenances: []
      },
      'https://status.acme.com'
    );

    assert.equal(summary.operationalStatus, 'degraded');
    assert.equal(summary.hasActiveIncident, true);
    assert.deepEqual(summary.degradedComponents, ['API (degraded_performance)']);

    const hist = analyzeIncidentHistory(
      {
        incidents: [
          {
            impact: 'minor',
            created_at: '2026-12-15T10:00:00Z',
            resolved_at: '2026-12-15T10:30:00Z' // 30m
          },
          {
            impact: 'major',
            created_at: '2026-12-01T10:00:00Z',
            resolved_at: '2026-12-01T11:30:00Z' // 90m
          },
          {
            impact: 'critical',
            created_at: '2026-10-01T10:00:00Z', // > 30 days ago (ignored)
            resolved_at: '2026-10-01T15:00:00Z'
          }
        ]
      },
      nowMs
    );

    assert.equal(hist.incidentsLast7Days, 1);
    assert.equal(hist.incidentsLast30Days, 2);
    assert.equal(hist.majorIncidentsLast30Days, 1);
    assert.equal(hist.avgMttrMinutes30d, 60);

    const score = computeReliabilityScore({
      operationalStatus: summary.operationalStatus,
      hasActiveIncident: true,
      history: hist
    });
    assert.ok(score.reliabilityScore < 85 && score.reliabilityScore > 60);
  });

  it('parses Stripe /current and Slack v2.0.0 active incident formats', () => {
    const stripe = parseStripeCurrent(
      { largestatus: 'up', message: 'All systems up', statuses: { api: 'up', checkout: 'up' } },
      'https://status.stripe.com'
    );
    assert.equal(stripe.operationalStatus, 'operational');
    assert.equal(stripe.hasActiveIncident, false);

    const slack = parseSlackCurrent(
      {
        status: 'active',
        active_incidents: [
          {
            id: 42,
            title: 'Messaging delays',
            type: 'incident',
            status: 'active',
            services: ['Messaging'],
            notes: [{ body: 'Investigating.' }]
          }
        ]
      },
      'https://status.slack.com'
    );
    assert.equal(slack.hasActiveIncident, true);
    assert.equal(slack.operationalStatus, 'degraded');
    assert.deepEqual(slack.degradedComponents, ['Messaging']);
  });
});

describe('Batch Fleet Monitoring, onlyWithIncidents Filter & Fair PPE Charging', () => {
  it('filters noise while charging only reachable vendors and validates all .actor JSON schemas', async () => {
    const mockFetch = async (url) => {
      if (url === 'https://status.openai.com/api/v2/summary.json') {
        return jsonRes({
          page: { name: 'OpenAI', url: 'https://status.openai.com' },
          status: { indicator: 'none', description: 'All Systems Operational' },
          components: [{ name: 'API', status: 'operational', group: false }],
          incidents: []
        });
      }
      if (url === 'https://status.openai.com/api/v2/incidents.json') {
        return jsonRes({ incidents: [] });
      }
      if (url === 'https://status.slack.com/api/v2.0.0/current') {
        return jsonRes({
          status: 'active',
          active_incidents: [{ id: 1, title: 'Search degraded', type: 'incident', services: ['Search'] }]
        });
      }
      throw new Error('ENOTFOUND');
    };

    const charges = [];
    const mockActor = {
      charge: async (opts) => {
        charges.push(opts);
        return { eventChargeLimitReached: false };
      }
    };

    const { results, summary } = await monitorVendorFleet(['openai.com', 'slack.com', 'dead.invalid', '127.0.0.1'], {
      fetchFn: mockFetch,
      onlyWithIncidents: true,
      onResult: async (rec, meta) => {
        if (meta && meta.bill) {
          await chargeStatusCheck(mockActor, rec.domain, 'run_fleet_1');
        }
      }
    });

    assert.equal(summary.monitoredCount, 2);
    assert.equal(summary.activeOutageCount, 1);
    assert.equal(charges.length, 2, 'Should bill OpenAI + Slack, never dead.invalid or 127.0.0.1');
    assert.equal(charges[0].eventName, 'status-checked');
    // Only Slack + dead.invalid emitted (OpenAI was operational so skipped in output when onlyWithIncidents=true)
    assert.ok(results.some((r) => r.domain === 'slack.com'));
    assert.ok(!results.some((r) => r.domain === 'openai.com'));

    // Schema integrity check
    const actorJson = JSON.parse(fs.readFileSync(path.join(ROOT, '.actor', 'actor.json'), 'utf8'));
    assert.equal(actorJson.name, 'statuspage-incident-radar');
    assert.equal(actorJson.actorSpecification, 1);
    assert.ok(fs.existsSync(path.join(ROOT, '.actor', actorJson.input)));
    assert.ok(fs.existsSync(path.join(ROOT, '.actor', actorJson.output)));
    assert.ok(fs.existsSync(path.join(ROOT, '.actor', actorJson.storages.dataset)));
  });
});
