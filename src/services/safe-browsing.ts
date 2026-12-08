import { SAFE_BROWSING_TIMEOUT_MS } from '@/constants/limits';

/**
 * Google Safe Browsing Lookup API (v4). Free for non-commercial use.
 * https://developers.google.com/safe-browsing/v4/lookup-api
 *
 * Google's terms require warnings to say a link is *suspected* or *possibly*
 * dangerous, never that it definitely is. Use SAFE_BROWSING_WARNING for that.
 */
const ENDPOINT = 'https://safebrowsing.googleapis.com/v4/threatMatches:find';
const SAFE_CACHE_MS = 5 * 60_000;
const CLIENT = { clientId: 'audioqr', clientVersion: '1.0.0' };

export const SAFE_BROWSING_WARNING =
  'Google Safe Browsing reports this link as possibly dangerous (suspected phishing or malware). Opening it is not recommended.';

export type ThreatType =
  | 'MALWARE'
  | 'SOCIAL_ENGINEERING'
  | 'UNWANTED_SOFTWARE'
  | 'POTENTIALLY_HARMFUL_APPLICATION';

export type LinkVerdict =
  | { status: 'safe' }
  | { status: 'unsafe'; threats: { url: string; type: ThreatType }[] }
  | { status: 'unknown'; reason: string };

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/gi;

/** Every http(s) link in a payload, including links inside ordinary text. */
export function extractUrls(text: string): string[] {
  return [...new Set(text.match(URL_IN_TEXT) ?? [])];
}

const cache = new Map<string, { verdict: LinkVerdict; expires: number }>();

function getApiKey(): string | undefined {
  return process.env.EXPO_PUBLIC_SAFE_BROWSING_API_KEY || undefined;
}

/** Checks up to 500 URLs in one request. Never throws: failures return `unknown`. */
export async function checkUrls(urls: string[]): Promise<LinkVerdict> {
  if (urls.length === 0) return { status: 'safe' };
  const key = getApiKey();
  if (!key) return { status: 'unknown', reason: 'EXPO_PUBLIC_SAFE_BROWSING_API_KEY is not set' };

  const cacheKey = [...urls].sort().join('\n');
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.verdict;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SAFE_BROWSING_TIMEOUT_MS);
  try {
    const response = await fetch(`${ENDPOINT}?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        client: CLIENT,
        threatInfo: {
          threatTypes: [
            'MALWARE',
            'SOCIAL_ENGINEERING',
            'UNWANTED_SOFTWARE',
            'POTENTIALLY_HARMFUL_APPLICATION',
          ],
          platformTypes: ['ANY_PLATFORM'],
          threatEntryTypes: ['URL'],
          threatEntries: urls.map((url) => ({ url })),
        },
      }),
    });
    if (!response.ok) {
      const body = await response.text();
      let details = body;

      try {
        const parsed = JSON.parse(body) as {
          error?: { message?: string };
        };
        details = parsed.error?.message ?? body;
      } catch {}

      details = details.replaceAll(key, "[REDACTED]");

      console.error(
        "[SAFE BROWSING DEBUG]",
        response.status,
        details.slice(0, 500)
      );

      return { status: 'unknown', reason: `Safe Browsing responded with ${response.status}` };
    }
    const data = (await response.json()) as {
      matches?: { threatType: ThreatType; threat: { url: string }; cacheDuration?: string }[];
    };

    let verdict: LinkVerdict;
    let ttl = SAFE_CACHE_MS;
    if (data.matches?.length) {
      verdict = {
        status: 'unsafe',
        threats: data.matches.map((m) => ({ url: m.threat.url, type: m.threatType })),
      };
      const seconds = parseFloat(data.matches[0].cacheDuration ?? '');
      if (Number.isFinite(seconds)) ttl = seconds * 1000;
    } else {
      verdict = { status: 'safe' };
    }
    cache.set(cacheKey, { verdict, expires: Date.now() + ttl });
    return verdict;
  } catch {
    return {
      status: 'unknown',
      reason: controller.signal.aborted ? 'Safe Browsing timed out' : "Couldn't reach Safe Browsing",
    };
  } finally {
    clearTimeout(timer);
  }
}
