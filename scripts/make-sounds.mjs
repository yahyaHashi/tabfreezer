// Generates the short local alert chimes as WAV files. No native dependencies.
// Run with: npm run sounds
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 44_100;
const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'sounds');

/**
 * Render a sum of notes into a mono 16-bit PCM WAV.
 * Each note is { freq, start, dur, gain?, decay?, attack?, bell?, wave? }.
 * `wave: 'beep'` uses a bright square-ish tone; the default is a soft bell.
 */
function renderWav(notes, duration) {
  const total = Math.ceil(duration * RATE);
  const samples = new Float32Array(total);

  for (const note of notes) {
    const first = Math.floor(note.start * RATE);
    const count = Math.floor(note.dur * RATE);
    const gain = note.gain ?? 0.42;
    const decay = note.decay ?? 3.4;
    const bell = note.bell ?? 0.32;
    const attackTime = note.attack ?? 0.012;
    for (let i = 0; i < count && first + i < total; i++) {
      const t = i / RATE;
      const attack = Math.min(1, t / attackTime);
      const release = Math.min(1, Math.max(0, (note.dur - t) / 0.04));
      const env = attack * Math.exp(-t * decay) * release;
      const phase = 2 * Math.PI * note.freq * t;
      const tone =
        note.wave === 'beep'
          ? // Odd harmonics make a sharp, alarm-like beep with no bell tail.
            Math.sin(phase) +
            Math.sin(3 * phase) / 3 +
            Math.sin(5 * phase) / 5
          : Math.sin(phase) +
            bell * Math.sin(2 * phase) * Math.exp(-t * 7) +
            bell * 0.35 * Math.sin(3 * phase) * Math.exp(-t * 11);
      samples[first + i] += tone * env * gain;
    }
  }

  // Normalize both cues to the same audible peak, safely below full scale, so
  // neither one ends up noticeably quieter than the other.
  let peak = 0;
  for (const value of samples) peak = Math.max(peak, Math.abs(value));
  const scale = peak > 0 ? 0.78 / peak : 1;

  const dataBytes = total * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(RATE, 24);
  buffer.writeUInt32LE(RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < total; i++) {
    const scaled = Math.max(-1, Math.min(1, samples[i] * scale));
    buffer.writeInt16LE(Math.round(scaled * 32767), 44 + i * 2);
  }
  return buffer;
}

// Session complete: a soft, rising bell arpeggio (C5 - E5 - G5 - C6).
const sessionEnd = renderWav(
  [
    { freq: 523.25, start: 0.0, dur: 0.95, gain: 0.4, decay: 3.0, attack: 0.02, bell: 0.22 },
    { freq: 659.25, start: 0.17, dur: 0.95, gain: 0.4, decay: 3.0, attack: 0.02, bell: 0.22 },
    { freq: 783.99, start: 0.34, dur: 1.0, gain: 0.4, decay: 2.8, attack: 0.02, bell: 0.22 },
    { freq: 1046.5, start: 0.54, dur: 1.25, gain: 0.46, decay: 2.1, attack: 0.02, bell: 0.2 },
  ],
  1.85,
);

// Borrow time over: an urgent electronic alert — three high beeps followed by
// two lower beeps. Square-ish, short and rhythmic, nothing like the soft
// completion bells.
const borrowEnd = renderWav(
  [
    { freq: 1174.66, start: 0.0, dur: 0.1, gain: 0.34, decay: 6.0, attack: 0.004, wave: 'beep' },
    { freq: 1174.66, start: 0.14, dur: 0.1, gain: 0.34, decay: 6.0, attack: 0.004, wave: 'beep' },
    { freq: 1174.66, start: 0.28, dur: 0.1, gain: 0.34, decay: 6.0, attack: 0.004, wave: 'beep' },
    { freq: 880.0, start: 0.46, dur: 0.16, gain: 0.38, decay: 5.0, attack: 0.004, wave: 'beep' },
    { freq: 880.0, start: 0.66, dur: 0.38, gain: 0.38, decay: 3.2, attack: 0.004, wave: 'beep' },
  ],
  1.1,
);

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(resolve(OUT_DIR, 'session-end.wav'), sessionEnd);
writeFileSync(resolve(OUT_DIR, 'borrow-end.wav'), borrowEnd);
console.log(`Wrote sounds to ${OUT_DIR}`);
