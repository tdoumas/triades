#!/usr/bin/env node
/**
 * Regenerates the mirrored Lingo word pools inside the latest
 * pool migration from the TypeScript word lists, so client and
 * server can never drift apart.
 *
 * Usage:
 *   node scripts/generate-lingo-sql.mjs           # print SQL block
 *   node scripts/generate-lingo-sql.mjs --write   # update migration
 *
 * The block between the BEGIN/END GENERATED markers in
 * supabase/migrations/20261225200000_lingo_dictionary.sql is
 * replaced, and the KIDS5 block in
 * supabase/migrations/20261227094500_lingo_kids5.sql (the 🧒
 * Παιδιά 5 pool + categories + full answer-pool function). Answer order is significant (server picks by index;
 * kids categories are index-aligned), so lists are append-only.
 * Kids answers are the easy subset (rubric in src/lingo/words.ts,
 * duplicated here and cross-checked by src/lingo/words.test.ts
 * counts). Allowed guesses include the Greek dictionary
 * (src/lingo/dictionary.ts, dictionary-el-gr, GPL-2.0 OR
 * LGPL-2.1 OR MPL-1.1) stored as concatenated strings.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATION = join(
  root,
  'supabase/migrations/20261225200000_lingo_dictionary.sql',
);
const BEGIN = '-- BEGIN GENERATED LINGO POOLS';
const END = '-- END GENERATED LINGO POOLS';
const KIDS5_MIGRATION = join(
  root,
  'supabase/migrations/20261227094500_lingo_kids5.sql',
);
const KIDS5_BEGIN = '-- BEGIN GENERATED KIDS5 POOLS';
const KIDS5_END = '-- END GENERATED KIDS5 POOLS';

function readWords(file, exportName) {
  const source = readFileSync(join(root, 'src/lingo', file), 'utf8');
  const start = source.indexOf(`export const ${exportName}`);
  if (start < 0) throw new Error(`${exportName} not found in ${file}`);
  const end = source.indexOf('];', start);
  const block = source.slice(start, end);
  return [...block.matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

function readKids(file = 'words-kids.ts', exportName = 'KIDS_ANSWERS') {
  const source = readFileSync(join(root, 'src/lingo', file), 'utf8');
  const start = source.indexOf(`export const ${exportName}`);
  const end = source.indexOf('];', start);
  const block = source.slice(start, end);
  const pairs = [...block.matchAll(/\['([^']+)',\s*'([^']+)'\]/g)].map(
    (match) => [match[1], match[2]],
  );
  if (pairs.length === 0) throw new Error('No kids answers parsed');
  return pairs;
}

function readKidsRanks(
  file = 'kids-frequency.ts',
  exportName = 'KIDS_FREQUENCY_RANK',
) {
  const source = readFileSync(join(root, 'src/lingo', file), 'utf8');
  const start = source.indexOf(`export const ${exportName}`);
  const end = source.indexOf('];', start);
  return [...source.slice(start, end).matchAll(/^\s*(-?\d+),/gm)].map(
    (match) => Number(match[1]),
  );
}

function readDictionary(length) {
  const source = readFileSync(join(root, 'src/lingo/dictionary.ts'), 'utf8');
  const start = source.indexOf(`export const DICTIONARY_${length}`);
  if (start < 0) throw new Error(`DICTIONARY_${length} not found`);
  const end = source.indexOf(';', start);
  const joined = [...source.slice(start, end).matchAll(/'([^']+)'/g)]
    .map((match) => match[1])
    .join('');
  if (joined.length % length !== 0) {
    throw new Error(`DICTIONARY_${length} length not a multiple`);
  }
  return joined;
}

// Kids easy-subset rubric — keep in sync with src/lingo/words.ts.
const CATEGORY_POINTS = {
  '🐾': 3, '🍎': 3, '🏠': 3, '🌿': 3, '🙂': 3, '👕': 3,
  '🎨': 2, '🚗': 2, '☀️': 1, '💭': 0,
};
const DIGRAPHS = ['ΟΥ', 'ΕΙ', 'ΟΙ', 'ΑΙ', 'ΥΙ', 'ΜΠ', 'ΝΤ', 'ΓΚ', 'ΤΣ', 'ΤΖ'];
const DENYLIST = new Set(['ΦΥΣΗ', 'ΨΥΧΗ', 'ΦΩΝΗ', 'ΣΤΑΡ']);
function kidsScore(word, category, rank) {
  let score = CATEGORY_POINTS[category] ?? 0;
  if (rank >= 0) score += rank < 2000 ? 3 : rank < 6000 ? 2 : rank < 15000 ? 1 : 0;
  for (const digraph of DIGRAPHS) if (word.includes(digraph)) score -= 1;
  if (/(.)\1/.test(word)) score -= 1;
  if (DENYLIST.has(word)) score -= 3;
  return score;
}

function validate(name, words, length) {
  const seen = new Set();
  for (const word of words) {
    if (!/^[Α-Ω]+$/.test(word) || [...word].length !== length) {
      throw new Error(`${name}: invalid word ${word}`);
    }
    if (seen.has(word)) throw new Error(`${name}: duplicate ${word}`);
    seen.add(word);
  }
}

function sqlArray(words) {
  const lines = [];
  for (let i = 0; i < words.length; i += 6) {
    lines.push(
      '      ' +
        words
          .slice(i, i + 6)
          .map((word) => `'${word.replaceAll("'", "''")}'`)
          .join(', '),
    );
  }
  return `array[\n${lines.join(',\n')}\n    ]`;
}

/** Big concatenated dictionary string as SQL literal chunks. */
function sqlJoined(joined, length) {
  const lines = [];
  for (let i = 0; i < joined.length; i += length * 12) {
    lines.push(`      '${joined.slice(i, i + length * 12)}'`);
  }
  return lines.join(' ||\n');
}

