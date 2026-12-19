import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALERT_SOUNDS, isAlertSound, SOUND_FILES } from '../../src/lib/sounds';

describe('alert sounds', () => {
  it('recognizes exactly the bundled sound names', () => {
    expect(isAlertSound('session-end')).toBe(true);
    expect(isAlertSound('borrow-end')).toBe(true);
    expect(isAlertSound('warning')).toBe(false);
    expect(isAlertSound(null)).toBe(false);
    expect(isAlertSound(undefined)).toBe(false);
  });

  it('has a distinct bundled WAV file for every sound', () => {
    const files = new Set<string>();
    const contents: Buffer[] = [];
    for (const sound of ALERT_SOUNDS) {
      const relative = SOUND_FILES[sound];
      files.add(relative);
      const file = path.resolve(process.cwd(), 'public', relative.replace(/^\//, ''));
      expect(existsSync(file)).toBe(true);
      const bytes = readFileSync(file);
      contents.push(bytes);
      expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(bytes.subarray(8, 12).toString('ascii')).toBe('WAVE');
      expect(bytes.length).toBeGreaterThan(10_000);
    }
    expect(files.size).toBe(ALERT_SOUNDS.length);
    expect(new Set(contents.map((bytes) => bytes.toString('base64'))).size).toBe(contents.length);
  });
});
