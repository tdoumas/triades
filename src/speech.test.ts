import { describe, expect, it } from 'vitest';
import { pickGreekVoice, splitForSpeech } from './speech';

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
