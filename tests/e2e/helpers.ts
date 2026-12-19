import { test as base, chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import type { AppState, HistoryPayload, Response, Settings } from '../../src/lib/types';

export const EXTENSION_PATH = path.resolve(process.cwd(), '.output/chrome-mv3');

/** Hostnames the fixture server answers for; all resolve to 127.0.0.1. */
export const FIXTURE_HOSTS = {
  a: 'site-a.tabfreezer.test',
  b: 'site-b.tabfreezer.test',
  c: 'site-c.tabfreezer.test',
  d: 'site-d.tabfreezer.test',
  e: 'site-e.tabfreezer.test',
  mail: 'mail.google.com',
} as const;

export type FixtureHost = (typeof FIXTURE_HOSTS)[keyof typeof FIXTURE_HOSTS];

export interface FixtureServer {
  port: number;
  url(host: string, pagePath?: string): string;
  close(): Promise<void>;
}

export async function startFixtureServer(): Promise<FixtureServer> {
  const server: Server = createServer((request, response) => {
    const host = (request.headers.host ?? 'unknown').split(':')[0] ?? 'unknown';
    const urlPath = (request.url ?? '/').split('?')[0] ?? '/';
    const html = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Fixture ${host}${urlPath}</title></head>
  <body>
    <h1 id="fixture">${host}${urlPath}</h1>
    <p>Test page served locally.</p>
    <a id="next" href="/next">Next page</a>
  </body>
</html>`;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture server did not bind a port.');
  return {
    port: address.port,
    url: (host, pagePath = '/') => `http://${host}:${address.port}${pagePath}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

function findChromiumExecutable(): string | undefined {
  if (process.env.TF_E2E_EXECUTABLE) return process.env.TF_E2E_EXECUTABLE;
  if (process.platform !== 'darwin') return undefined;
  const cacheRoot = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  if (!existsSync(cacheRoot)) return undefined;
  const candidates = readdirSync(cacheRoot)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const dir of candidates) {
    const binary = path.join(
      cacheRoot,
      dir,
      'chrome-mac-arm64',
      'Google Chrome for Testing.app',
      'Contents',
      'MacOS',
      'Google Chrome for Testing',
    );
    if (existsSync(binary)) return binary;
  }
  return undefined;
}

export interface LaunchOptions {
  userDataDir?: string;
  headless?: boolean;
}

export function launchBrowser({ userDataDir, headless = true }: LaunchOptions = {}): Promise<BrowserContext> {
  const hosts = Object.values(FIXTURE_HOSTS);
  const rules = hosts.map((host) => `MAP ${host} 127.0.0.1`).join(', ');
  // Branded Google Chrome no longer honours --load-extension, so use a Chromium
  // build: an explicit executable, then Playwright's cached Chrome for Testing,
  // then the bundled Chromium. Run `npx playwright install chromium` to refresh.
  const executablePath = findChromiumExecutable();
  return chromium.launchPersistentContext(userDataDir ?? '', {
    ...(executablePath ? { executablePath } : { channel: 'chromium' as const }),
    headless,
    viewport: { width: 1280, height: 860 },
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      `--host-resolver-rules=${rules}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });
}

export async function waitForExtension(context: BrowserContext): Promise<string> {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20_000 });
  return new URL(worker.url()).host;
}

export async function closeOnboardingPages(context: BrowserContext): Promise<void> {
  for (const page of context.pages()) {
    if (page.url().includes('onboarding.html')) await page.close().catch(() => undefined);
  }
}

export function makeUserDataDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'tabfreezer-e2e-'));
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export async function openExtensionPage(
  context: BrowserContext,
  extensionId: string,
  pageName: string,
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/${pageName}`);
  return page;
}

/** Open a fixture page. Navigation may be aborted when the freezer intercepts it. */
export async function openFixturePage(context: BrowserContext, url: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url).catch(() => undefined);
  return page;
}

export async function send<T>(page: Page, message: Record<string, unknown>): Promise<Response<T>> {
  return page.evaluate(
    (msg) => (globalThis as unknown as { chrome: { runtime: { sendMessage: (m: unknown) => Promise<unknown> } } }).chrome.runtime.sendMessage(msg),
    message,
  ) as Promise<Response<T>>;
}

export async function getState(page: Page): Promise<AppState> {
  const response = await send<AppState>(page, { type: 'tf:get-state' });
  if (!response.ok) throw new Error(`get-state failed: ${response.error}`);
  return response.data;
}

/** Whether Chrome's offscreen audio page is currently open for this extension. */
export async function hasOffscreenDocument(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const api = (
      globalThis as unknown as {
        chrome?: { offscreen?: { hasDocument?: () => Promise<boolean> } };
      }
    ).chrome?.offscreen;
    if (!api?.hasDocument) return false;
    try {
      return await api.hasDocument();
    } catch {
      return false;
    }
  });
}

/** Ask the offscreen audio page directly to play a chime and return its reply. */
export async function sendSoundMessage(
  page: Page,
  sound: 'session-end' | 'borrow-end',
): Promise<{ ok?: boolean; played?: boolean } | undefined> {
  return page.evaluate(
    async (value) => {
      const runtime = (
        globalThis as unknown as {
          chrome: { runtime: { sendMessage: (message: unknown) => Promise<unknown> } };
        }
      ).chrome.runtime;
      try {
        return (await runtime.sendMessage({ type: 'tf:play-sound', sound: value })) as
          | { ok?: boolean; played?: boolean }
          | undefined;
      } catch {
        return undefined;
      }
    },
    sound,
  );
}

/** Read the toolbar badge text, background color and tooltip title. */
export async function getBadge(page: Page): Promise<{ text: string; color: string; title: string }> {
  return page.evaluate(async () => {
    const action = (
      globalThis as unknown as {
        chrome: {
          action: {
            getBadgeText: (details: object) => Promise<string>;
            getBadgeBackgroundColor: (details: object) => Promise<unknown>;
            getTitle: (details: object) => Promise<string>;
          };
        };
      }
    ).chrome.action;
    const [text, rawBg, title] = await Promise.all([
      action.getBadgeText({}),
      action.getBadgeBackgroundColor({}).catch(() => null),
      action.getTitle({}),
    ]);
    const rgba = Array.isArray(rawBg)
      ? (rawBg as number[])
      : rawBg && typeof rawBg === 'object' && Array.isArray((rawBg as { color?: unknown }).color)
        ? ((rawBg as { color: number[] }).color)
        : null;
    const color = rgba
      ? `#${rgba
          .slice(0, 3)
          .map((n) => n.toString(16).padStart(2, '0'))
          .join('')}`
      : '';
    return { text, color, title };
  });
}

/** IDs of notifications currently shown by the extension. */
export async function getNotificationIds(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const notifications = (
      globalThis as unknown as {
        chrome: { notifications: { getAll: () => Promise<Record<string, boolean>> } };
      }
    ).chrome.notifications;
    return Object.keys(await notifications.getAll());
  });
}

