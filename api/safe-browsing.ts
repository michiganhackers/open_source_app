/** Vercel serverless function. The Google API key stays on the server.
 * Set SAFE_BROWSING_API_KEY (without EXPO_PUBLIC_) in Vercel Environment Variables.
 */
declare const process: { env: { SAFE_BROWSING_API_KEY?: string } };

type ApiRequest = {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
};
type ApiResponse = {
  status(code: number): ApiResponse;
  json(value: unknown): void;
  setHeader(name: string, value: string): void;
};

const ENDPOINT = 'https://safebrowsing.googleapis.com/v4/threatMatches:find';
const THREATS = [
  'MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE',
  'POTENTIALLY_HARMFUL_APPLICATION',
] as const;
type Threat = typeof THREATS[number];

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ status: 'unknown', reason: 'Method not allowed' });
    return;
  }

  // Reject normal cross-origin browser requests. This is NOT authentication;
  // a publicly accessible endpoint still needs production rate limiting.
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (typeof origin === 'string') {
    try {
      if (typeof host !== 'string' || new URL(origin).host !== host) {
        res.status(403).json({ status: 'unknown', reason: 'Origin not allowed' });
        return;
      }
    } catch {
      res.status(403).json({ status: 'unknown', reason: 'Origin not allowed' });
      return;
    }
  }

  let body: unknown = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  const urls = body && typeof body === 'object' && 'urls' in body
    ? (body as { urls: unknown }).urls : null;
  if (!Array.isArray(urls) || urls.length > 10 ||
      urls.some((url) => typeof url !== 'string' || url.length > 2048 || url.length < 8)) {
    res.status(400).json({ status: 'unknown', reason: 'Invalid URL list' });
    return;
  }
  if (urls.length === 0) {
    res.status(200).json({ status: 'safe' });
    return;
  }
  for (const url of urls as string[]) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Unsupported protocol');
      }
    } catch {
      res.status(400).json({ status: 'unknown', reason: 'Invalid URL' });
      return;
    }
  }

  const key = process.env.SAFE_BROWSING_API_KEY;
  if (!key) {
    res.status(503).json({ status: 'unknown', reason: 'Safety verification is not configured' });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const upstream = await fetch(`${ENDPOINT}?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        client: { clientId: 'audioqr', clientVersion: '1.0.0' },
        threatInfo: {
          threatTypes: THREATS,
          platformTypes: ['ANY_PLATFORM'],
          threatEntryTypes: ['URL'],
          threatEntries: (urls as string[]).map((url) => ({ url })),
        },
      }),
    });
    if (!upstream.ok) {
      console.error('[Safe Browsing API] Upstream HTTP:', upstream.status);
      res.status(502).json({ status: 'unknown', reason: 'Safety verification service unavailable' });
      return;
    }
    const result = await upstream.json() as {
      matches?: { threatType?: string; threat?: { url?: string } }[];
    };
    if (!result || typeof result !== 'object' ||
        (result.matches !== undefined && !Array.isArray(result.matches))) {
      res.status(502).json({ status: 'unknown', reason: 'Invalid verification response' });
      return;
    }
    if (!result.matches?.length) {
      res.status(200).json({ status: 'safe' });
      return;
    }
    const threats: { url: string; type: Threat }[] = [];
    for (const match of result.matches) {
      if (!match || !THREATS.includes(match.threatType as Threat) ||
          typeof match.threat?.url !== 'string') {
        res.status(502).json({ status: 'unknown', reason: 'Invalid verification response' });
        return;
      }
      threats.push({ url: match.threat.url, type: match.threatType as Threat });
    }
    res.status(200).json({ status: 'unsafe', threats });
  } catch {
    console.error('[Safe Browsing API] Request failed');
    res.status(502).json({ status: 'unknown', reason: 'Safety verification service unavailable' });
  } finally {
    clearTimeout(timer);
  }
}
