/** Web-only Safe Browsing client. No Google API key is bundled in the website. */
import { SAFE_BROWSING_TIMEOUT_MS } from '@/constants/limits';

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
export function extractUrls(text: string): string[] {
  return [...new Set(text.match(URL_IN_TEXT) ?? [])];
}

const cache = new Map<string, { verdict: LinkVerdict; expires: number }>();
export async function checkUrls(urls: string[]): Promise<LinkVerdict> {
  if (urls.length === 0) return { status: 'safe' };
  if (urls.length > 10) return { status: 'unknown', reason: 'Too many links to verify' };
  const cacheKey = [...urls].sort().join('\n');
  const old = cache.get(cacheKey);
  if (old && old.expires > Date.now()) return old.verdict;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SAFE_BROWSING_TIMEOUT_MS);
  try {
    const response = await fetch('/api/safe-browsing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { status: 'unknown', reason: `Verification endpoint returned HTTP ${response.status}` };
    }
    const data = await response.json() as LinkVerdict;
    if (!data || !['safe', 'unsafe', 'unknown'].includes(data.status)) {
      return { status: 'unknown', reason: 'Unexpected verification response' };
    }
    if (data.status === 'unsafe' && !Array.isArray(data.threats)) {
      return { status: 'unknown', reason: 'Unexpected verification response' };
    }
    if (data.status === 'unknown' && typeof data.reason !== 'string') {
      return { status: 'unknown', reason: 'Verification failed' };
    }
    if (data.status !== 'unknown') {
      cache.set(cacheKey, { verdict: data, expires: Date.now() + 5 * 60_000 });
    }
    return data;
  } catch {
    return {
      status: 'unknown',
      reason: controller.signal.aborted ? 'Verification timed out' : 'Could not reach verification endpoint',
    };
  } finally {
    clearTimeout(timer);
  }
}