export async function getHistory(page: Page): Promise<HistoryPayload> {
  const response = await send<HistoryPayload>(page, { type: 'tf:get-history' });
  if (!response.ok) throw new Error(`get-history failed: ${response.error}`);
  return response.data;
}

export async function updateSettings(page: Page, patch: Partial<Settings>): Promise<Settings> {
  const response = await send<Settings>(page, { type: 'tf:update-settings', patch });
  if (!response.ok) throw new Error(`update-settings failed: ${response.error}`);
  return response.data;
}

export async function startSession(
  page: Page,
  input: { goal: string; durationMs: number; focusTabId: number; focusWindowId?: number | null },
): Promise<Response<AppState>> {
  return send<AppState>(page, { type: 'tf:start-session', ...input });
}

export async function endSession(page: Page): Promise<void> {
  const response = await send<AppState>(page, { type: 'tf:end-session' });
  if (!response.ok) throw new Error(`end-session failed: ${response.error}`);
}

export interface FixtureTab {
  id: number;
  windowId: number;
  url: string;
  active: boolean;
  pinned: boolean;
}

export async function listTabs(page: Page): Promise<FixtureTab[]> {
  return page.evaluate(async () => {
    const chromeApi = (globalThis as unknown as { chrome: { tabs: { query: (q: object) => Promise<unknown[]> } } }).chrome;
    return (await chromeApi.tabs.query({})) as FixtureTab[];
  });
}

