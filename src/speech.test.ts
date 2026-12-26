import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickGreekVoice, speakGreek, splitForSpeech, stopSpeaking } from './speech';

function voice(
  name: string,
  lang: string,
  localService = true,
): SpeechSynthesisVoice {
  return { name, lang, localService } as SpeechSynthesisVoice;
}

describe('pickGreekVoice', () => {
  it('returns null when no Greek voice is installed', () => {
    expect(
      pickGreekVoice([voice('English', 'en-US'), voice('Deutsch', 'de-DE')]),
    ).toBeNull();
    expect(pickGreekVoice([])).toBeNull();
  });

  it('prefers el-GR over other Greek variants', () => {
    const generic = voice('Greek', 'el');
    const gr = voice('Voice', 'el-GR');
    expect(pickGreekVoice([generic, gr])).toBe(gr);
  });

  it('handles underscore langs from Samsung engines', () => {
    const samsung = voice('Ελληνικά', 'el_GR');
    expect(pickGreekVoice([voice('English', 'en_US'), samsung])).toBe(
      samsung,
    );
  });
});

describe('splitForSpeech', () => {
  it('splits into sentences and normalizes whitespace', () => {
    expect(splitForSpeech('  Ποιο ζώο;   Α. Λιοντάρι. Β. Τίγρη. ')).toEqual([
      'Ποιο ζώο;',
      'Α.',
      'Λιοντάρι.',
      'Β.',
      'Τίγρη.',
    ]);
  });

  it('returns [] for empty text', () => {
    expect(splitForSpeech('   ')).toEqual([]);
  });
});

describe('stopSpeaking', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('cancels current speech and invalidates a pending voices wait', () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const speak = vi.fn();
    let voicesChanged: (() => void) | null = null;
    vi.stubGlobal('window', {
      speechSynthesis: {
        cancel,
        speak,
        getVoices: () => [],
        addEventListener: (_event: string, cb: () => void) => {
          voicesChanged = cb;
        },
        removeEventListener: () => undefined,
      },
      setTimeout,
    });
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        lang = '';
        rate = 1;
        voice: unknown = null;
        constructor(public text: string) {}
      },
    );

    speakGreek('Ποιο ζώο κάνει νιάου;');
    // Voice list not ready: speech is pending the voiceschanged wait.
    expect(speak).not.toHaveBeenCalled();
    stopSpeaking();
    expect(cancel).toHaveBeenCalled();
    // Even when voices arrive / the wait times out, nothing speaks.
    (voicesChanged as (() => void) | null)?.();
    vi.runAllTimers();
    expect(speak).not.toHaveBeenCalled();
  });
});
