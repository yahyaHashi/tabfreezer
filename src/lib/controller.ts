/**
 * Background controller: the only place that touches tabs, alarms and storage.
 * Every entry point is serialized through a promise queue so concurrent tab
 * events and UI requests cannot interleave half-finished state transitions.
 */
import { browser } from 'wxt/browser';
import {
  ALARMS,
  APPEARANCES,
  BADGE_COLORS,
  BORROW_MS,
  BORROW_WARN_MS,
  EXTEND_MAX_MINUTES,
  EXTEND_MIN_MINUTES,
  HEARTBEAT_MINUTES,
  HISTORY_RETENTION_DAYS,
  NOTIFICATION_IDS,
  ONBOARDING_PAGE,
  SHIELD_PAGE,
} from './constants';
import {
  clearBorrow,
  createSession,
  extendSession,
  expireBorrow,
  finishSession,
  isValidDuration,
  isValidExtension,
  normalizeGoal,
  pauseSession,
  recordShieldPing,
  recoverSession,
  renameSession,
  resumeSession,
  startBorrow,
  suspendBorrowedClock,
  tickSession,
  withoutPing,
} from './engine';
import { appendHistory, formatClock, formatDuration, pruneHistory, startOfLocalDay } from './stats';
import {
  SOUND_FILES,
  SOUND_MESSAGE_TYPE,
  type AlertSound,
} from './sounds';
import {
  clearLiveMarker,
  readHistory,
  readLiveMarker,
  readSession,
  readSettings,
  writeHistory,
  writeLiveMarker,
  writeSession,
  writeSettings,
} from './storage';
import type {
  AppState,
  Appearance,
  EndReason,
  HistoryEntry,
  HistoryPayload,
  Response,
  Session,
  SessionView,
  Settings,
  ShieldInfo,
  StartSessionInput,
} from './types';
import {
  buildShieldUrl,
  hostnameOf,
  isAllowlisted,
  isFreezableUrl,
  isShieldUrl,
  normalizeAllowlist,
  parseOriginalUrl,
} from './urls';

interface TabLike {
  id?: number;
  windowId?: number;
  url?: string;
  pendingUrl?: string;
  active?: boolean;
  pinned?: boolean;
}

interface SenderLike {
  tab?: TabLike;
}

interface UpdateInfo {
  url?: string;
  pinned?: boolean;
}

interface OffscreenApi {
  hasDocument?: () => Promise<boolean>;
  createDocument(options: {
    url: string;
    reasons: string[];
    justification: string;
  }): Promise<void>;
}


function ok<T>(data: T): Response<T> {
  return { ok: true, data };
}

function fail(error: string): Response<never> {
  return { ok: false, error };
}

