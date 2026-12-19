/**
 * Keeps every UI page in sync with the appearance setting.
 *
 * The setting is stored in browser.storage.local. CSS decides the active palette
 * from the `data-theme` attribute on <html> ("light" / "dark" force a palette;
 * "system" or no attribute follows prefers-color-scheme).
 */
import { browser } from 'wxt/browser';
import { STORAGE_KEYS } from '@/lib/constants';
import { normalizeAppearance } from '@/lib/storage';
import type { Appearance } from '@/lib/types';

export function applyAppearance(appearance: Appearance): void {
  document.documentElement.dataset.theme = appearance;
}

function readStoredAppearance(raw: unknown): Appearance {
  if (typeof raw !== 'object' || raw === null) return 'system';
  return normalizeAppearance((raw as { appearance?: unknown }).appearance);
}

/** Apply the saved appearance immediately and follow later settings changes live. */
export function startAppearanceSync(): void {
  void browser.storage.local
    .get(STORAGE_KEYS.settings)
    .then((stored) => applyAppearance(readStoredAppearance(stored[STORAGE_KEYS.settings])))
    .catch(() => applyAppearance('system'));

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(STORAGE_KEYS.settings in changes)) return;
    applyAppearance(readStoredAppearance(changes[STORAGE_KEYS.settings]?.newValue));
  });
}
