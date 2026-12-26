/**
 * Shared Greek text-to-speech helper (quiz 🔊, Lingo word, draw combo,
 * game-home instructions).
 *
 * Why this exists: on some Samsung devices (reported on a Galaxy Tab A7)
 * the default voice read Greek text letter by letter. That happens when
 * the utterance is spoken by a non-Greek voice, or when getVoices() is
 * still empty at first use and the engine falls back to its default.
 * So: explicitly pick a Greek voice (waiting for `voiceschanged` when
 * the list is not ready yet), always set lang='el-GR', and split long
 * text into sentence-sized utterances, which Samsung's engine handles
 * far more reliably than one long utterance.
 *
 * If the device has no Greek voice installed at all, we still speak
 * with lang='el-GR' and no explicit voice: some engines then switch to
 * a Greek voice themselves. Installing a Greek voice in the device TTS
 * settings remains the real fix in that case.
 */

function normalizeLang(lang: string): string {
  return lang.toLowerCase().replace(/_/g, '-');
}

/** Best available Greek voice, or null when none is installed. */
export function pickGreekVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  const greek = voices.filter((voice) =>
    normalizeLang(voice.lang).startsWith('el'),
  );
  if (greek.length === 0) return null;
  const score = (voice: SpeechSynthesisVoice): number => {
    let points = 0;
    if (normalizeLang(voice.lang) === 'el-gr') points += 4;
    if (/greek|ελλην/i.test(voice.name)) points += 2;
    if (voice.localService) points += 1;
    return points;
  };
  return [...greek].sort((a, b) => score(b) - score(a))[0] ?? null;
}

/**
 * Split text into sentence-sized chunks (keeping the punctuation), so
 * no single utterance is long enough to confuse weaker TTS engines.
 */
export function splitForSpeech(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const parts = clean.match(/[^.!?;·]+[.!?;·]*/g) ?? [clean];
  return parts.map((part) => part.trim()).filter(Boolean);
}

let voicesWaitToken = 0;

/** Speak Greek text aloud; never throws (speech is always a bonus). */
export function speakGreek(text: string, rate = 0.95): void {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const chunks = splitForSpeech(text);
    if (chunks.length === 0) return;
    synth.cancel();
    const token = ++voicesWaitToken;

    const speakNow = (): void => {
      if (token !== voicesWaitToken) return; // superseded / stopped
      const voice = pickGreekVoice(synth.getVoices());
      for (const chunk of chunks) {
        const utterance = new SpeechSynthesisUtterance(chunk);
        utterance.lang = 'el-GR';
        utterance.rate = rate;
        if (voice) utterance.voice = voice;
        synth.speak(utterance);
      }
    };

    if (synth.getVoices().length > 0) {
      speakNow();
      return;
    }
    // Voice list not ready yet (common on first use, esp. Samsung):
    // wait for it briefly instead of speaking with the wrong voice.
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      synth.removeEventListener?.('voiceschanged', finish);
      speakNow();
    };
    synth.addEventListener?.('voiceschanged', finish);
    window.setTimeout(finish, 600);
  } catch {
    // Speech is a bonus; never break the game over it.
  }
}

/** Stop any current/pending speech. */
export function stopSpeaking(): void {
  try {
    voicesWaitToken += 1;
    window.speechSynthesis?.cancel();
  } catch {
    // ignore
  }
}