const kidsPairs = readKids();
const kidsRanks = readKidsRanks();
if (kidsRanks.length !== kidsPairs.length) {
  throw new Error('kids frequency ranks misaligned');
}
const kidsEasy = kidsPairs.filter(
  ([word, category], index) => kidsScore(word, category, kidsRanks[index]) >= 4,
);
const kidsAnswers = kidsEasy.map(([word]) => word);
const kidsCategories = kidsEasy.map(([, emoji]) => emoji);
const kidsAll = kidsPairs.map(([word]) => word);
const kids5Pairs = readKids('words-kids5.ts', 'KIDS5_ANSWERS');
const kids5Ranks = readKidsRanks(
  'kids5-frequency.ts',
  'KIDS5_FREQUENCY_RANK',
);
if (kids5Ranks.length !== kids5Pairs.length) {
  throw new Error('kids5 frequency ranks misaligned');
}
const kids5Easy = kids5Pairs.filter(
  ([word, category], index) => kidsScore(word, category, kids5Ranks[index]) >= 4,
);
const kids5Answers = kids5Easy.map(([word]) => word);
const kids5Categories = kids5Easy.map(([, emoji]) => emoji);
const kidsExtra = readWords('words-kids.ts', 'KIDS_EXTRA');
const familyAnswers = readWords('words-family.ts', 'FAMILY_ANSWERS');
const familyExtra = readWords('words-family.ts', 'FAMILY_EXTRA');
const hardAnswers = readWords('words-hard.ts', 'HARD_ANSWERS');
const hardExtra = readWords('words-hard.ts', 'HARD_EXTRA');
const dictionary = { 4: readDictionary(4), 5: readDictionary(5), 6: readDictionary(6) };

validate('KIDS_EASY', kidsAnswers, 4);
validate('KIDS5_EASY', kids5Answers, 5);
validate('FAMILY_ANSWERS', familyAnswers, 5);
validate('HARD_ANSWERS', hardAnswers, 6);

function allowedCase(difficulty, curated, length) {
  return `    when '${difficulty}' then ${sqlArray(curated)} || public.lingo_dictionary_words(${length})`;
}

