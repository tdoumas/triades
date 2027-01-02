import { DEFAULT_THEME, type ThemeId } from './themes';

/** Tiny generated sound effects via WebAudio — no audio files needed. */
let ctx: AudioContext | null = null;

export type SoundEffect =
  | 'pick'
  | 'match'
  | 'undo'
  | 'shuffle'
  | 'hint'
  | 'invalid'
  | 'win'
  | 'lose'
  | 'button'
  | 'themeChange'
  | 'whoosh'
  | 'thud'
  | 'correct'
  | 'wrong'
  | 'tick'
  | 'fanfare'
  | 'clue'
  | 'caseClose';

export interface SoundProfile {
  /** Multiplies every note frequency for the theme's overall register. */
  pitchScale: number;
  wave: OscillatorType;
  /** Relative gain of a high harmonic; higher values sound more bell-like. */
  harmonicGain: number;
  /** Harmonic frequency multiplier. */
  harmonicRatio: number;
  /** Multiplies note durations; shorter values feel more percussive. */
  decayScale: number;
  /** Master gain kept deliberately modest for phone speakers. */
  masterGain: number;
}

export const SOUND_PROFILES: Record<ThemeId, SoundProfile> = {
  // Bright, short pops.
  classic: {
    pitchScale: 1,
    wave: 'triangle',
    harmonicGain: 0.12,
    harmonicRatio: 2,
    decayScale: 0.9,
    masterGain: 0.9,
  },
  // Higher sine tones with a quiet inharmonic partial: bell/chime-like.
  wizard: {
    pitchScale: 1.189,
    wave: 'sine',
    harmonicGain: 0.32,
    harmonicRatio: 2.76,
    decayScale: 1.45,
    masterGain: 0.72,
  },
  // Lower, soft and percussive: marimba-like.
  forest: {
    pitchScale: 0.891,
    wave: 'sine',
    harmonicGain: 0.18,
    harmonicRatio: 3.01,
    decayScale: 0.72,
    masterGain: 0.82,
  },
  // Short square-wave blips: retro arcade-like.
  platform: {
    pitchScale: 1.059,
    wave: 'square',
    harmonicGain: 0.05,
    harmonicRatio: 2,
    decayScale: 0.62,
    masterGain: 0.5,
  },
  // Warm, bouncy pops, like a cheerful kitchen.
  food: {
    pitchScale: 0.943,
    wave: 'triangle',
    harmonicGain: 0.16,
    harmonicRatio: 2,
    decayScale: 0.8,
    masterGain: 0.88,
  },
  // Bright sleigh-bell chimes.
  christmas: {
    pitchScale: 1.335,
    wave: 'sine',
    harmonicGain: 0.38,
    harmonicRatio: 3.98,
    decayScale: 1.3,
    masterGain: 0.62,
  },
  // Deep gong/chime tones: sine with a strong inharmonic partial and a
  // long ringing decay.
  chinese: {
    pitchScale: 0.891,
    wave: 'sine',
    harmonicGain: 0.36,
    harmonicRatio: 2.99,
    decayScale: 1.65,
    masterGain: 0.66,
  },
};

interface Note {
  freq: number;
  offset: number;
  duration: number;
  gain?: number;
  wave?: OscillatorType;
  glideTo?: number;
}

