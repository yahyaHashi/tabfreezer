import { describe, expect, it } from 'vitest';
import {
  buildShieldUrl,
  hostMatchesEntry,
  hostnameOf,
  isAllowlisted,
  isFreezableUrl,
  isHttpUrl,
  isShieldUrl,
  normalizeAllowlist,
  normalizeAllowlistEntry,
  parseOriginalUrl,
} from '../../src/lib/urls';

const BASE = 'chrome-extension://abcdefghijklmnop/shield.html';

describe('isFreezableUrl', () => {
  it('accepts http and https pages', () => {
    expect(isFreezableUrl('https://example.com/path?q=1#top')).toBe(true);
    expect(isFreezableUrl('http://localhost:3000/')).toBe(true);
  });

  it('rejects browser-internal and non-web URLs', () => {
    expect(isFreezableUrl('chrome://newtab/')).toBe(false);
    expect(isFreezableUrl('chrome://extensions/')).toBe(false);
    expect(isFreezableUrl('about:blank')).toBe(false);
    expect(isFreezableUrl('moz-extension://abc/page.html')).toBe(false);
    expect(isFreezableUrl('chrome-extension://abc/page.html')).toBe(false);
    expect(isFreezableUrl('file:///Users/me/notes.html')).toBe(false);
    expect(isFreezableUrl('view-source:https://example.com')).toBe(false);
    expect(isFreezableUrl('javascript:alert(1)')).toBe(false);
    expect(isFreezableUrl('')).toBe(false);
    expect(isFreezableUrl(undefined)).toBe(false);
    expect(isFreezableUrl('not a url')).toBe(false);
  });
});

describe('hostnameOf / isHttpUrl', () => {
  it('extracts lowercase hostnames', () => {
    expect(hostnameOf('https://Docs.Google.com/document/d/1')).toBe('docs.google.com');
    expect(hostnameOf('http://localhost:8080/x')).toBe('localhost');
    expect(hostnameOf('chrome://newtab')).toBe('newtab');
    expect(hostnameOf('nonsense')).toBeNull();
    expect(hostnameOf(undefined)).toBeNull();
  });

  it('only treats http(s) as web URLs', () => {
    expect(isHttpUrl('https://example.com')).toBe(true);
    expect(isHttpUrl('chrome://newtab')).toBe(false);
  });
});

describe('normalizeAllowlistEntry', () => {
  it('normalizes bare hosts, URLs and wildcards to hostnames', () => {
    expect(normalizeAllowlistEntry('example.com')).toBe('example.com');
    expect(normalizeAllowlistEntry('  Example.COM  ')).toBe('example.com');
    expect(normalizeAllowlistEntry('https://www.YouTube.com/feed?x=1')).toBe('www.youtube.com');
    expect(normalizeAllowlistEntry('http://localhost:3000/app')).toBe('localhost');
    expect(normalizeAllowlistEntry('*.example.com')).toBe('example.com');
    expect(normalizeAllowlistEntry('docs.google.com/document/d/abc')).toBe('docs.google.com');
    expect(normalizeAllowlistEntry('example.com.')).toBe('example.com');
    expect(normalizeAllowlistEntry('127.0.0.1:8080')).toBe('127.0.0.1');
  });

  it('rejects empty, malformed and non-http inputs', () => {
    expect(normalizeAllowlistEntry('')).toBeNull();
    expect(normalizeAllowlistEntry('   ')).toBeNull();
    expect(normalizeAllowlistEntry('exa mple.com')).toBeNull();
    expect(normalizeAllowlistEntry('ftp://example.com')).toBeNull();
    expect(normalizeAllowlistEntry('chrome://extensions')).toBeNull();
    expect(normalizeAllowlistEntry('https://')).toBeNull();
    expect(normalizeAllowlistEntry('*.')).toBeNull();
    expect(normalizeAllowlistEntry('a..b.com')).toBeNull();
  });
});

describe('allowlist matching', () => {
  const allowlist = ['mail.google.com', 'example.com', 'localhost'];

  it('matches the exact host and subdomains', () => {
    expect(isAllowlisted('https://mail.google.com/mail/u/0/', allowlist)).toBe(true);
    expect(isAllowlisted('https://example.com/', allowlist)).toBe(true);
    expect(isAllowlisted('https://docs.example.com/page', allowlist)).toBe(true);
    expect(isAllowlisted('https://a.b.example.com/', allowlist)).toBe(true);
    expect(isAllowlisted('http://localhost:5173/', allowlist)).toBe(true);
  });

  it('does not match lookalike hosts or other sites', () => {
    expect(isAllowlisted('https://notexample.com/', allowlist)).toBe(false);
    expect(isAllowlisted('https://example.com.evil.test/', allowlist)).toBe(false);
    expect(isAllowlisted('https://google.com/', allowlist)).toBe(false);
    expect(isAllowlisted('https://mail.google.com.evil.test/', allowlist)).toBe(false);
    expect(isAllowlisted('chrome://extensions/', allowlist)).toBe(false);
    expect(isAllowlisted(undefined, allowlist)).toBe(false);
  });

  it('ignores invalid entries and matches nothing with an empty allowlist', () => {
    expect(hostMatchesEntry('example.com', 'example.com')).toBe(true);
    expect(hostMatchesEntry('badexample.com', 'example.com')).toBe(false);
    expect(isAllowlisted('https://example.com/', [])).toBe(false);
    expect(isAllowlisted('https://example.com/', ['not a host'])).toBe(false);
  });
});

describe('shield URLs', () => {
  it('round-trips the original URL through the fragment', () => {
    const original = 'https://example.com/search?q=hello%20world&lang=en#section-2';
    const shield = buildShieldUrl(BASE, original);
    expect(shield.startsWith(`${BASE}#`)).toBe(true);
    expect(isShieldUrl(shield, BASE)).toBe(true);
    expect(parseOriginalUrl(shield, BASE)).toBe(original);
  });

  it('round-trips unicode and reserved characters', () => {
    const original = 'https://example.com/路径/?q=café&next=https://other.test/a?b=c#x';
    const shield = buildShieldUrl(BASE, original);
    expect(shield.includes('#')).toBe(true);
    expect(parseOriginalUrl(shield, BASE)).toBe(original);
  });

  it('recognises the shield page itself', () => {
    expect(isShieldUrl(BASE, BASE)).toBe(true);
    expect(isShieldUrl(`${BASE}?x=1`, BASE)).toBe(true);
    expect(isShieldUrl('https://example.com/shield.html', BASE)).toBe(false);
    expect(isShieldUrl(undefined, BASE)).toBe(false);
  });

  it('refuses to restore non-web or malformed originals', () => {
    expect(parseOriginalUrl(`${BASE}#${encodeURIComponent('chrome://settings')}`, BASE)).toBeNull();
    expect(parseOriginalUrl(`${BASE}#%E0%A4%A`, BASE)).toBeNull();
    expect(parseOriginalUrl(`${BASE}#`, BASE)).toBeNull();
    expect(parseOriginalUrl('https://example.com/?u=https%3A%2F%2Fa.test', BASE)).toBeNull();
    expect(parseOriginalUrl(BASE, BASE)).toBeNull();
  });
});

describe('normalizeAllowlist', () => {
  it('normalizes, drops invalid entries and removes duplicates', () => {
    expect(
      normalizeAllowlist(['Example.com', 'https://example.com/feed', 'bad entry', 'docs.example.com', '*.example.com']),
    ).toEqual(['example.com', 'docs.example.com']);
  });
});