const block = `${BEGIN}
-- Generated by scripts/generate-lingo-sql.mjs from src/lingo/*.ts
-- (kids easy subset ${kidsAnswers.length} of ${kidsPairs.length} answers,
--  family ${familyAnswers.length}, hard ${hardAnswers.length};
--  dictionary 4=${dictionary[4].length / 4} 5=${dictionary[5].length / 5} 6=${dictionary[6].length / 6}).
-- Dictionary: dictionary-el-gr 2.0.0 (GPL-2.0 OR LGPL-2.1 OR MPL-1.1).
-- Do not edit by hand; change TypeScript and re-run with --write.

-- Dictionary words of one length, split from the concatenated blob.
create or replace function public.lingo_dictionary_words(p_length integer)
returns text[]
language sql
immutable
security definer
set search_path = ''
as $$
  select array(
    select substr(blob, i * p_length + 1, p_length)
    from (
      select case p_length
        when 4 then
${sqlJoined(dictionary[4], 4)}
        when 6 then
${sqlJoined(dictionary[6], 6)}
        else
${sqlJoined(dictionary[5], 5)}
      end as blob
    ) source,
    generate_series(0, char_length(blob) / p_length - 1) as i
  );
$$;

create or replace function public.lingo_answer_pool(p_difficulty text)
returns text[]
language sql
immutable
security definer
set search_path = ''
as $$
  select case p_difficulty
    when 'kids' then ${sqlArray(kidsAnswers)}
    when 'hard' then ${sqlArray(hardAnswers)}
    else ${sqlArray(familyAnswers)}
  end;
$$;

create or replace function public.lingo_allowed_words(p_difficulty text)
returns text[]
language sql
immutable
security definer
set search_path = ''
as $$
  select case p_difficulty
${allowedCase('kids', [...kidsAll, ...kidsExtra], 4)}
${allowedCase('hard', [...hardAnswers, ...hardExtra], 6)}
    else ${sqlArray([...familyAnswers, ...familyExtra])} || public.lingo_dictionary_words(5)
  end;
$$;

-- Category emoji per kids easy answer, index-aligned with the pool.
create or replace function public.lingo_kids_categories()
returns text[]
language sql
immutable
security definer
set search_path = ''
as $$
  select ${sqlArray(kidsCategories)};
$$;
${END}`;

const kids5Block = `${KIDS5_BEGIN}
-- Generated by scripts/generate-lingo-sql.mjs from src/lingo/*.ts
-- (kids5 easy subset ${kids5Answers.length} of ${kids5Pairs.length} answers).
-- Do not edit by hand; change TypeScript and re-run with --write.

-- Answer pools per difficulty (kids5 = 🧒 Παιδιά 5 easy subset).
create or replace function public.lingo_answer_pool(p_difficulty text)
returns text[]
language sql
immutable
security definer
set search_path = ''
as $$
  select case p_difficulty
    when 'kids' then ${sqlArray(kidsAnswers)}
    when 'kids5' then ${sqlArray(kids5Answers)}
    when 'hard' then ${sqlArray(hardAnswers)}
    else ${sqlArray(familyAnswers)}
  end;
$$;

-- Category emoji per kids5 easy answer, index-aligned with the pool.
create or replace function public.lingo_kids5_categories()
returns text[]
language sql
immutable
security definer
set search_path = ''
as $$
  select ${sqlArray(kids5Categories)};
$$;
${KIDS5_END}`;

if (process.argv.includes('--write')) {
  const migration = readFileSync(MIGRATION, 'utf8');
  const beginIndex = migration.indexOf(BEGIN);
  const endIndex = migration.indexOf(END);
  if (beginIndex < 0 || endIndex < 0) {
    throw new Error('Generated-pool markers not found in migration');
  }
  const updated =
    migration.slice(0, beginIndex) +
    block +
    migration.slice(endIndex + END.length);
  writeFileSync(MIGRATION, updated);
  const kids5Migration = readFileSync(KIDS5_MIGRATION, 'utf8');
  const kids5BeginIndex = kids5Migration.indexOf(KIDS5_BEGIN);
  const kids5EndIndex = kids5Migration.indexOf(KIDS5_END);
  if (kids5BeginIndex < 0 || kids5EndIndex < 0) {
    throw new Error('Generated kids5 markers not found in migration');
  }
  writeFileSync(
    KIDS5_MIGRATION,
    kids5Migration.slice(0, kids5BeginIndex) +
      kids5Block +
      kids5Migration.slice(kids5EndIndex + KIDS5_END.length),
  );
  console.log(
    `Updated ${MIGRATION} (kids easy ${kidsAnswers.length}/${kidsPairs.length}, ` +
      `family ${familyAnswers.length}, hard ${hardAnswers.length}, ` +
      `dictionary 4=${dictionary[4].length / 4} 5=${dictionary[5].length / 5} 6=${dictionary[6].length / 6}) ` +
      `and ${KIDS5_MIGRATION} (kids5 easy ${kids5Answers.length}/${kids5Pairs.length})`,
  );
} else {
  console.log(block);
  console.log(kids5Block);
}