const EFFECT_NOTES: Record<SoundEffect, Note[]> = {
  pick: [{ freq: 620, offset: 0, duration: 0.09, gain: 0.075, glideTo: 760 }],
  match: [
    { freq: 659, offset: 0, duration: 0.15, gain: 0.09 },
    { freq: 880, offset: 0.07, duration: 0.17, gain: 0.09 },
    { freq: 1318, offset: 0.14, duration: 0.22, gain: 0.085 },
  ],
  undo: [
    { freq: 740, offset: 0, duration: 0.1, gain: 0.065, glideTo: 620 },
    { freq: 520, offset: 0.08, duration: 0.14, gain: 0.065, glideTo: 440 },
  ],
  shuffle: [
    { freq: 440, offset: 0, duration: 0.09, gain: 0.06 },
    { freq: 554, offset: 0.055, duration: 0.09, gain: 0.06 },
    { freq: 659, offset: 0.11, duration: 0.09, gain: 0.06 },
    { freq: 880, offset: 0.165, duration: 0.13, gain: 0.055 },
  ],
  hint: [
    { freq: 988, offset: 0, duration: 0.12, gain: 0.06 },
    { freq: 1318, offset: 0.1, duration: 0.18, gain: 0.055 },
  ],
  invalid: [
    { freq: 220, offset: 0, duration: 0.11, gain: 0.055, wave: 'square', glideTo: 185 },
    { freq: 185, offset: 0.09, duration: 0.13, gain: 0.045, wave: 'square', glideTo: 165 },
  ],
  lose: [
    { freq: 392, offset: 0, duration: 0.22, gain: 0.085 },
    { freq: 311, offset: 0.16, duration: 0.26, gain: 0.085 },
    { freq: 262, offset: 0.34, duration: 0.36, gain: 0.085 },
  ],
  win: [523, 659, 784, 1046, 1318].map((freq, i) => ({
    freq,
    offset: i * 0.105,
    duration: 0.24,
    gain: 0.08,
  })),
  button: [{ freq: 720, offset: 0, duration: 0.07, gain: 0.05, glideTo: 820 }],
  whoosh: [
    { freq: 480, offset: 0, duration: 0.22, gain: 0.05, glideTo: 1450 },
  ],
  thud: [
    { freq: 150, offset: 0, duration: 0.16, gain: 0.11, wave: 'sine', glideTo: 72 },
    { freq: 96, offset: 0.02, duration: 0.2, gain: 0.07, wave: 'sine', glideTo: 58 },
  ],
  themeChange: [
    { freq: 587, offset: 0, duration: 0.13, gain: 0.065 },
    { freq: 880, offset: 0.08, duration: 0.15, gain: 0.065 },
    { freq: 1175, offset: 0.16, duration: 0.22, gain: 0.06 },
  ],
  // Quiz: bright two-note ding for a correct answer.
  correct: [
    { freq: 1046, offset: 0, duration: 0.16, gain: 0.09 },
    { freq: 1568, offset: 0.09, duration: 0.28, gain: 0.09 },
  ],
  // Quiz: low square buzz for a wrong answer.
  wrong: [
    { freq: 196, offset: 0, duration: 0.22, gain: 0.06, wave: 'square' },
    { freq: 185, offset: 0.05, duration: 0.22, gain: 0.05, wave: 'square' },
  ],
  // Quiz: short countdown tick for the last seconds.
  tick: [{ freq: 1175, offset: 0, duration: 0.06, gain: 0.055 }],
  // Detective: a low, mysterious two-note sting when a clue is found.
  clue: [
    { freq: 392, offset: 0, duration: 0.2, gain: 0.07, wave: 'triangle' },
    { freq: 311, offset: 0.14, duration: 0.34, gain: 0.07, wave: 'triangle' },
    { freq: 622, offset: 0.3, duration: 0.22, gain: 0.045, wave: 'sine' },
  ],
  // Detective: case-closed stamp — thud plus a resolving minor chord.
  caseClose: [
    { freq: 130, offset: 0, duration: 0.22, gain: 0.11, wave: 'sine', glideTo: 65 },
    { freq: 440, offset: 0.16, duration: 0.42, gain: 0.07, wave: 'triangle' },
    { freq: 523, offset: 0.16, duration: 0.42, gain: 0.06, wave: 'triangle' },
    { freq: 659, offset: 0.16, duration: 0.5, gain: 0.06, wave: 'triangle' },
    { freq: 880, offset: 0.34, duration: 0.45, gain: 0.05, wave: 'sine' },
  ],
  // Quiz: little trumpet-ish fanfare for the final result.
  fanfare: [
    { freq: 523, offset: 0, duration: 0.16, gain: 0.085, wave: 'triangle' },
    { freq: 523, offset: 0.16, duration: 0.16, gain: 0.085, wave: 'triangle' },
    { freq: 523, offset: 0.32, duration: 0.16, gain: 0.085, wave: 'triangle' },
    { freq: 659, offset: 0.48, duration: 0.42, gain: 0.09, wave: 'triangle' },
    { freq: 784, offset: 0.62, duration: 0.42, gain: 0.07, wave: 'triangle' },
    { freq: 1046, offset: 0.76, duration: 0.5, gain: 0.07, wave: 'triangle' },
  ],
};

