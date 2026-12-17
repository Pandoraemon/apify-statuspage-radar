/**
 * Target normalization, strict SSRF protection, and curated registry of major SaaS status portals.
 */

const PRIVATE_IPV4_PATTERNS = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^172\.(1[6-9]|2\d|3[01])\./
];

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data'
]);

// Curated map for popular SaaS vendors whose status page lives on a distinct domain
export const KNOWN_STATUS_PAGES = {
  'openai.com': { origin: 'https://status.openai.com', format: 'statuspage' },
  'anthropic.com': { origin: 'https://status.anthropic.com', format: 'statuspage' },
  'claude.ai': { origin: 'https://status.claude.com', format: 'statuspage' },
  'github.com': { origin: 'https://www.githubstatus.com', format: 'statuspage' },
  'cloudflare.com': { origin: 'https://www.cloudflarestatus.com', format: 'statuspage' },
  'vercel.com': { origin: 'https://www.vercel-status.com', format: 'statuspage' },
  'discord.com': { origin: 'https://discordstatus.com', format: 'statuspage' },
  'figma.com': { origin: 'https://status.figma.com', format: 'statuspage' },
  'notion.so': { origin: 'https://www.notion-status.com', format: 'statuspage' },
  'notion.com': { origin: 'https://www.notion-status.com', format: 'statuspage' },
  'linear.app': { origin: 'https://linearstatus.com', format: 'statuspage' },
  'supabase.com': { origin: 'https://status.supabase.com', format: 'statuspage' },
  'stripe.com': { origin: 'https://status.stripe.com', format: 'stripe' },
  'slack.com': { origin: 'https://status.slack.com', format: 'slack' },
  'twilio.com': { origin: 'https://status.twilio.com', format: 'statuspage' },
  'datadoghq.com': { origin: 'https://status.datadoghq.com', format: 'statuspage' },
  'sentry.io': { origin: 'https://status.sentry.io', format: 'statuspage' },
  'atlassian.com': { origin: 'https://status.atlassian.com', format: 'statuspage' },
  'reddit.com': { origin: 'https://www.redditstatus.com', format: 'statuspage' },
  'dropbox.com': { origin: 'https://status.dropbox.com', format: 'statuspage' },
  'zoom.us': { origin: 'https://status.zoom.us', format: 'statuspage' },
  'npmjs.com': { origin: 'https://status.npmjs.org', format: 'statuspage' },
  'shopify.com': { origin: 'https://www.shopifystatus.com', format: 'statuspage' },
  'render.com': { origin: 'https://status.render.com', format: 'statuspage' },
  'fly.io': { origin: 'https://status.flyio.net', format: 'statuspage' },
  'netlify.com': { origin: 'https://www.netlifystatus.com', format: 'statuspage' },
  'snowflake.com': { origin: 'https://status.snowflake.com', format: 'statuspage' },
  'mongodb.com': { origin: 'https://status.cloud.mongodb.com', format: 'statuspage' },
  'hubspot.com': { origin: 'https://status.hubspot.com', format: 'statuspage' },
  'intercom.com': { origin: 'https://www.intercomstatus.com', format: 'statuspage' },
  'digitalocean.com': { origin: 'https://status.digitalocean.com', format: 'statuspage' },
  'elevenlabs.io': { origin: 'https://status.elevenlabs.io', format: 'statuspage' }
};

export function isBlockedHost(host) {
  const h = String(host || '').toLowerCase().trim();
  if (!h || BLOCKED_HOSTS.has(h)) return true;
  if (h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost')) return true;
  if (h.includes(':')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    if (PRIVATE_IPV4_PATTERNS.some((re) => re.test(h))) return true;
    return true;
  }
  return false;
}

export function normalizeTarget(rawInput) {
  if (typeof rawInput !== 'string') {
    return { valid: false, reason: 'Target must be a string' };
  }
  const cleaned = rawInput.trim().toLowerCase().replace(/^["'\s]+|["'\s,]+$/g, '');
  if (!cleaned) return { valid: false, reason: 'Empty target' };

  const withScheme = /^https?:\/\//.test(cleaned) ? cleaned : `https://${cleaned}`;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch (_) {
    return { valid: false, reason: `Malformed URL/domain: ${rawInput}` };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: `Unsupported protocol: ${parsed.protocol}` };
  }

  const fullHost = parsed.hostname.replace(/\.+$/, '');
  const bareHost = fullHost.startsWith('www.') ? fullHost.slice(4) : fullHost;

  if (isBlockedHost(bareHost)) {
    return { valid: false, reason: `Blocked or private host: ${bareHost}` };
  }
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(bareHost)) {
    return { valid: false, reason: `Invalid public domain: ${bareHost}` };
  }

  // Check if user already passed a direct status host (e.g. status.openai.com, linearstatus.com)
  const isDirectStatusHost = /^status\.|status\.com$|status\.io$|status\.org$|status\.net$|-status\.com$/i.test(bareHost);

  return {
    valid: true,
    input: rawInput,
    domain: bareHost,
    fullHost,
    isDirectStatusHost
  };
}

export function buildCandidateEndpoints(targetInfo) {
  const { domain, fullHost, isDirectStatusHost } = targetInfo;
  const candidates = [];
  const seen = new Set();

  const add = (origin, format = 'statuspage') => {
    const key = `${origin}|${format}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ origin, format });
  };

  // 1. Exact curated mapping first (zero wasted requests!)
  if (KNOWN_STATUS_PAGES[domain]) {
    add(KNOWN_STATUS_PAGES[domain].origin, KNOWN_STATUS_PAGES[domain].format);
  }

  // 2. If user supplied a direct status host, probe it directly
  if (isDirectStatusHost) {
    const directOrigin = `https://${fullHost}`;
    if (fullHost === 'status.slack.com') add(directOrigin, 'slack');
    else if (fullHost === 'status.stripe.com') add(directOrigin, 'stripe');
    add(directOrigin, 'statuspage');
  } else {
    // 3. Generic public conventions
    add(`https://status.${domain}`, 'statuspage');
    const brand = domain.split('.')[0];
    if (brand && brand.length >= 3) {
      add(`https://www.${brand}status.com`, 'statuspage');
      add(`https://${brand}status.com`, 'statuspage');
      add(`https://www.${brand}-status.com`, 'statuspage');
    }
    add(`https://status.${domain}`, 'stripe');
  }

  return candidates;
}

export function deduplicateTargets(rawTargets) {
  const seen = new Set();
  const validTargets = [];
  const invalidEntries = [];

  for (const raw of Array.isArray(rawTargets) ? rawTargets : []) {
    const res = normalizeTarget(raw);
    if (!res.valid) {
      invalidEntries.push({ input: raw, reason: res.reason });
      continue;
    }
    if (seen.has(res.domain)) continue;
    seen.add(res.domain);
    validTargets.push(res);
  }

  return { validTargets, invalidEntries };
}
