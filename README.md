# SaaS Status Page, Live Outage & 30-Day MTTR Monitor (MCP-Ready)

Monitor **real-time outages, degraded subsystems, upcoming scheduled maintenance, 7-day / 30-day incident frequency, and Mean Time To Resolution (MTTR)** across your critical SaaS & AI dependencies in a single sub-second run.

Works natively with **OpenAI, Anthropic (Claude), GitHub, Cloudflare, Stripe, Slack, Vercel, Linear, Supabase, Discord, Figma, Notion, Twilio, Datadog, Shopify**, and **any public Atlassian Statuspage / Instatus / Incident.io status portal**.

Zero browser overhead — 100% pure HTTP JSON API parsing for blazing speed and ultra-low compute cost. Built for **DevOps / SRE alerting, n8n / Make schedules, vendor SLA scorecards, and MCP AI Agents**.

---

## Key Features

* **Plain Domains or Status URLs**: Pass `["openai.com", "anthropic.com", "github.com", "stripe.com", "slack.com"]` — built-in smart discovery resolves 30+ non-standard status domains automatically (`githubstatus.com`, `cloudflarestatus.com`, `vercel-status.com`, `linearstatus.com`, `status.stripe.com`, `status.slack.com`).
* **Active Incident & Degraded Component Details**: Extracts exact impacted components, incident severity (`minor` / `major` / `critical`), latest official status update text, and incident shortlinks.
* **30-Day Reliability & MTTR Analytics**: Calculates 7-day & 30-day incident counts, major outage counts, average **Mean Time To Resolution (MTTR in minutes)**, and a deterministic **0–100 Reliability Score (`A+` to `F`)**.
* **Noise-Free Alerting Mode (`onlyWithIncidents`)**: Enable in scheduled n8n/Make runs to emit dataset records *only* when an upstream provider has an active outage or degraded component.
* **Upcoming Maintenance Radar**: Captures scheduled maintenance windows before they surprise your engineering team.

---

## Transparent Pay-Per-Event Pricing

* **`status-checked` (`$0.008` per vendor checked — with Store Discounts for Starter/Scale/Business plans!)**
* **Fair Billing**: Invalid inputs, private IPs, and unreachable targets are **never charged**.

---

## Example Output Record

```json
{
  "vendor": "OpenAI",
  "domain": "openai.com",
  "providerFormat": "statuspage_v2",
  "statusPageUrl": "https://status.openai.com/",
  "operationalStatus": "operational",
  "statusIndicator": "none",
  "hasActiveIncident": false,
  "activeIncidentCount": 0,
  "degradedComponents": [],
  "incidentsLast7Days": 2,
  "incidentsLast30Days": 6,
  "majorIncidentsLast30Days": 1,
  "avgMttrMinutes30d": 54.2,
  "reliabilityScore": 71,
  "reliabilityGrade": "C",
  "upcomingMaintenanceCount": 0,
  "alertSummary": "OK: OpenAI operational (C, 71/100). 30d incidents: 6 (1 major). Avg MTTR: 54.2m."
}
```

---

## Using With AI Agents (Apify MCP) & n8n

* **Claude / Cursor MCP prompt:** *"Check if OpenAI, Anthropic, Cloudflare, or Stripe currently have any outages or degraded APIs, and compare their 30-day MTTR."*
* **n8n Hourly Alert Workflow:** Import `templates/n8n-outage-monitor.json` to poll your critical SaaS stack every hour and post real-time outage alerts to Slack/Discord/PagerDuty.