export function getSoundProfile(theme: ThemeId): SoundProfile {
  return SOUND_PROFILES[theme] ?? SOUND_PROFILES[DEFAULT_THEME];
}

function ensureContext(): AudioContext | null {
  try {
    if (!ctx) {
      const AudioContextCtor =
        window.AudioContext ??
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextCtor) return null;
      ctx = new AudioContextCtor();
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    return ctx;
  } catch {
    return null;
  }
}

function playTone(audio: AudioContext, note: Note, profile: SoundProfile): void {
  const start = audio.currentTime + note.offset;
  const duration = note.duration * profile.decayScale;
  const peak = (note.gain ?? 0.08) * profile.masterGain;
  const amp = audio.createGain();
  amp.gain.setValueAtTime(0, start);
  amp.gain.linearRampToValueAtTime(peak, start + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  amp.connect(audio.destination);

  const partials = [
    { ratio: 1, gain: 1 },
    { ratio: profile.harmonicRatio, gain: profile.harmonicGain },
  ];
  for (const partial of partials) {
    const osc = audio.createOscillator();
    const partialAmp = audio.createGain();
    const freq = note.freq * profile.pitchScale * partial.ratio;
    osc.type = note.wave ?? profile.wave;
    osc.frequency.setValueAtTime(freq, start);
    if (note.glideTo) {
      osc.frequency.exponentialRampToValueAtTime(
        note.glideTo * profile.pitchScale * partial.ratio,
        start + duration,
      );
    }
    partialAmp.gain.setValueAtTime(partial.gain, start);
    osc.connect(partialAmp).connect(amp);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }
}

function playNoise(audio: AudioContext, profile: SoundProfile): void {
  // A very short filtered noise swish under the shuffle notes.
  const duration = 0.22;
  const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * duration), audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  }
  const source = audio.createBufferSource();
  const filter = audio.createBiquadFilter();
  const amp = audio.createGain();
  source.buffer = buffer;
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(900 * profile.pitchScale, audio.currentTime);
  filter.frequency.exponentialRampToValueAtTime(1800 * profile.pitchScale, audio.currentTime + duration);
  filter.Q.value = 0.8;
  amp.gain.setValueAtTime(0.018 * profile.masterGain, audio.currentTime);
  amp.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + duration);
  source.connect(filter).connect(amp).connect(audio.destination);
  source.start();
}

export function playSound(effect: SoundEffect, theme: ThemeId = DEFAULT_THEME): void {
  try {
    const audio = ensureContext();
    if (!audio) return;
    const profile = getSoundProfile(theme);
    for (const note of EFFECT_NOTES[effect]) playTone(audio, note, profile);
    if (effect === 'shuffle' || effect === 'whoosh') playNoise(audio, profile);
  } catch {
    // Audio is optional feedback; never let it interrupt the game.
  }
}

