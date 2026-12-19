/** Pure URL helpers: shield URLs, allowlist normalization and matching. */

const HTTP_PROTOCOLS = new Set(['http:', 'https:']);

export function isHttpUrl(value: string | undefined | null): boolean {
  if (!value) return false;
  try {
    return HTTP_PROTOCOLS.has(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** Only real web pages are frozen; browser-internal pages are left alone. */
export function isFreezableUrl(value: string | undefined | null): boolean {
  return isHttpUrl(value);
}

export function hostnameOf(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** The original URL is carried in the shield page's hash so it survives restarts. */
export function buildShieldUrl(shieldBase: string, originalUrl: string): string {
  return `${shieldBase}#${encodeURIComponent(originalUrl)}`;
}

export function isShieldUrl(url: string | undefined | null, shieldBase: string): boolean {
  if (!url) return false;
  return url === shieldBase || url.startsWith(`${shieldBase}#`) || url.startsWith(`${shieldBase}?`);
}

export function parseOriginalUrl(url: string | undefined | null, shieldBase: string): string | null {
  if (!url || !url.startsWith(`${shieldBase}#`)) return null;
  const raw = url.slice(shieldBase.length + 1);
  try {
    const decoded = decodeURIComponent(raw);
    return isHttpUrl(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * Turn user input ("YouTube", "https://www.youtube.com/feed", "*.example.com")
 * into a bare lowercase hostname, or null when it cannot be a site.
 */
export function normalizeAllowlistEntry(input: string): string | null {
  let value = input.trim();
  if (!value || /\s/.test(value)) return null;
  if (value.startsWith('*.')) value = value.slice(2);
  if (!value) return null;

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
  const candidate = hasScheme ? value : `https://${value}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (!HTTP_PROTOCOLS.has(parsed.protocol)) return null;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return null;
  if (host.includes('..')) return null;
  // Reject things like "https://foo bar" that slip through lenient parsers.
  if (!/^[a-z0-9.-]+$/.test(host) && !host.includes(':')) return null;
  return host;
}

/** An entry matches its exact host and every subdomain of it. */
export function hostMatchesEntry(host: string, entry: string): boolean {
  return host === entry || host.endsWith(`.${entry}`);
}

export function isAllowlisted(url: string | undefined | null, allowlist: readonly string[]): boolean {
  const host = hostnameOf(url);
  if (!host) return false;
  return allowlist.some((raw) => {
    const entry = normalizeAllowlistEntry(raw);
    return entry ? hostMatchesEntry(host, entry) : false;
  });
}

export function normalizeAllowlist(entries: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of entries) {
    const entry = normalizeAllowlistEntry(raw);
    if (entry && !seen.has(entry)) {
      seen.add(entry);
      result.push(entry);
    }
  }
  return result;
}
