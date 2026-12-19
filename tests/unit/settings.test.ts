import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: {} } } }));

import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../../src/lib/constants';
import { defaultSettings, normalizeAppearance, normalizeSettings } from '../../src/lib/storage';

describe('appearance setting', () => {
  it('defaults to system', () => {
    expect(DEFAULT_SETTINGS.appearance).toBe('system');
    expect(defaultSettings().appearance).toBe('system');
  });

  it('accepts only system, light and dark', () => {
    expect(normalizeAppearance('system')).toBe('system');
    expect(normalizeAppearance('light')).toBe('light');
    expect(normalizeAppearance('dark')).toBe('dark');
  });

  it('falls back to system for missing or invalid values', () => {
    for (const raw of [undefined, null, '', 'auto', 'DARK', 'midnight', 1, {}, []]) {
      expect(normalizeAppearance(raw)).toBe('system');
    }
  });

  it('normalizes stored settings as a whole', () => {
    expect(normalizeSettings(undefined).appearance).toBe('system');
    expect(normalizeSettings({ appearance: 'dark' }).appearance).toBe('dark');
    expect(normalizeSettings({ appearance: 'light' }).appearance).toBe('light');
    expect(normalizeSettings({ appearance: 'sepia' }).appearance).toBe('system');
    expect(normalizeSettings({ appearance: 42 }).appearance).toBe('system');
  });

  it('keeps existing default behavior for other preferences', () => {
    const fallback = normalizeSettings(null);
    expect(fallback).toEqual({
      allowlist: DEFAULT_SETTINGS.allowlist,
      notifications: true,
      sounds: true,
      appearance: 'system',
      onboardingComplete: false,
    });
    expect(STORAGE_KEYS.settings).toBe('tf_settings_v1');
    expect(normalizeSettings({ notifications: false, appearance: 'dark', onboardingComplete: true })).toMatchObject({
      notifications: false,
      sounds: true,
      appearance: 'dark',
      onboardingComplete: true,
    });
  });
});