export async function tabIdByPath(page: Page, urlPart: string): Promise<number> {
  const tabs = await listTabs(page);
  const tab = tabs.find((item) => item.url.includes(urlPart) && !item.url.includes('shield.html'));
  if (!tab) throw new Error(`No tab found for ${urlPart}. Tabs: ${tabs.map((t) => t.url).join(', ')}`);
  return tab.id;
}

export async function setPinned(page: Page, tabId: number, pinned: boolean): Promise<void> {
  await page.evaluate(
    async ({ id, value }) => {
      const chromeApi = (globalThis as unknown as { chrome: { tabs: { update: (id: number, props: object) => Promise<unknown> } } }).chrome;
      await chromeApi.tabs.update(id, { pinned: value });
    },
    { id: tabId, value: pinned },
  );
}

/** Press and hold the shield's thaw button long enough to complete the 2s hold. */
export async function holdToThaw(page: Page, holdMs = 2400): Promise<void> {
  const button = page.locator('.hold-btn');
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  if (!box) throw new Error('Hold button has no bounding box.');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(holdMs);
  await page.mouse.up();
}

/** Remaining time from the UI's point of view. */
export function remainingMs(state: AppState): number {
  const session = state.session;
  if (!session) return 0;
  if (session.status === 'paused') return session.remainingMs;
  return Math.max(0, (session.endsAt ?? state.now) - state.now);
}

export async function readLocal<T = unknown>(page: Page, key: string): Promise<T | undefined> {
  return page.evaluate(async (storageKey) => {
    const chromeApi = (globalThis as unknown as { chrome: { storage: { local: { get: (k: string) => Promise<Record<string, unknown>> } } } }).chrome;
    const result = await chromeApi.storage.local.get(storageKey);
    return result[storageKey];
  }, key) as Promise<T | undefined>;
}

export async function writeLocal(page: Page, key: string, value: unknown): Promise<void> {
  await page.evaluate(
    async ({ storageKey, next }) => {
      const chromeApi = (globalThis as unknown as { chrome: { storage: { local: { set: (items: Record<string, unknown>) => Promise<void> } } } }).chrome;
      await chromeApi.storage.local.set({ [storageKey]: next });
    },
    { storageKey: key, next: value },
  );
}

/** Wait until the tab shows the TabFreezer shield page. */
export async function waitForShield(page: Page, host?: string): Promise<void> {
  await page.waitForURL((url) => url.href.includes('shield.html'), { timeout: 15_000 });
  await page.locator('.shield-card').waitFor({ state: 'visible' });
  if (host) await expect(page.locator('.shield-domain .domain')).toHaveText(host);
}

/** Wait until the tab is back on a fixture page (any given host part). */
export async function waitForFixture(page: Page, host?: string): Promise<void> {
  await page.waitForURL(
    (url) => url.href.includes('.tabfreezer.test') && (host === undefined || url.href.includes(host)),
    { timeout: 15_000 },
  );
}

export const test = base.extend<{
  context: BrowserContext;
  extensionId: string;
  server: FixtureServer;
}>({
  server: async ({}, use) => {
    const server = await startFixtureServer();
    await use(server);
    await server.close();
  },
  context: async ({}, use) => {
    const context = await launchBrowser();
    await waitForExtension(context);
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    await use(await waitForExtension(context));
  },
});

export { expect };