function toView(session: Session): SessionView {
  return {
    id: session.id,
    goal: session.goal,
    status: session.status,
    startedAt: session.startedAt,
    endsAt: session.endsAt,
    remainingMs: session.remainingMs,
    autoPaused: session.autoPaused,
    durationMs: session.durationMs,
    extendedMs: session.extendedMs,
    focusTabId: session.focusTabId,
    borrow: session.borrow,
    thawCount: session.thawCount,
    resistedCount: session.resistedCount,
  };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export class Controller {
  private queue: Promise<unknown> = Promise.resolve();
  private recentFreezes = new Map<number, { url: string; at: number }>();
  private badgeTicker: ReturnType<typeof setInterval> | null = null;
  private offscreenPromise: Promise<boolean> | null = null;
  /** Keeps Firefox's background-page audio elements alive until they finish. */
  private activeAudio = new Set<HTMLAudioElement>();

  register(): void {
    browser.runtime.onInstalled.addListener((details) => {
      void this.enqueue(() => this.onInstalled(details.reason));
    });
    browser.runtime.onStartup.addListener(() => {
      void this.enqueue(async () => {
        await this.loadContext();
      });
    });
    browser.alarms.onAlarm.addListener((alarm) => {
      void this.enqueue(() => this.onAlarm(alarm.name));
    });
    browser.tabs.onCreated.addListener((tab) => {
      void this.enqueue(() => this.onTabCreated(tab as TabLike));
    });
    browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (changeInfo.url === undefined && changeInfo.pinned === undefined) return;
      void this.enqueue(() =>
        this.onTabUpdated(tabId, { url: changeInfo.url, pinned: changeInfo.pinned }, tab as TabLike),
      );
    });
    browser.tabs.onRemoved.addListener((tabId) => {
      void this.enqueue(() => this.onTabRemoved(tabId));
    });
    browser.tabs.onActivated.addListener((info) => {
      void this.enqueue(() => this.onTabActivated(info.tabId));
    });
    browser.runtime.onMessage.addListener((message, sender) => {
      // Chime playback requests belong to the offscreen audio page; ignore
      // them here so they never get an "Unknown request" response from us.
      if (
        typeof message === 'object' &&
        message !== null &&
        (message as { type?: unknown }).type === SOUND_MESSAGE_TYPE
      ) {
        return undefined;
      }
      return this.enqueue(() => this.onMessage(message, sender as SenderLike));
    });
    browser.notifications.onClicked.addListener((notificationId) => {
      void browser.notifications.clear(notificationId).catch(() => undefined);
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  // ---------------------------------------------------------------- helpers

  private shieldBase(): string {
    return browser.runtime.getURL(`/${SHIELD_PAGE}`);
  }

  private async getAllTabs(): Promise<TabLike[]> {
    const tabs = await browser.tabs.query({});
    return tabs as TabLike[];
  }

  private async getTab(tabId: number): Promise<TabLike | undefined> {
    try {
      return (await browser.tabs.get(tabId)) as TabLike;
    } catch {
      return undefined;
    }
  }

  private async navigate(tabId: number, url: string): Promise<boolean> {
    try {
      await browser.tabs.update(tabId, { url });
      // Leaving the shield page resets the anti-double-freeze debounce so an
      // explicit re-freeze (allowlist edit, re-borrow, etc.) applies right away.
      if (!isShieldUrl(url, this.shieldBase())) this.recentFreezes.delete(tabId);
      return true;
    } catch {
      return false;
    }
  }

  private async thawAll(): Promise<void> {
    const base = this.shieldBase();
    const tabs = await this.getAllTabs();
    for (const tab of tabs) {
      if (tab.id === undefined || !isShieldUrl(tab.url, base)) continue;
      const original = parseOriginalUrl(tab.url, base);
      if (original) await this.navigate(tab.id, original);
    }
  }

  private async restoreShieldTab(tab: TabLike): Promise<void> {
    if (tab.id === undefined) return;
    const original = parseOriginalUrl(tab.url, this.shieldBase());
    if (original) await this.navigate(tab.id, original);
  }

  private async freezeIfEligible(tab: TabLike, session: Session, settings: Settings): Promise<boolean> {
    if (tab.id === undefined) return false;
    if (tab.id === session.focusTabId) return false;
    if (tab.pinned) return false;
    if (session.borrow?.tabId === tab.id) return false;

    const url = tab.url;
    if (!isFreezableUrl(url) || !url) return false;

    const base = this.shieldBase();
    if (isShieldUrl(url, base)) return false;
    if (isAllowlisted(url, settings.allowlist)) return false;

    const now = Date.now();
    const recent = this.recentFreezes.get(tab.id);
    if (recent && recent.url === url && now - recent.at < 1500) return false;
    this.recentFreezes.set(tab.id, { url, at: now });

    return this.navigate(tab.id, buildShieldUrl(base, url));
  }

  // ------------------------------------------------------------ lifecycle

  /**
   * Load session + settings, recover after a browser restart, finish an
   * elapsed timer, and keep alarms/badge in sync. Returns the live session.
   */
  private async loadContext(): Promise<{ session: Session | null; settings: Settings }> {
    const [storedSession, settings] = await Promise.all([readSession(), readSettings()]);
    if (!storedSession) return { session: null, settings };

    const live = await readLiveMarker();
    const now = Date.now();
    let session = storedSession;

    // A borrowed tab always stops the focus clock. Normalize any stale running
    // session left behind by an older build before it can be ticked or completed.
    const suspended = suspendBorrowedClock(session, now);
    if (suspended !== session) {
      session = suspended;
      await writeSession(session);
    }

    if (live.supported && live.id !== session.id) {
      const recovered = await this.recover(session, now);
      if (!recovered) return { session: null, settings };
      session = recovered;
    } else if (session.status === 'running' && (session.endsAt ?? 0) <= now) {
      await this.complete(session, now, 'timer-complete');
      return { session: null, settings };
    }

    await this.syncAlarms(session);
    await this.setBadge(session);
    return { session, settings };
  }

  /**
   * The browser restarted (or the extension reloaded) mid-session. Time spent
   * closed does not count: resume from the last stored heartbeat, re-pick a
   * focus tab if tab ids changed, and re-freeze every eligible tab.
   */
  private async recover(session: Session, now: number): Promise<Session | null> {
    const { session: resumed, expired } = recoverSession(session, now);
    if (expired) {
      await this.complete(session, now, 'recovered-expired');
      return null;
    }

    const settings = await readSettings();
    const base = this.shieldBase();
    // Tab ids are not stable across restarts, so any old borrow is void.
    let next: Session = { ...resumed, borrow: null, autoPaused: false };
    await this.clearBorrowNotifications();
    this.stopBadgeTicker();

    await this.waitForTabsToSettle();
    const tabs = await this.getAllTabs();
    // Only ordinary web pages can be the focus tab: skip browser-internal and
    // extension pages (including our own shields) that lack a restorable URL,
    // and tabs that are exempt from freezing (pinned, allowlisted). Firefox may
    // restore an exempt tab as the active tab before the user opens anything.
    const webTabs = tabs.filter(
      (tab) =>
        tab.id !== undefined &&
        isFreezableUrl(tab.url) &&
        !isShieldUrl(tab.url, base) &&
        !tab.pinned &&
        !isAllowlisted(tab.url, settings.allowlist),
    );

    let focus: TabLike | undefined;
    if (next.focusTabId >= 0) focus = webTabs.find((tab) => tab.id === next.focusTabId);

    if (!focus) {
      let lastFocusedId: number | null = null;
      try {
        const win = await browser.windows.getLastFocused();
        lastFocusedId = win.id ?? null;
      } catch {
        lastFocusedId = null;
      }
      if (lastFocusedId !== null) {
        focus = webTabs.find((tab) => tab.windowId === lastFocusedId && tab.active);
      }
      if (!focus && next.focusWindowId !== null) {
        focus = webTabs.find((tab) => tab.windowId === next.focusWindowId && tab.active);
      }
    }

    if (!focus || focus.id === undefined) {
      // No usable web page exists yet (for example the browser restored no
      // tabs). The first real page that appears becomes the focus tab.
      next = { ...next, focusTabId: -1, focusWindowId: null };
      await writeSession(next);
      await writeLiveMarker(next.id);
      for (const tab of tabs) {
        if (tab.id === undefined || isShieldUrl(tab.url, base)) continue;
        await this.freezeIfEligible(tab, next, settings);
      }
      return next;
    }

    next = { ...next, focusTabId: focus.id, focusWindowId: focus.windowId ?? null };
    await writeSession(next);
    await writeLiveMarker(next.id);

    for (const tab of tabs) {
      if (tab.id === undefined) continue;
      if (tab.id === next.focusTabId) continue;
      if (isShieldUrl(tab.url, base)) {
        // Pinned tabs and allowlisted sites are exempt even if they were frozen before.
        const original = parseOriginalUrl(tab.url, base);
        if (tab.pinned || (original && isAllowlisted(original, settings.allowlist))) {
          await this.restoreShieldTab(tab);
        }
        continue;
      }
      await this.freezeIfEligible(tab, next, settings);
    }
    return next;
  }

  /**
   * Firefox restores session tabs asynchronously after a restart: a tab can
   * appear first and have its pinned flag applied a moment later. Wait until
   * the tab list (ids and pinned flags) holds still before choosing a focus tab,
   * so a restored pinned tab is not mistaken for an ordinary page.
   */
  private async waitForTabsToSettle(maxMs = 2000, quietMs = 300): Promise<void> {
    const deadline = Date.now() + maxMs;
    let previous: string | null = null;
    let stableSince = Date.now();
    while (Date.now() < deadline) {
      const tabs = await this.getAllTabs();
      const signature = tabs
        .map((tab) => `${tab.id}:${tab.pinned ? 1 : 0}`)
        .sort()
        .join(',');
      if (signature !== previous) {
        previous = signature;
        stableSince = Date.now();
      } else if (Date.now() - stableSince >= quietMs) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  private async syncAlarms(session: Session): Promise<void> {
    try {
      const heartbeat = await browser.alarms.get(ALARMS.heartbeat);
      if (!heartbeat) {
        await browser.alarms.create(ALARMS.heartbeat, {
          delayInMinutes: HEARTBEAT_MINUTES,
          periodInMinutes: HEARTBEAT_MINUTES,
        });
      }

      if (session.status === 'running' && session.endsAt !== null) {
        const end = await browser.alarms.get(ALARMS.end);
        if (!end || Math.abs(end.scheduledTime - session.endsAt) > 1000) {
          await browser.alarms.create(ALARMS.end, { when: session.endsAt });
        }
      } else {
        await browser.alarms.clear(ALARMS.end);
      }

      if (session.borrow) {
        const borrow = await browser.alarms.get(ALARMS.borrow);
        if (!borrow || Math.abs(borrow.scheduledTime - session.borrow.expiresAt) > 1000) {
          await browser.alarms.create(ALARMS.borrow, { when: session.borrow.expiresAt });
        }
        const warnAt = session.borrow.expiresAt - BORROW_WARN_MS;
        const warn = await browser.alarms.get(ALARMS.borrowWarn);
        if (warnAt > Date.now() + 1000) {
          if (!warn || Math.abs(warn.scheduledTime - warnAt) > 1000) {
            await browser.alarms.create(ALARMS.borrowWarn, { when: warnAt });
          }
        } else {
          await browser.alarms.clear(ALARMS.borrowWarn);
        }
      } else {
        await browser.alarms.clear(ALARMS.borrow);
        await browser.alarms.clear(ALARMS.borrowWarn);
      }
    } catch {
      // Alarms are a convenience; every event also reconciles against the clock.
    }
  }

  private async clearAlarms(): Promise<void> {
    try {
      await Promise.all([
        browser.alarms.clear(ALARMS.end),
        browser.alarms.clear(ALARMS.borrow),
        browser.alarms.clear(ALARMS.borrowWarn),
        browser.alarms.clear(ALARMS.heartbeat),
      ]);
    } catch {
      // ignore
    }
  }

  private stopBadgeTicker(): void {
    if (this.badgeTicker !== null) {
      clearInterval(this.badgeTicker);
      this.badgeTicker = null;
    }
  }

  private async setBadge(session: Session | null): Promise<void> {
    this.stopBadgeTicker();
    try {
      if (!session) {
        await browser.action.setBadgeText({ text: '' });
        await browser.action.setTitle({ title: 'TabFreezer' });
        return;
      }
      if (session.borrow) {
        // While a tab is borrowed the toolbar badge becomes a live countdown,
        // so the timer stays visible on whatever page the user is working in.
        const borrow = session.borrow;
        const paint = () => {
          const left = borrow.expiresAt - Date.now();
          if (left <= 0) return;
          const clock = formatClock(left);
          void browser.action
            .setBadgeBackgroundColor({ color: BADGE_COLORS.borrow })
            .catch(() => undefined);
          void browser.action.setBadgeText({ text: clock }).catch(() => undefined);
          void browser.action
            .setTitle({
              title: `TabFreezer — ${borrow.host} borrowed · ${clock} left · focus clock paused`,
            })
            .catch(() => undefined);
        };
        paint();
        this.badgeTicker = setInterval(() => {
          if (borrow.expiresAt - Date.now() <= 0) {
            this.stopBadgeTicker();
            // Re-freeze promptly instead of waiting for a possibly delayed alarm.
            void this.enqueue(() => this.onAlarm(ALARMS.borrow)).catch(() => undefined);
            return;
          }
          paint();
        }, 1000);
        return;
      }
      if (session.status === 'paused') {
        await browser.action.setBadgeBackgroundColor({ color: BADGE_COLORS.paused });
        await browser.action.setBadgeText({ text: 'II' });
        await browser.action.setTitle({ title: `TabFreezer — paused · “${session.goal}”` });
        return;
      }
      const remaining = Math.max(0, (session.endsAt ?? Date.now()) - Date.now());
      const minutes = Math.ceil(remaining / 60_000);
      await browser.action.setBadgeBackgroundColor({ color: BADGE_COLORS.focus });
      await browser.action.setBadgeText({ text: minutes > 99 ? '99+' : String(minutes) });
      await browser.action.setTitle({
        title: `TabFreezer — focusing on “${session.goal}” · ${formatClock(remaining)} left`,
      });
    } catch {
      // The badge is cosmetic.
    }
  }

  private async clearBorrowNotifications(): Promise<void> {
    try {
      await Promise.all([
        browser.notifications.clear(NOTIFICATION_IDS.borrow),
        browser.notifications.clear(NOTIFICATION_IDS.borrowWarn),
      ]);
    } catch {
      // ignore
    }
  }

  private async notifyBorrowStarted(session: Session): Promise<void> {
    if (!session.borrow) return;
    try {
      await browser.notifications.clear(NOTIFICATION_IDS.borrowWarn).catch(() => undefined);
      const settings = await readSettings();
      if (!settings.notifications) return;
      const { host } = session.borrow;
      const message = session.autoPaused
        ? `${host} is thawed for ${formatClock(BORROW_MS)}. Your focus clock is paused while borrowed and resumes automatically when the timer ends.`
        : `${host} is thawed for ${formatClock(BORROW_MS)}. Your focus clock stays paused until you resume it.`;
      await browser.notifications.create(NOTIFICATION_IDS.borrow, {
        type: 'basic',
        iconUrl: browser.runtime.getURL('/icon/128.png'),
        title: `Borrowed tab — ${formatClock(BORROW_MS)} on the clock`,
        message,
      });
    } catch {
      // Notifications can be disabled at the OS level; never fail a borrow over it.
    }
  }

  private async notifyBorrowWarning(session: Session): Promise<void> {
    if (!session.borrow) return;
    try {
      const settings = await readSettings();
      if (!settings.notifications) return;
      await browser.notifications.create(NOTIFICATION_IDS.borrowWarn, {
        type: 'basic',
        iconUrl: browser.runtime.getURL('/icon/128.png'),
        title: '1 minute left on your borrowed tab',
        message: `${session.borrow.host} freezes again in about a minute. Finish what you borrowed it for — the focus clock resumes when it does.`,
      });
    } catch {
      // ignore
    }
  }

  private async notifyComplete(entry: HistoryEntry): Promise<void> {
    try {
      const settings = await readSettings();
      if (!settings.notifications) return;
      const distractions = entry.resistedCount;
      const tail =
        distractions === 0
          ? 'No distractions interrupted you.'
          : `${distractions} distraction${distractions === 1 ? '' : 's'} stayed on ice.`;
      await browser.notifications.create(`tf-complete-${entry.id}`, {
        type: 'basic',
        iconUrl: browser.runtime.getURL('/icon/128.png'),
        title: 'Focus session complete',
        message: `“${entry.goal}” — ${formatDuration(entry.focusedMs)} focused. ${tail}`,
      });
    } catch {
      // Notifications can be disabled at the OS level; never fail a session over it.
    }
  }

  // ----------------------------------------------------------------- sounds

  /**
   * Play one of the bundled chimes when the user has sounds enabled.
   * Chrome MV3 service workers have no DOM, so audio plays in an offscreen
   * document. Firefox MV3 background scripts run in a hidden page that can
   * play the audio directly.
   */
  private async playSound(sound: AlertSound): Promise<void> {
    try {
      const settings = await readSettings();
      if (!settings.sounds) return;
      const offscreen = (browser as unknown as { offscreen?: OffscreenApi }).offscreen;
      if (offscreen) {
        const ready = await this.ensureOffscreen(offscreen);
        if (ready && (await this.sendToOffscreen(sound))) return;
        this.offscreenPromise = null;
      }
      this.playInBackgroundPage(sound);
    } catch {
      // Sound is a convenience; never let it fail a session or borrow transition.
    }
  }

  private ensureOffscreen(offscreen: OffscreenApi): Promise<boolean> {
    if (!this.offscreenPromise) {
      this.offscreenPromise = (async () => {
        try {
          if (offscreen.hasDocument && (await offscreen.hasDocument())) return true;
        } catch {
          // hasDocument() is unavailable on older Chrome versions.
        }
        try {
          await offscreen.createDocument({
            url: browser.runtime.getURL('/offscreen.html'),
            reasons: ['AUDIO_PLAYBACK'],
            justification: 'Play short local chimes when a focus session or borrowed tab ends.',
          });
          return true;
        } catch {
          try {
            if (offscreen.hasDocument) return await offscreen.hasDocument();
          } catch {
            // ignore
          }
          // A document may already exist from an earlier sound trigger.
          return true;
        }
      })();
    }
    return this.offscreenPromise;
  }

  private async sendToOffscreen(sound: AlertSound): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = (await browser.runtime.sendMessage({
          type: SOUND_MESSAGE_TYPE,
          sound,
        })) as { ok?: boolean } | undefined;
        if (response?.ok) return true;
      } catch {
        // The offscreen page may still be loading its script; retry once.
      }
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 120));
    }
    return false;
  }

  private playInBackgroundPage(sound: AlertSound): void {
    if (typeof Audio === 'undefined') return;
    try {
      const audio = new Audio(browser.runtime.getURL(SOUND_FILES[sound]));
      audio.preload = 'auto';
      audio.volume = 0.9;
      const cleanup = () => {
        this.activeAudio.delete(audio);
      };
      audio.addEventListener('ended', cleanup);
      audio.addEventListener('error', cleanup);
      this.activeAudio.add(audio);
      void audio.play().catch(cleanup);
    } catch {
      // Audio is unavailable or blocked; stay silent.
    }
  }

  /** End the session, record it, thaw everything, and optionally notify. */
  private async complete(session: Session, now: number, reason: EndReason): Promise<HistoryEntry> {
    const { entry } = finishSession(session, now, reason);
    const history = await readHistory();
    await writeHistory(appendHistory(history, entry, now));
    await writeSession(null);
    await clearLiveMarker();
    await this.clearAlarms();
    await this.clearBorrowNotifications();
    await this.setBadge(null);
    await this.thawAll();
    if (entry.completed) await this.notifyComplete(entry);
    void this.playSound('session-end');
    return entry;
  }

  private async onInstalled(reason: string): Promise<void> {
    const settings = await readSettings();
    if (reason === 'install' && !settings.onboardingComplete) {
      try {
        await browser.tabs.create({ url: browser.runtime.getURL(`/${ONBOARDING_PAGE}`) });
      } catch {
        // Opening the tour is best-effort.
      }
    }
    await this.loadContext();
  }

  // -------------------------------------------------------------- listeners

  private async onAlarm(name: string): Promise<void> {
    const { session } = await this.loadContext();
    if (!session) {
      await this.clearAlarms();
      return;
    }
    const now = Date.now();

    if (name === ALARMS.borrowWarn) {
      if (session.borrow && session.borrow.expiresAt > now) {
        await this.notifyBorrowWarning(session);
      }
      return;
    }

    if (name === ALARMS.borrow) {
      const { session: next, expiredTabId } = expireBorrow(session, now);
      if (expiredTabId === null) return;
      await writeSession(next);
      await browser.alarms.clear(ALARMS.borrow);
      await browser.alarms.clear(ALARMS.borrowWarn);
      await this.clearBorrowNotifications();
      const settings = await readSettings();
      const tab = await this.getTab(expiredTabId);
      if (tab) {
        // Re-freeze wherever the borrowed tab is now, unless it became exempt.
        await this.freezeIfEligible(tab, next, settings);
      }
      // The auto-paused focus clock resumes here, with a new end deadline.
      await this.syncAlarms(next);
      await this.setBadge(next);
      void this.playSound('borrow-end');
      return;
    }

    if (name === ALARMS.heartbeat) {
      let current = session;
      if (session.status === 'running') {
        const { session: ticked, completed } = tickSession(session, now);
        if (completed) {
          await this.complete(session, now, 'timer-complete');
          return;
        }
        await writeSession(ticked);
        await writeLiveMarker(ticked.id);
        current = ticked;
      } else {
        await writeLiveMarker(session.id);
      }
      await this.syncAlarms(current);
      // Keeps the borrow countdown ticker alive if the worker was suspended.
      await this.setBadge(current);
    }
  }

  /**
   * Give a restarted session its focus tab: the first real web page the user
   * actually opens or switches to. Restored background tabs (including pinned
   * tabs whose pinned flag may arrive a moment later) must not be adopted, so
   * only active, unpinned pages qualify. Other eligible tabs are iced right away.
   */
  private async adoptFocusTab(session: Session, tab: TabLike): Promise<void> {
    if (tab.id === undefined) return;
    const next: Session = {
      ...session,
      focusTabId: tab.id,
      focusWindowId: tab.windowId ?? null,
    };
    await writeSession(next);
    const settings = await readSettings();
    const base = this.shieldBase();
    for (const candidate of await this.getAllTabs()) {
      if (candidate.id === undefined || candidate.id === next.focusTabId) continue;
      if (isShieldUrl(candidate.url, base)) continue;
      await this.freezeIfEligible(candidate, next, settings);
    }
  }

  private async onTabCreated(tab: TabLike): Promise<void> {
    const { session, settings } = await this.loadContext();
    if (!session || tab.id === undefined) return;

    const url = tab.pendingUrl ?? tab.url;
    if (session.focusTabId === -1) {
      if (tab.active && !tab.pinned && isFreezableUrl(url)) {
        await this.adoptFocusTab(session, { ...tab, url });
      }
      return;
    }

    if (tab.id === session.focusTabId) return;
    if (!isFreezableUrl(url)) return;
    await this.freezeIfEligible({ ...tab, url }, session, settings);
  }

  private async onTabActivated(tabId: number): Promise<void> {
    const { session } = await this.loadContext();
    if (!session || session.focusTabId !== -1) return;
    const tab = await this.getTab(tabId);
    if (!tab || tab.pinned || !isFreezableUrl(tab.url)) return;
    await this.adoptFocusTab(session, tab);
  }

  private async onTabUpdated(tabId: number, changeInfo: UpdateInfo, tab: TabLike): Promise<void> {
    const { session, settings } = await this.loadContext();
    if (!session) return;
    const base = this.shieldBase();

    // A restarted session still waiting for a focus tab adopts the first web
    // page the user opens in the active tab instead of freezing it.
    if (session.focusTabId === -1) {
      const candidate = changeInfo.url ?? tab.url;
      if (tab.active && !tab.pinned && isFreezableUrl(candidate)) {
        await this.adoptFocusTab(session, { ...tab, id: tabId, url: candidate });
        return;
      }
    }

    // Pinning a frozen tab makes it exempt: bring it back.
    if (changeInfo.pinned === true && isShieldUrl(tab.url, base)) {
      await this.restoreShieldTab({ ...tab, id: tabId });
      return;
    }

    if (tabId === session.focusTabId) return;
    if (session.borrow?.tabId === tabId) return;

    const url = changeInfo.url ?? tab.url;
    if (!isFreezableUrl(url) || !url) return;
    if (isShieldUrl(url, base)) return;
    if (tab.pinned) return;
    if (isAllowlisted(url, settings.allowlist)) return;

    await this.freezeIfEligible({ ...tab, id: tabId, url }, session, settings);
  }

  private async onTabRemoved(tabId: number): Promise<void> {
    const { session } = await this.loadContext();
    if (!session) return;

    if (session.focusTabId === tabId) {
      await this.complete(session, Date.now(), 'focus-tab-closed');
      return;
    }

    let next = session;
    const now = Date.now();
    if (next.borrow?.tabId === tabId) {
      next = clearBorrow(next, now);
      await browser.alarms.clear(ALARMS.borrow);
      await browser.alarms.clear(ALARMS.borrowWarn);
      await this.clearBorrowNotifications();
    }
    if (String(tabId) in next.shieldPings) {
      next = { ...next, shieldPings: withoutPing(next.shieldPings, tabId) };
    }
    if (next !== session) {
      await writeSession(next);
      await this.syncAlarms(next);
      await this.setBadge(next);
    }
  }

  // -------------------------------------------------------------- messages

  private async onMessage(raw: unknown, sender: SenderLike): Promise<Response<unknown>> {
    try {
      if (typeof raw !== 'object' || raw === null || typeof (raw as { type?: unknown }).type !== 'string') {
        return fail('Unknown request.');
      }
      const message = raw as { type: string } & Record<string, unknown>;
      switch (message.type) {
        case 'tf:get-state':
          return ok(await this.getState());
        case 'tf:start-session':
          return ok(await this.startSession(message as unknown as StartSessionInput));
        case 'tf:pause-session':
          return ok(await this.pause());
        case 'tf:update-goal':
          return ok(await this.updateGoal(message.goal));
        case 'tf:resume-session':
          return ok(await this.resume());
        case 'tf:extend-session':
          return ok(await this.extend(Number(message.deltaMs)));
        case 'tf:end-session':
          return ok(await this.endEarly());
        case 'tf:focus-focus-tab':
          await this.focusFocusTab();
          return ok(true);
        case 'tf:get-shield-info':
          return ok(await this.getShieldInfo(sender));
        case 'tf:shield-view':
          return ok(await this.shieldView(sender));
        case 'tf:thaw-tab':
          await this.thawTab(sender);
          return ok(true);
        case 'tf:freeze-borrowed-tab':
          return ok(await this.freezeBorrowedTab());
        case 'tf:get-history':
          return ok(await this.getHistory());
        case 'tf:update-settings':
          return ok(await this.updateSettings(message.patch));
        case 'tf:clear-history':
          await writeHistory([]);
          return ok(await this.getHistory());
        default:
          return fail('Unknown request.');
      }
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'Something went wrong.');
    }
  }

  private async getState(): Promise<AppState> {
    const { session, settings } = await this.loadContext();
    const base = this.shieldBase();
    const [tabs, history] = await Promise.all([this.getAllTabs(), readHistory()]);
    const now = Date.now();
    const frozenCount = session ? tabs.filter((tab) => isShieldUrl(tab.url, base)).length : 0;
    const todayStart = startOfLocalDay(now);
    const today = history.filter((entry) => entry.startedAt >= todayStart);
    return {
      session: session ? toView(session) : null,
      settings,
      frozenCount,
      now,
      lastSession: history[0] ?? null,
      todayFocusMs: today.reduce((sum, entry) => sum + entry.focusedMs, 0),
      todaySessions: today.length,
      version: browser.runtime.getManifest().version,
    };
  }

  private async startSession(input: StartSessionInput): Promise<AppState> {
    const { session: existing, settings } = await this.loadContext();
    if (existing) throw new Error('A session is already running.');

    const goal = normalizeGoal(String(input.goal ?? ''));
    const durationMs = Number(input.durationMs);
    if (!isValidDuration(durationMs)) {
      throw new Error('Choose a duration between 1 minute and 10 hours.');
    }

    // Clear any shields left behind by an interrupted state.
    await this.thawAll();

    const base = this.shieldBase();
    const tabs = await this.getAllTabs();
    let focusTab: TabLike | undefined;
    if (typeof input.focusTabId === 'number') {
      focusTab = tabs.find((tab) => tab.id === input.focusTabId) ?? (await this.getTab(input.focusTabId));
    }
    if (!focusTab) {
      try {
        const win = (await browser.windows.getLastFocused({ populate: true })) as {
          tabs?: TabLike[];
        };
        const active = win.tabs?.find((tab) => tab.active);
        if (active) focusTab = active;
      } catch {
        // fall through with no focus tab; the first tab created becomes the focus tab
      }
    }

    const now = Date.now();
    const session = createSession(
      {
        goal,
        durationMs,
        focusTabId: focusTab?.id ?? -1,
        focusWindowId: focusTab?.windowId ?? input.focusWindowId ?? null,
      },
      now,
    );
    await writeSession(session);
    await writeLiveMarker(session.id);

    for (const tab of tabs) {
      if (tab.id === session.focusTabId) continue;
      await this.freezeIfEligible(tab, session, settings);
    }

    await this.syncAlarms(session);
    await this.setBadge(session);
    return this.getState();
  }

  private async pause(): Promise<AppState> {
    const { session } = await this.loadContext();
    if (!session) throw new Error('No active session.');
    const next = pauseSession(session, Date.now());
    if (next === session) return this.getState();
    await writeSession(next);
    await this.syncAlarms(next);
    await this.setBadge(next);
    return this.getState();
  }

  /** Edit the focus topic mid-session; clock, borrow state and tabs are untouched. */
  private async updateGoal(rawGoal: unknown): Promise<AppState> {
    if (typeof rawGoal !== 'string') throw new Error('Enter a focus topic.');
    const { session } = await this.loadContext();
    if (!session) throw new Error('No active session.');
    const next = renameSession(session, rawGoal);
    if (next !== session) {
      await writeSession(next);
      await this.setBadge(next);
    }
    return this.getState();
  }

  private async resume(): Promise<AppState> {
    const { session } = await this.loadContext();
    if (!session) throw new Error('No active session.');
    if (session.status === 'running') return this.getState();
    if (session.borrow) {
      throw new Error('The focus clock is paused while a tab is borrowed.');
    }
    const next = resumeSession(session, Date.now());
    await writeSession(next);
    await this.syncAlarms(next);
    await this.setBadge(next);
    return this.getState();
  }

  /** Re-freeze the borrowed tab now and resume the auto-paused focus clock. */
  private async freezeBorrowedTab(): Promise<AppState> {
    const { session } = await this.loadContext();
    if (!session) throw new Error('No active session.');
    if (!session.borrow) return this.getState();
    const now = Date.now();
    const borrowedTabId = session.borrow.tabId;
    const next = clearBorrow(session, now);
    await writeSession(next);
    await browser.alarms.clear(ALARMS.borrow);
    await browser.alarms.clear(ALARMS.borrowWarn);
    await this.clearBorrowNotifications();
    const settings = await readSettings();
    const tab = await this.getTab(borrowedTabId);
    if (tab) await this.freezeIfEligible(tab, next, settings);
    await this.syncAlarms(next);
    await this.setBadge(next);
    return this.getState();
  }

  private async extend(deltaMs: number): Promise<AppState> {
    const { session } = await this.loadContext();
    if (!session) throw new Error('No active session.');
    if (!isValidExtension(deltaMs)) {
      throw new Error(`You can extend by ${EXTEND_MIN_MINUTES} to ${EXTEND_MAX_MINUTES} minutes.`);
    }
    const next = extendSession(session, deltaMs, Date.now());
    await writeSession(next);
    await this.syncAlarms(next);
    await this.setBadge(next);
    return this.getState();
  }

  private async endEarly(): Promise<AppState> {
    const { session } = await this.loadContext();
    if (!session) return this.getState();
    await this.complete(session, Date.now(), 'ended-early');
    return this.getState();
  }

  private async focusFocusTab(): Promise<void> {
    const { session } = await this.loadContext();
    if (!session) throw new Error('No active session.');
    if (session.focusTabId < 0) throw new Error('There is no focus tab yet.');
    const tab = await this.getTab(session.focusTabId);
    if (!tab) throw new Error('The focus tab is no longer open.');
    await browser.tabs.update(session.focusTabId, { active: true });
    if (typeof tab.windowId === 'number') {
      try {
        await browser.windows.update(tab.windowId, { focused: true });
      } catch {
        // The tab is already active in its window.
      }
    }
  }

  private async getShieldInfo(sender: SenderLike): Promise<ShieldInfo> {
    const { session } = await this.loadContext();
    const base = this.shieldBase();
    const tabId = sender.tab?.id;
    let tab: TabLike | undefined = sender.tab;
    if (tabId !== undefined && !tab?.url) tab = await this.getTab(tabId);

    const originalUrl = parseOriginalUrl(tab?.url, base);
    const host = hostnameOf(originalUrl) ?? 'this page';
    const now = Date.now();

    if (!session) {
      return {
        active: false,
        goal: null,
        status: null,
        endsAt: null,
        remainingMs: 0,
        autoPaused: false,
        host,
        originalUrl,
        borrowed: false,
        borrowHost: null,
        borrowExpiresAt: null,
        frozenCount: 0,
        focusAvailable: false,
        now,
      };
    }

    const tabs = await this.getAllTabs();
    const frozenCount = tabs.filter((item) => isShieldUrl(item.url, base)).length;
    const focusAvailable = tabs.some(
      (item) => item.id !== undefined && item.id === session.focusTabId,
    );

    return {
      active: true,
      goal: session.goal,
      status: session.status,
      endsAt: session.endsAt,
      remainingMs: session.remainingMs,
      autoPaused: session.autoPaused,
      host,
      originalUrl,
      borrowed: session.borrow?.tabId === tabId,
      borrowHost: session.borrow?.host ?? null,
      borrowExpiresAt: session.borrow?.expiresAt ?? null,
      frozenCount,
      focusAvailable,
      now,
    };
  }

  private async shieldView(sender: SenderLike): Promise<boolean> {
    const { session } = await this.loadContext();
    const tabId = sender.tab?.id;
    if (!session || tabId === undefined) return false;
    const next = recordShieldPing(session, tabId, Date.now());
    if (next !== session) await writeSession(next);
    return true;
  }

  private async thawTab(sender: SenderLike): Promise<void> {
    const { session, settings } = await this.loadContext();
    const base = this.shieldBase();
    const tabId = sender.tab?.id;
    if (tabId === undefined) throw new Error('This page is not inside a tab.');

    const tab = await this.getTab(tabId);
    if (!session) {
      if (tab && isShieldUrl(tab.url, base)) await this.restoreShieldTab(tab);
      return;
    }
    if (!tab) throw new Error('That tab is no longer open.');

    const original = parseOriginalUrl(tab.url, base);
    if (!original) return; // Already thawed.

    if (tabId === session.focusTabId) {
      await this.navigate(tabId, original);
      return;
    }

    const now = Date.now();
    const host = hostnameOf(original) ?? 'this tab';
    const { session: borrowed, previousTabId, changed } = startBorrow(
      session,
      tabId,
      host,
      now,
      BORROW_MS,
    );
    if (!changed) {
      await this.navigate(tabId, original);
      return;
    }

    // Only one borrowed tab at a time: put the previous one back on ice first.
    if (previousTabId !== null) {
      const previous = await this.getTab(previousTabId);
      if (previous) await this.freezeIfEligible(previous, borrowed, settings);
    }

    await writeSession(borrowed);
    await this.syncAlarms(borrowed);
    await this.setBadge(borrowed);
    await this.notifyBorrowStarted(borrowed);
    await this.navigate(tabId, original);
  }

  private async getHistory(): Promise<HistoryPayload> {
    const now = Date.now();
    const entries = pruneHistory(await readHistory(), now, HISTORY_RETENTION_DAYS);
    return { entries, now };
  }

  private async updateSettings(patch: unknown): Promise<Settings> {
    const current = await readSettings();
    const value = (typeof patch === 'object' && patch !== null ? patch : {}) as {
      allowlist?: unknown;
      notifications?: unknown;
      sounds?: unknown;
      appearance?: unknown;
      onboardingComplete?: unknown;
    };

    let next: Settings = { ...current };
    if (Array.isArray(value.allowlist)) {
      next.allowlist = normalizeAllowlist(
        value.allowlist.filter((item): item is string => typeof item === 'string'),
      );
    }
    if (typeof value.notifications === 'boolean') next.notifications = value.notifications;
    if (typeof value.sounds === 'boolean') next.sounds = value.sounds;
    if (APPEARANCES.includes(value.appearance as Appearance)) {
      next.appearance = value.appearance as Appearance;
    }
    if (typeof value.onboardingComplete === 'boolean') {
      next.onboardingComplete = value.onboardingComplete;
    }

    const allowlistChanged = !sameList(current.allowlist, next.allowlist);
    await writeSettings(next);

    if (allowlistChanged) {
      const { session } = await this.loadContext();
      if (session) await this.reconcileAllowlist(session, next);
    }
    return next;
  }

  /** Apply allowlist edits to tabs that are already open during a session. */
  private async reconcileAllowlist(session: Session, settings: Settings): Promise<void> {
    const base = this.shieldBase();
    const tabs = await this.getAllTabs();
    for (const tab of tabs) {
      if (tab.id === undefined) continue;
      if (tab.id === session.focusTabId || tab.id === session.borrow?.tabId || tab.pinned) continue;
      if (isShieldUrl(tab.url, base)) {
        const original = parseOriginalUrl(tab.url, base);
        if (original && isAllowlisted(original, settings.allowlist)) {
          await this.navigate(tab.id, original);
        }
      } else {
        await this.freezeIfEligible(tab, session, settings);
      }
    }
  }
}
