import { mulberry32, shuffleInPlace } from '../game/rng';
import { BANK_ANIMALS_GEO } from './bank-animals-geo';
import { BANK_HISTORY_FOOD_STORIES } from './bank-history-food-stories';
import { BANK_SPORT_SCIENCE } from './bank-sport-science';

/**
 * «❓ Κουίζ» question bank: original Greek questions, 4 options each,
 * exactly one correct. Picture-first for kids (emoji + 🔊 read-aloud).
 *
 * IMPORTANT: question ids are `${category}-${difficulty}-${nn}` by bank
 * order, and the SQL migration mirrors the per-category/difficulty
 * counts plus every question's correct option index
 * (quiz_question_count / quiz_correct_index). If you add, remove or
 * reorder questions, regenerate those SQL mirrors too — stored battles
 * reference ids. Appending at the end of a category/difficulty group is
 * the safe way to grow the bank.
 */

export type QuizCategory =
  | 'animals'
  | 'geography'
  | 'sports'
  | 'science'
  | 'history'
  | 'food'
  | 'stories';

export type QuizCategoryChoice = QuizCategory | 'all';
export type QuizDifficulty = 'kids' | 'family' | 'hard';

export interface QuizQuestionInput {
  category: QuizCategory;
  difficulty: QuizDifficulty;
  emoji: string;
  text: string;
  options: string[];
  /** Index into options of the single correct answer. */
  correct: number;
}

export interface QuizQuestion extends QuizQuestionInput {
  id: string;
}

export const QUIZ_CATEGORIES: Array<{
  id: QuizCategoryChoice;
  icon: string;
  label: string;
}> = [
  { id: 'all', icon: '🎲', label: 'Όλες' },
  { id: 'animals', icon: '🦁', label: 'Ζώα' },
  { id: 'geography', icon: '🌍', label: 'Γεωγραφία' },
  { id: 'sports', icon: '⚽', label: 'Αθλητισμός' },
  { id: 'science', icon: '🔬', label: 'Επιστήμη' },
  { id: 'history', icon: '🏛️', label: 'Ιστορία & Ελλάδα' },
  { id: 'food', icon: '🍎', label: 'Φαγητό' },
  { id: 'stories', icon: '🎬', label: 'Παραμύθια & Ταινίες' },
];

export const QUIZ_DIFFICULTIES: Array<{
  id: QuizDifficulty;
  icon: string;
  label: string;
}> = [
  { id: 'kids', icon: '🟢', label: 'Παιδιά' },
  { id: 'family', icon: '🟡', label: 'Οικογενειακό' },
  { id: 'hard', icon: '🔴', label: 'Δύσκολο' },
];

export function categoryLabel(choice: QuizCategoryChoice): string {
  const found = QUIZ_CATEGORIES.find((category) => category.id === choice);
  return found ? `${found.icon} ${found.label}` : choice;
}

export function difficultyLabel(difficulty: QuizDifficulty): string {
  const found = QUIZ_DIFFICULTIES.find((entry) => entry.id === difficulty);
  return found ? `${found.icon} ${found.label}` : difficulty;
}

export function isQuizCategoryChoice(value: unknown): value is QuizCategoryChoice {
  return QUIZ_CATEGORIES.some((category) => category.id === value);
}

export function isQuizDifficulty(value: unknown): value is QuizDifficulty {
  return QUIZ_DIFFICULTIES.some((entry) => entry.id === value);
}

/** Seconds per question: gentle for kids, snappy otherwise. */
export function quizSecondsPerQuestion(difficulty: QuizDifficulty): number {
  return difficulty === 'kids' ? 20 : 15;
}

export const QUIZ_QUESTIONS_PER_MATCH = 10;
/** Reveal pause between battle questions, in seconds (mirrors SQL). */
export const QUIZ_REVEAL_SECONDS = 4;

function assignIds(inputs: QuizQuestionInput[]): QuizQuestion[] {
  const counters = new Map<string, number>();
  return inputs.map((input) => {
    const key = `${input.category}-${input.difficulty}`;
    const next = (counters.get(key) ?? 0) + 1;
    counters.set(key, next);
    return { ...input, id: `${key}-${String(next).padStart(2, '0')}` };
  });
}

export const QUIZ_QUESTIONS: QuizQuestion[] = assignIds([
  ...BANK_ANIMALS_GEO,
  ...BANK_SPORT_SCIENCE,
  ...BANK_HISTORY_FOOD_STORIES,
]);

const BY_ID = new Map(QUIZ_QUESTIONS.map((question) => [question.id, question]));

export function questionById(id: string): QuizQuestion | null {
  return BY_ID.get(id) ?? null;
}

export function quizPool(
  category: QuizCategoryChoice,
  difficulty: QuizDifficulty,
): QuizQuestion[] {
  return QUIZ_QUESTIONS.filter(
    (question) =>
      question.difficulty === difficulty &&
      (category === 'all' || question.category === category),
  );
}

export interface QuizPick {
  question: QuizQuestion;
  /** Display order: indices into question.options. */
  optionOrder: number[];
  /** Position of the correct answer within optionOrder. */
  correctDisplayIndex: number;
}

/**
 * Deterministic match selection: same seed + category + difficulty
 * always yields the same questions in the same order with the same
 * option shuffles, without repeats within the match.
 */
export function pickQuizQuestions(
  category: QuizCategoryChoice,
  difficulty: QuizDifficulty,
  seed: number,
  count: number = QUIZ_QUESTIONS_PER_MATCH,
): QuizPick[] {
  const rng = mulberry32(Math.trunc(seed) >>> 0);
  const pool = shuffleInPlace([...quizPool(category, difficulty)], rng);
  return pool.slice(0, Math.max(0, count)).map((question) => {
    const optionOrder = shuffleInPlace([0, 1, 2, 3], rng);
    return {
      question,
      optionOrder,
      correctDisplayIndex: optionOrder.indexOf(question.correct),
    };
  });
}

/**
 * Points for one answer: 100 base + up to 100 speed bonus scaled by
 * the time left. Mirrors the SQL scoring in the quiz migration.
 */
export function quizPoints(
  correct: boolean,
  remainingMs: number,
  totalMs: number,
): number {
  if (!correct || totalMs <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, remainingMs / totalMs));
  return 100 + Math.round(100 * ratio);
}

/** Solo streak bonus: +10 per consecutive correct, capped at +50. */
export function quizStreakBonus(streak: number): number {
  return Math.min(50, Math.max(0, streak) * 10);
}

const OPTION_LETTERS = ['Α', 'Β', 'Γ', 'Δ'];

/** 🔊 Reads the question and its (display-ordered) options aloud. */
export function speakQuestion(pick: QuizPick): void {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const options = pick.optionOrder
      .map(
        (optionIndex, displayIndex) =>
          `${OPTION_LETTERS[displayIndex]}. ${pick.question.options[optionIndex] ?? ''}`,
      )
      .join('. ');
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(
      `${pick.question.text} ${options}`,
    );
    utterance.lang = 'el-GR';
    utterance.rate = 0.92;
    const voice = synth
      .getVoices()
      .find((candidate) => candidate.lang.toLowerCase().startsWith('el'));
    if (voice) utterance.voice = voice;
    synth.speak(utterance);
  } catch {
    // Speech is a bonus; never break the game over it.
  }
}
