/** Tiny generated sound effects via WebAudio — no audio files needed. */
let ctx: AudioContext | null = null;

function ensureContext(): AudioContext | null {
  try {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, startOffset: number, duration: number, type: OscillatorType = 'sine', gain = 0.12): void {
  const audio = ensureContext();
  if (!audio) return;
  const start = audio.currentTime + startOffset;
  const osc = audio.createOscillator();
  const amp = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  amp.gain.setValueAtTime(0, start);
  amp.gain.linearRampToValueAtTime(gain, start + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(amp).connect(audio.destination);
  osc.start(start);
  osc.stop(start + duration + 0.05);
}

export const sounds = {
  pick(): void {
    tone(620, 0, 0.09, 'triangle', 0.08);
  },
  match(): void {
    tone(659, 0, 0.14);
    tone(880, 0.07, 0.16);
    tone(1318, 0.14, 0.2);
  },
  shuffle(): void {
    tone(440, 0, 0.1, 'triangle', 0.07);
    tone(554, 0.06, 0.1, 'triangle', 0.07);
    tone(659, 0.12, 0.12, 'triangle', 0.07);
  },
  lose(): void {
    tone(392, 0, 0.22, 'sine', 0.1);
    tone(311, 0.16, 0.26, 'sine', 0.1);
    tone(262, 0.34, 0.34, 'sine', 0.1);
  },
  win(): void {
    [523, 659, 784, 1046].forEach((freq, i) => tone(freq, i * 0.11, 0.22));
  },
};

export function vibrate(pattern: number | number[], enabled: boolean): void {
  if (!enabled) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Vibration unsupported; ignore.
  }
}