export const sounds = {
  pick(theme?: ThemeId): void {
    playSound('pick', theme);
  },
  match(theme?: ThemeId): void {
    playSound('match', theme);
  },
  undo(theme?: ThemeId): void {
    playSound('undo', theme);
  },
  shuffle(theme?: ThemeId): void {
    playSound('shuffle', theme);
  },
  hint(theme?: ThemeId): void {
    playSound('hint', theme);
  },
  invalid(theme?: ThemeId): void {
    playSound('invalid', theme);
  },
  lose(theme?: ThemeId): void {
    playSound('lose', theme);
  },
  win(theme?: ThemeId): void {
    playSound('win', theme);
  },
  button(theme?: ThemeId): void {
    playSound('button', theme);
  },
  themeChange(theme?: ThemeId): void {
    playSound('themeChange', theme);
  },
  whoosh(theme?: ThemeId): void {
    playSound('whoosh', theme);
  },
  thud(theme?: ThemeId): void {
    playSound('thud', theme);
  },
  correct(theme?: ThemeId): void {
    playSound('correct', theme);
  },
  wrong(theme?: ThemeId): void {
    playSound('wrong', theme);
  },
  tick(theme?: ThemeId): void {
    playSound('tick', theme);
  },
  fanfare(theme?: ThemeId): void {
    playSound('fanfare', theme);
  },
  clue(theme?: ThemeId): void {
    playSound('clue', theme);
  },
  caseClose(theme?: ThemeId): void {
    playSound('caseClose', theme);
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

// --- Background music -----------------------------------------------------
// Original generated loops (no audio files, no borrowed melodies): a soft
// bass line plus a sparse melody over a four-chord progression, with a
// different tempo/waveform per theme. Kept quiet under the sound effects.

export interface MusicProfile {
  tempo: number;
  root: number;
  wave: OscillatorType;
  bassWave: OscillatorType;
  /** Chord roots as semitone offsets from `root`, one per bar. */
  progression: number[];
  /** 64 eighth-note steps (8 bars); semitone offset from the bar chord, null = rest. */
  melody: Array<number | null>;
  /** Chord-pad tones (semitone offsets from the bar chord); default major triad. */
  padTones?: number[];
  /** Arpeggio tones per eighth-note step; default major arpeggio. */
  arpTones?: number[];
  gain: number;
}

export const MUSIC_PROFILES: Record<ThemeId, MusicProfile> = {
  // Relaxed, singable casual-puzzle loop: soft triangle melody over warm
  // chord pads, gentle eighth-note arpeggio underneath.
  classic: {
    tempo: 96,
    root: 261.63,
    wave: 'triangle',
    bassWave: 'sine',
    progression: [0, 9, 5, 7, 0, 9, 5, 7],
    melody: [
      16, null, 19, null, 24, null, 19, null,
      21, null, 19, null, 16, null, null, null,
      17, null, 21, null, 24, null, 21, null,
      19, null, 16, null, 14, null, null, null,
      16, null, 19, null, 24, null, 28, null,
      24, null, 21, null, 19, null, null, null,
      17, null, 19, null, 21, null, 19, null,
      16, null, null, null, null, null, null, null,
    ],
    gain: 0.15,
  },
  wizard: {
    tempo: 76,
    root: 220,
    wave: 'sine',
    bassWave: 'sine',
    progression: [0, 8, 3, 10, 0, 8, 5, 7],
    melody: [
      12, null, null, 15, null, null, 19, null,
      20, null, null, null, 19, null, 15, null,
      15, null, null, 19, null, null, 22, null,
      19, null, null, null, null, null, null, null,
      12, null, null, 15, null, null, 24, null,
      20, null, null, 19, null, null, 15, null,
      17, null, null, 15, null, null, 14, null,
      12, null, null, null, null, null, null, null,
    ],
    gain: 0.14,
  },
  forest: {
    tempo: 88,
    root: 196,
    wave: 'sine',
    bassWave: 'triangle',
    progression: [0, 5, 9, 7, 0, 5, 4, 7],
    melody: [
      16, null, 19, null, 24, null, 19, null,
      21, null, 24, null, 21, null, null, null,
      19, null, 24, null, 28, null, 24, null,
      23, null, 19, null, null, null, null, null,
      16, null, 19, null, 24, null, 26, null,
      24, null, 21, null, 19, null, null, null,
      21, null, 19, null, 16, null, 14, null,
      12, null, null, null, null, null, null, null,
    ],
    gain: 0.13,
  },
  platform: {
    tempo: 116,
    root: 261.63,
    wave: 'triangle',
    bassWave: 'triangle',
    progression: [0, 5, 7, 0, 9, 5, 7, 0],
    melody: [
      12, null, 16, null, 19, null, 16, null,
      17, null, 21, null, 24, null, 21, null,
      19, null, 23, null, 26, null, 23, null,
      24, null, null, null, 19, null, null, null,
      21, null, 24, null, 28, null, 24, null,
      17, null, 21, null, 24, null, 21, null,
      19, null, 23, null, 26, null, 23, null,
      24, null, null, null, null, null, null, null,
    ],
    gain: 0.11,
  },
  food: {
    tempo: 104,
    root: 233.08,
    wave: 'triangle',
    bassWave: 'sine',
    progression: [0, 5, 9, 7, 0, 5, 7, 0],
    melody: [
      12, null, 16, null, 19, null, 16, null,
      17, null, 16, null, 14, null, null, null,
      12, null, 16, null, 21, null, 19, null,
      16, null, null, null, null, null, null, null,
      19, null, 21, null, 24, null, 21, null,
      19, null, 16, null, 17, null, null, null,
      16, null, 14, null, 12, null, 14, null,
      12, null, null, null, null, null, null, null,
    ],
    gain: 0.13,
  },
  christmas: {
    tempo: 92,
    root: 261.63,
    wave: 'sine',
    bassWave: 'triangle',
    progression: [0, 9, 5, 7, 0, 9, 5, 7],
    melody: [
      19, null, 19, null, 19, null, null, null,
      19, null, 19, null, 19, null, null, null,
      19, null, 24, null, 16, null, 14, null,
      12, null, null, null, null, null, null, null,
      17, null, 17, null, 17, null, 17, null,
      17, null, 19, null, 19, null, 19, null,
      19, null, 17, null, 17, null, 19, null,
      21, null, null, null, 24, null, null, null,
    ],
    gain: 0.12,
  },
  // Original pentatonic loop (C D E G A): open-fifth pads and a sparse
  // plucked-style melody, festive without borrowing any tune.
  chinese: {
    tempo: 88,
    root: 261.63,
    wave: 'triangle',
    bassWave: 'sine',
    progression: [0, 0, 5, 5, 0, 0, 7, 0],
    melody: [
      16, null, 19, null, 21, null, 19, null,
      16, null, 14, null, 12, null, null, null,
      14, null, 16, null, 19, null, 21, null,
      24, null, 21, null, 19, null, null, null,
      16, null, 19, null, 24, null, 21, null,
      19, null, 16, null, 14, null, 16, null,
      21, null, 19, null, 16, null, 14, null,
      12, null, null, null, null, null, null, null,
    ],
    padTones: [7, 12, 19],
    arpTones: [12, 19, 24, 19, 12, 19, 21, 24],
    gain: 0.12,
  },
};

let musicTimer: number | null = null;
let musicGain: GainNode | null = null;
export type MusicKind = ThemeId | 'detective';

/** Original mysterious minor loop for «Ο Φάκελος του Αγνώστου»:
 * slow, sparse, low — played only during detective gameplay. */
export const DETECTIVE_MUSIC: MusicProfile = {
  tempo: 66,
  root: 220,
  wave: 'triangle',
  bassWave: 'sine',
  progression: [0, 0, -4, -2, 0, 0, 3, -2],
  melody: [
    12, null, null, 15, null, null, 14, null,
    12, null, null, null, null, null, 10, null,
    8, null, null, 12, null, null, 10, null,
    7, null, null, null, null, null, null, null,
    12, null, null, 15, null, null, 19, null,
    15, null, null, 14, null, null, 12, null,
    10, null, null, 12, null, null, 14, null,
    12, null, null, null, null, null, null, null,
  ],
  padTones: [3, 7, 12],
  arpTones: [12, 15, 19, 15, 12, 15, 14, 15],
  gain: 0.11,
};

function musicProfileOf(kind: MusicKind): MusicProfile {
  return kind === 'detective' ? DETECTIVE_MUSIC : MUSIC_PROFILES[kind];
}

let musicTheme: MusicKind = DEFAULT_THEME;
let musicStep = 0;
let nextStepAt = 0;

function musicNote(
  audio: AudioContext,
  freq: number,
  start: number,
  duration: number,
  wave: OscillatorType,
  peak: number,
): void {
  if (!musicGain) return;
  const osc = audio.createOscillator();
  const amp = audio.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(freq, start);
  amp.gain.setValueAtTime(0, start);
  amp.gain.linearRampToValueAtTime(peak, start + 0.02);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(amp).connect(musicGain);
  osc.start(start);
  osc.stop(start + duration + 0.05);
}

function scheduleMusic(): void {
  const audio = ctx;
  if (!audio || !musicGain) return;
  const profile = musicProfileOf(musicTheme);
  const stepDuration = 60 / profile.tempo / 2;
  while (nextStepAt < audio.currentTime + 0.3) {
    const bar = Math.floor(musicStep / 8) % profile.progression.length;
    const chord = profile.progression[bar] as number;
    const stepInBar = musicStep % 8;
    const chordFreq = (semitones: number) =>
      profile.root * Math.pow(2, (chord + semitones) / 12);
    if (stepInBar === 0 || stepInBar === 4) {
      musicNote(audio, chordFreq(0) / 2, nextStepAt, stepDuration * 3.8, profile.bassWave, 0.42);
    }
    if (stepInBar === 0) {
      // Warm chord pad under the melody for the whole bar.
      for (const tone of profile.padTones ?? [4, 7, 12]) {
        musicNote(audio, chordFreq(tone), nextStepAt, stepDuration * 7.6, 'sine', 0.07);
      }
    }
    // Gentle arpeggio keeps the loop moving without stealing attention.
    const arpTones = profile.arpTones ?? [12, 16, 19, 16, 12, 16, 19, 24];
    musicNote(
      audio,
      chordFreq(arpTones[stepInBar] as number),
      nextStepAt,
      stepDuration * 1.4,
      'sine',
      0.055,
    );
    const melodyNote = profile.melody[musicStep % profile.melody.length];
    if (melodyNote !== null && melodyNote !== undefined) {
      musicNote(audio, chordFreq(melodyNote), nextStepAt, stepDuration * 2.6, profile.wave, 0.3);
      // Soft harmony a third below, for a fuller melodic feel.
      musicNote(audio, chordFreq(melodyNote - 4), nextStepAt, stepDuration * 2.6, 'sine', 0.09);
    }
    musicStep += 1;
    nextStepAt += stepDuration;
  }
}

export function startMusic(theme: MusicKind = DEFAULT_THEME): void {
  try {
    const audio = ensureContext();
    if (!audio) return;
    musicTheme = theme;
    if (musicTimer !== null) return;
    musicGain = audio.createGain();
    musicGain.gain.setValueAtTime(0, audio.currentTime);
    musicGain.gain.linearRampToValueAtTime(
      musicProfileOf(theme).gain,
      audio.currentTime + 0.8,
    );
    musicGain.connect(audio.destination);
    musicStep = 0;
    nextStepAt = audio.currentTime + 0.06;
    scheduleMusic();
    musicTimer = window.setInterval(scheduleMusic, 120);
  } catch {
    // Music is optional; never interrupt the game.
  }
}

export function stopMusic(): void {
  if (musicTimer !== null) {
    window.clearInterval(musicTimer);
    musicTimer = null;
  }
  if (musicGain && ctx) {
    const gain = musicGain;
    gain.gain.cancelScheduledValues(ctx.currentTime);
    gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.35);
    window.setTimeout(() => gain.disconnect(), 450);
  }
  musicGain = null;
}

export function setMusicTheme(theme: ThemeId): void {
  musicTheme = theme;
  if (musicGain && ctx) {
    musicGain.gain.linearRampToValueAtTime(
      musicProfileOf(theme).gain,
      ctx.currentTime + 0.4,
    );
  }
}

export function isMusicPlaying(): boolean {
  return musicTimer !== null;
}
