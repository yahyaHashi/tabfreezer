/** Typed message client used by the popup, options, onboarding and shield pages. */
import { browser } from 'wxt/browser';
import type {
  AppState,
  HistoryPayload,
  Response,
  Settings,
  ShieldInfo,
  StartSessionInput,
} from './types';

async function call<T>(message: Record<string, unknown>): Promise<T> {
  let response: Response<T> | undefined;
  try {
    response = (await browser.runtime.sendMessage(message)) as Response<T> | undefined;
  } catch (error) {
    const detail = error instanceof Error ? error.message : '';
    throw new Error(
      detail.includes('Receiving end does not exist')
        ? 'TabFreezer is waking up. Try again in a moment.'
        : detail || 'Could not reach TabFreezer.',
    );
  }
  if (!response) throw new Error('TabFreezer did not respond. Try reloading the extension.');
  if (!response.ok) throw new Error(response.error);
  return response.data;
}

export const api = {
  getState: () => call<AppState>({ type: 'tf:get-state' }),
  startSession: (input: StartSessionInput) =>
    call<AppState>({ type: 'tf:start-session', ...input }),
  pause: () => call<AppState>({ type: 'tf:pause-session' }),
  updateGoal: (goal: string) => call<AppState>({ type: 'tf:update-goal', goal }),
  resume: () => call<AppState>({ type: 'tf:resume-session' }),
  extend: (minutes: number) =>
    call<AppState>({ type: 'tf:extend-session', deltaMs: minutes * 60_000 }),
  endEarly: () => call<AppState>({ type: 'tf:end-session' }),
  focusFocusTab: () => call<boolean>({ type: 'tf:focus-focus-tab' }),
  getShieldInfo: () => call<ShieldInfo>({ type: 'tf:get-shield-info' }),
  shieldView: () => call<boolean>({ type: 'tf:shield-view' }),
  thawTab: () => call<boolean>({ type: 'tf:thaw-tab' }),
  freezeBorrowedTab: () => call<AppState>({ type: 'tf:freeze-borrowed-tab' }),
  getHistory: () => call<HistoryPayload>({ type: 'tf:get-history' }),
  updateSettings: (patch: Partial<Settings>) =>
    call<Settings>({ type: 'tf:update-settings', patch }),
  clearHistory: () => call<HistoryPayload>({ type: 'tf:clear-history' }),
};
