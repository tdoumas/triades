-- «Lingo»: Greek word-guessing battle for 2-4 family profiles.
--
-- Model: the host picks a difficulty (kids 4 letters / 8 attempts,
-- family 5 / 6, hard 6 / 6). When everyone is ready the server picks
-- one secret word from the mirrored answer pool and everyone guesses
-- simultaneously on their own board. A guess is submitted by RPC and
-- only its colour pattern (G/Y/X per letter) comes back; the word
-- itself lives in lingo_secrets, which clients cannot read at all,
-- and is revealed in the state payload only once the battle is
-- finished for everyone. Other players see attempt counts and
-- finished status, never letters. Winner: fewest attempts, ties
-- broken by finish time. Solo play is fully local.
--
-- Word pools below are GENERATED from src/lingo/words-*.ts by
-- scripts/generate-lingo-sql.mjs so client and server cannot drift.
-- Append words in TypeScript and re-run the script with --write;
-- never reorder (the server picks by index and the kids category
-- array is index-aligned with the kids answers).

create table public.lingo_battles (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  host_profile_id uuid not null references public.profiles (id) on delete cascade,
  code text not null check (code ~ '^[A-Z0-9]{6}$'),
  difficulty text not null check (difficulty in ('kids', 'family', 'hard')),
  word_length integer not null check (word_length between 4 and 6),
  max_attempts integer not null check (max_attempts between 6 and 8),
  status text not null default 'waiting'
    check (status in ('waiting', 'countdown', 'playing', 'finished', 'expired', 'cancelled')),
  starts_at timestamptz,
  finished_at timestamptz,
  winner_profile_id uuid references public.profiles (id) on delete set null,
  rematch_of_battle_id uuid references public.lingo_battles (id) on delete set null,
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.lingo_players (
  id uuid primary key default gen_random_uuid(),
  battle_id uuid not null references public.lingo_battles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  slot integer not null check (slot between 1 and 4),
  is_host boolean not null default false,
  ready boolean not null default false,
  status text not null default 'joined'
    check (status in ('joined', 'ready', 'playing', 'finished', 'left')),
  attempts_used integer not null default 0 check (attempts_used >= 0),
  solved boolean not null default false,
  finished_at timestamptz,
  rank integer check (rank is null or rank between 1 and 4),
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (battle_id, profile_id),
  unique (battle_id, slot)
);

-- Secret word. RLS is enabled with no client policy and no client
-- grant, so only security-definer functions can read it.
create table public.lingo_secrets (
  battle_id uuid primary key references public.lingo_battles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  word text not null check (word ~ '^[Α-Ω]+$'),
  category_emoji text,
  created_at timestamptz not null default now()
);

-- Every submitted guess. Also secret: only the guesser receives their
-- own guesses back, through get_lingo_battle_state().
create table public.lingo_guesses (
  id uuid primary key default gen_random_uuid(),
  battle_id uuid not null references public.lingo_battles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  attempt_no integer not null check (attempt_no >= 1),
  guess text not null check (guess ~ '^[Α-Ω]+$'),
  pattern text not null check (pattern ~ '^[GYX]+$'),
  created_at timestamptz not null default now(),
  unique (battle_id, profile_id, attempt_no)
);

create unique index lingo_battles_active_code_idx
  on public.lingo_battles (code)
  where status in ('waiting', 'countdown', 'playing');
create index lingo_battles_family_status_idx
  on public.lingo_battles (family_id, status);
create index lingo_players_profile_status_idx
  on public.lingo_players (profile_id, status);
create unique index lingo_players_one_host_idx
  on public.lingo_players (battle_id)
  where is_host;
create unique index lingo_battles_active_rematch_idx
  on public.lingo_battles (rematch_of_battle_id)
  where rematch_of_battle_id is not null
    and status in ('waiting', 'countdown', 'playing');

create or replace function public.derive_family_from_lingo_battle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select family_id into new.family_id
  from public.lingo_battles
  where id = new.battle_id;
  if new.family_id is null then
    raise exception 'Το παιχνίδι δεν βρέθηκε' using hint = 'battle_not_found';
  end if;
  return new;
end;
$$;

create trigger lingo_players_derive_family
before insert on public.lingo_players
for each row execute function public.derive_family_from_lingo_battle();

create trigger lingo_secrets_derive_family
before insert on public.lingo_secrets
for each row execute function public.derive_family_from_lingo_battle();

create trigger lingo_guesses_derive_family
before insert on public.lingo_guesses
for each row execute function public.derive_family_from_lingo_battle();

create trigger lingo_battles_set_updated_at
before update on public.lingo_battles
for each row execute function public.set_updated_at();

create trigger lingo_players_set_updated_at
before update on public.lingo_players
for each row execute function public.set_updated_at();

create or replace function public.lingo_word_length(p_difficulty text)
returns integer
language sql
immutable
security definer
set search_path = ''
as $$
  select case p_difficulty when 'kids' then 4 when 'hard' then 6 else 5 end;
$$;

create or replace function public.lingo_max_attempts(p_difficulty text)
returns integer
language sql
immutable
security definer
set search_path = ''
as $$
  select case p_difficulty when 'kids' then 8 else 6 end;
$$;

-- BEGIN GENERATED LINGO POOLS
-- Generated by scripts/generate-lingo-sql.mjs from src/lingo/words-*.ts
-- (kids 165 answers + 110 extra,
--  family 309 + 176,
--  hard 295 + 153).
-- Do not edit by hand; append words in TypeScript and re-run with --write.

create or replace function public.lingo_answer_pool(p_difficulty text)
returns text[]
language sql
immutable
security definer
set search_path = ''
as $$
  select case p_difficulty
    when 'kids' then array[
      'ΓΑΤΑ', 'ΧΗΝΑ', 'ΚΟΤΑ', 'ΑΡΝΙ', 'ΦΙΔΙ', 'ΨΑΡΙ',
      'ΜΥΓΑ', 'ΧΕΛΙ', 'ΜΥΔΙ', 'ΒΟΔΙ', 'ΓΙΔΑ', 'ΟΥΡΑ',
      'ΜΗΛΟ', 'ΣΥΚΟ', 'ΡΟΔΙ', 'ΨΩΜΙ', 'ΤΥΡΙ', 'ΓΑΛΑ',
      'ΑΥΓΟ', 'ΡΥΖΙ', 'ΠΙΤΑ', 'ΚΕΙΚ', 'ΤΟΣΤ', 'ΝΕΡΟ',
      'ΤΣΑΙ', 'ΣΟΔΑ', 'ΦΕΤΑ', 'ΜΕΛΙ', 'ΛΑΔΙ', 'ΣΑΛΑ',
      'ΠΑΝΑ', 'ΚΕΡΙ', 'ΧΑΛΙ', 'ΑΥΛΗ', 'ΤΑΨΙ', 'ΜΠΟΛ',
      'ΡΑΦΙ', 'ΘΥΡΑ', 'ΣΟΒΑ', 'ΣΤΟΡ', 'ΣΟΛΑ', 'ΠΑΝΙ',
      'ΡΙΖΑ', 'ΕΛΙΑ', 'ΝΗΣΙ', 'ΚΥΜΑ', 'ΞΥΛΟ', 'ΦΥΤΟ',
      'ΦΥΣΗ', 'ΧΩΜΑ', 'ΧΛΟΗ', 'ΑΥΓΗ', 'ΣΚΙΑ', 'ΡΕΜΑ',
      'ΠΗΓΗ', 'ΛΙΡΑ', 'ΜΑΤΙ', 'ΜΥΤΗ', 'ΑΥΤΙ', 'ΧΕΡΙ',
      'ΠΟΔΙ', 'ΝΥΧΙ', 'ΩΜΟΣ', 'ΜΑΜΑ', 'ΜΩΡΟ', 'ΦΙΛΗ',
      'ΜΑΝΑ', 'ΚΟΡΗ', 'ΣΩΜΑ', 'ΦΩΝΗ', 'ΨΥΧΗ', 'ΧΑΔΙ',
      'ΖΩΝΗ', 'ΜΠΛΕ', 'ΓΟΜΑ', 'ΠΑΖΛ', 'ΖΑΡΙ', 'ΣΠΟΡ',
      'ΣΤΑΡ', 'ΛΕΞΗ', 'ΤΑΞΗ', 'ΠΕΝΑ', 'ΡΗΜΑ', 'ΡΙΜΑ',
      'ΣΗΜΑ', 'ΤΑΞΙ', 'ΠΟΛΗ', 'ΟΔΟΣ', 'ΧΩΡΑ', 'ΤΡΑΜ',
      'ΜΕΡΑ', 'ΠΡΩΙ', 'ΚΡΥΟ', 'ΧΘΕΣ', 'ΑΚΡΗ', 'ΑΡΧΗ',
      'ΒΗΜΑ', 'ΔΕΜΑ', 'ΔΙΨΑ', 'ΔΩΡΟ', 'ΕΡΓΟ', 'ΕΥΧΗ',
      'ΗΧΟΣ', 'ΘΕΜΑ', 'ΘΕΣΗ', 'ΘΗΚΗ', 'ΙΔΕΑ', 'ΚΕΛΙ',
      'ΚΕΦΙ', 'ΚΙΛΟ', 'ΚΟΠΗ', 'ΛΗΨΗ', 'ΛΙΓΟ', 'ΛΥΠΗ',
      'ΛΥΣΗ', 'ΜΑΖΙ', 'ΜΕΣΗ', 'ΜΕΣΟ', 'ΜΙΛΙ', 'ΝΗΜΑ',
      'ΝΙΚΗ', 'ΝΟΥΣ', 'ΟΡΙΟ', 'ΟΡΜΗ', 'ΟΡΟΣ', 'ΟΣΜΗ',
      'ΠΑΛΗ', 'ΠΕΡΑ', 'ΠΟΛΥ', 'ΠΟΣΟ', 'ΠΡΙΝ', 'ΠΥΛΗ',
      'ΡΑΓΑ', 'ΡΟΔΑ', 'ΡΟΔΟ', 'ΡΟΛΑ', 'ΡΟΤΑ', 'ΣΑΡΙ',
      'ΣΙΓΗ', 'ΣΙΜΑ', 'ΣΟΥΤ', 'ΤΑΖΙ', 'ΤΑΣΗ', 'ΤΙΜΗ',
      'ΤΟΜΗ', 'ΤΟΞΟ', 'ΤΟΣΟ', 'ΤΡΙΑ', 'ΤΥΧΗ', 'ΥΔΡΑ',
      'ΥΨΟΣ', 'ΦΑΚΗ', 'ΦΑΣΗ', 'ΦΗΜΗ', 'ΦΟΡΑ', 'ΦΥΓΗ',
      'ΦΥΛΗ', 'ΦΥΛΟ', 'ΧΑΟΣ', 'ΧΑΠΙ', 'ΧΑΡΑ', 'ΧΟΛΗ',
      'ΨΑΘΑ', 'ΨΕΜΑ', 'ΨΙΧΑ'
    ]
    when 'hard' then array[
      'ΜΑΓΑΖΙ', 'ΣΙΝΕΜΑ', 'ΣΤΑΔΙΟ', 'ΓΗΠΕΔΟ', 'ΛΙΜΑΝΙ', 'ΑΝΟΙΞΗ',
      'ΧΡΟΝΟΣ', 'ΑΝΕΜΟΣ', 'ΒΡΑΧΟΣ', 'ΣΠΗΛΙΑ', 'ΚΟΡΜΟΣ', 'ΚΡΙΝΟΣ',
      'ΑΣΤΕΡΙ', 'ΠΟΤΑΜΙ', 'ΚΕΦΑΛΙ', 'ΜΑΛΛΙΑ', 'ΚΟΙΛΙΑ', 'ΓΟΝΑΤΟ',
      'ΛΑΙΜΟΣ', 'ΚΑΡΔΙΑ', 'ΓΛΩΣΣΑ', 'ΜΕΤΩΠΟ', 'ΣΤΗΘΟΣ', 'ΓΙΑΓΙΑ',
      'ΑΔΕΡΦΗ', 'ΦΟΡΕΜΑ', 'ΦΟΥΣΤΑ', 'ΚΑΠΕΛΟ', 'ΓΑΝΤΙΑ', 'ΚΑΣΚΟΛ',
      'ΜΠΟΤΕΣ', 'ΓΥΑΛΙΑ', 'ΚΟΥΜΠΙ', 'ΤΟΙΧΟΣ', 'ΚΟΥΒΑΣ', 'ΣΚΟΥΠΑ',
      'ΨΥΓΕΙΟ', 'ΠΟΤΗΡΙ', 'ΤΗΓΑΝΙ', 'ΚΑΝΑΤΑ', 'ΒΙΒΛΙΟ', 'ΜΟΛΥΒΙ',
      'ΨΑΛΙΔΙ', 'ΤΣΑΝΤΑ', 'ΚΟΥΚΛΑ', 'ΠΑΤΙΝΙ', 'ΚΟΥΝΙΑ', 'ΜΗΧΑΝΗ',
      'ΣΚΥΛΟΣ', 'ΧΟΙΡΟΣ', 'ΤΑΥΡΟΣ', 'ΚΡΙΑΡΙ', 'ΤΡΑΓΟΣ', 'ΚΑΜΗΛΑ',
      'ΜΑΙΜΟΥ', 'ΤΙΓΡΗΣ', 'ΓΑΡΙΔΑ', 'ΚΥΚΝΟΣ', 'ΓΑΥΡΟΣ', 'ΞΙΦΙΑΣ',
      'ΑΧΙΝΟΣ', 'ΚΟΧΥΛΙ', 'ΑΛΕΠΟΥ', 'ΧΕΛΩΝΑ', 'ΚΑΜΠΙΑ', 'ΑΡΑΧΝΗ',
      'ΓΕΡΑΚΙ', 'ΚΟΡΑΚΙ', 'ΑΗΔΟΝΙ', 'ΚΟΥΚΟΣ', 'ΟΡΤΥΚΙ', 'ΠΑΓΩΝΙ',
      'ΦΡΥΝΟΣ', 'ΑΧΛΑΔΙ', 'ΛΕΜΟΝΙ', 'ΠΕΠΟΝΙ', 'ΚΕΡΑΣΙ', 'ΑΝΑΝΑΣ',
      'ΜΑΝΓΚΟ', 'ΣΑΛΑΤΑ', 'ΠΑΤΑΤΑ', 'ΣΚΟΡΔΟ', 'ΑΡΑΚΑΣ', 'ΠΑΓΩΤΟ',
      'ΤΟΥΡΤΑ', 'ΚΑΡΟΤΟ', 'ΛΑΧΑΝΟ', 'ΦΑΣΟΛΙ', 'ΡΕΒΙΘΙ', 'ΚΟΥΚΙΑ',
      'ΣΑΛΑΜΙ', 'ΖΑΜΠΟΝ', 'ΦΙΛΕΤΟ', 'ΚΕΦΤΕΣ', 'ΑΡΝΑΚΙ', 'ΚΟΜΠΟΣ',
      'ΜΙΣΘΟΣ', 'ΜΠΟΓΙΑ', 'ΠΟΙΗΜΑ', 'ΠΡΟΙΚΑ', 'ΠΥΡΓΟΣ', 'ΣΤΙΒΟΣ',
      'ΧΑΡΤΗΣ', 'ΜΕΓΑΛΗ', 'ΓΛΥΚΙΑ', 'ΑΣΧΗΜΗ', 'ΔΥΝΑΤΗ', 'ΚΑΘΑΡΗ',
      'ΜΑΛΑΚΗ', 'ΣΚΛΗΡΗ', 'ΠΑΙΡΝΩ', 'ΞΕΚΙΝΩ', 'ΚΟΙΤΑΩ', 'ΑΓΑΘΟΣ',
      'ΑΓΑΛΜΑ', 'ΑΓΑΜΟΣ', 'ΑΓΓΕΙΟ', 'ΑΓΕΝΗΣ', 'ΑΓΚΥΡΑ', 'ΑΓΝΟΙΑ',
      'ΑΓΟΝΟΣ', 'ΑΓΡΙΜΙ', 'ΑΓΡΙΟΣ', 'ΑΓΩΝΑΣ', 'ΑΓΩΝΙΑ', 'ΑΔΕΛΦΗ',
      'ΑΔΙΚΟΣ', 'ΑΔΟΛΟΣ', 'ΑΕΡΙΟΣ', 'ΑΓΚΑΘΙ', 'ΑΓΟΡΙΑ', 'ΒΑΓΟΝΙ',
      'ΒΑΘΜΟΣ', 'ΒΑΛΕΤΟ', 'ΒΑΛΙΖΑ', 'ΒΑΛΤΟΣ', 'ΒΑΛΩΜΑ', 'ΓΑΖΕΛΑ',
      'ΓΑΛΑΝΗ', 'ΓΑΛΕΡΑ', 'ΓΑΛΗΝΗ', 'ΓΑΛΛΙΑ', 'ΓΚΑΡΑΖ', 'ΓΑΣΤΡΑ',
      'ΓΕΛΟΙΟ', 'ΓΕΝΙΚΑ', 'ΓΕΡΑΝΙ', 'ΓΕΦΥΡΑ', 'ΓΙΑΛΟΣ', 'ΓΙΛΕΚΟ',
      'ΓΙΟΡΤΗ', 'ΓΙΟΥΧΑ', 'ΓΚΑΛΟΠ', 'ΓΚΡΙΠΗ', 'ΓΚΡΙΖΑ', 'ΓΚΡΟΥΠ',
      'ΓΛΑΡΟΣ', 'ΓΛΕΝΤΙ', 'ΓΛΙΤΣΑ', 'ΓΛΥΠΤΟ', 'ΓΟΝΕΑΣ', 'ΓΟΝΕΙΣ',
      'ΓΟΥΛΙΑ', 'ΓΡΑΜΜΑ', 'ΓΡΑΜΜΗ', 'ΓΡΑΠΤΑ', 'ΓΡΑΠΤΟ', 'ΓΡΙΑΝΑ',
      'ΓΡΙΛΙΑ', 'ΓΡΙΦΟΣ', 'ΓΡΟΘΙΑ', 'ΓΡΥΛΟΣ', 'ΓΡΥΠΑΣ', 'ΓΥΜΝΟΣ',
      'ΔΑΝΕΙΟ', 'ΔΑΠΑΝΗ', 'ΔΑΠΕΔΟ', 'ΔΕΙΓΜΑ', 'ΔΕΙΛΙΑ', 'ΔΕΙΠΝΟ',
      'ΔΕΚΑΔΑ', 'ΔΕΚΑΡΑ', 'ΔΕΛΕΑΡ', 'ΔΕΛΤΙΟ', 'ΔΕΛΦΟΣ', 'ΔΕΜΑΤΙ',
      'ΔΕΝΤΡΟ', 'ΔΕΣΜΟΣ', 'ΔΕΧΤΗΣ', 'ΔΗΛΑΔΗ', 'ΔΗΛΩΣΗ', 'ΔΙΑΙΤΑ',
      'ΔΙΒΑΝΙ', 'ΔΙΚΑΙΟ', 'ΔΙΚΟΠΗ', 'ΔΙΚΤΥΟ', 'ΔΙΜΗΝΟ', 'ΔΙΟΡΙΑ',
      'ΔΙΠΛΟΣ', 'ΔΙΠΟΛΟ', 'ΔΙΣΚΟΣ', 'ΔΙΤΥΠΟ', 'ΔΙΦΡΟΣ', 'ΔΙΦΥΗΣ',
      'ΔΙΧΑΛΑ', 'ΔΙΧΗΛΟ', 'ΔΟΚΑΡΙ', 'ΔΟΚΙΜΗ', 'ΔΟΛΩΜΑ', 'ΔΟΝΗΣΗ',
      'ΔΟΣΙΜΟ', 'ΔΟΥΛΙΑ', 'ΔΟΥΛΟΣ', 'ΔΟΥΝΑΙ', 'ΔΟΧΕΙΟ', 'ΔΡΑΚΟΣ',
      'ΔΡΑΧΜΗ', 'ΔΡΟΜΟΣ', 'ΔΡΟΣΙΑ', 'ΔΡΟΣΟΣ', 'ΔΡΥΜΟΣ', 'ΔΥΝΑΜΗ',
      'ΔΩΔΕΚΑ', 'ΔΩΔΩΝΗ', 'ΔΩΡΕΑΝ', 'ΕΑΥΤΟΣ', 'ΕΒΔΟΜΗ', 'ΕΒΕΝΟΣ',
      'ΕΓΓΟΝΗ', 'ΕΓΓΥΟΣ', 'ΕΓΕΡΣΗ', 'ΕΓΧΥΣΗ', 'ΕΔΑΦΟΣ', 'ΕΔΕΣΜΑ',
      'ΕΔΡΑΝΟ', 'ΕΙΔΗΣΗ', 'ΕΙΔΩΛΟ', 'ΕΙΚΟΝΑ', 'ΕΙΚΟΣΙ', 'ΕΙΡΗΝΗ',
      'ΕΙΡΜΟΣ', 'ΕΙΣΡΟΗ', 'ΖΑΓΟΡΙ', 'ΖΑΘΕΟΣ', 'ΖΑΚΕΤΑ', 'ΖΑΛΑΔΑ',
      'ΖΑΜΑΝΙ', 'ΖΑΟΥΡΑ', 'ΖΑΠΕΙΟ', 'ΖΑΦΤΗΣ', 'ΖΑΧΑΡΗ', 'ΖΒΟΥΡΑ',
      'ΖΕΟΥΣΑ', 'ΖΕΡΒΟΣ', 'ΖΕΣΤΟΣ', 'ΖΕΥΓΟΣ', 'ΖΗΛΕΙΑ', 'ΖΗΤΗΜΑ',
      'ΖΗΤΗΣΗ', 'ΖΗΤΙΜΑ', 'ΖΗΤΩΣΑ', 'ΗΓΕΣΙΑ', 'ΗΓΕΤΗΣ', 'ΗΓΗΤΩΡ',
      'ΗΘΙΚΟΣ', 'ΗΛΙΩΣΗ', 'ΗΛΩΤΑΣ', 'ΗΜΕΡΟΣ', 'ΘΑΛΕΙΑ', 'ΘΑΛΛΟΣ',
      'ΘΑΛΠΟΣ', 'ΘΑΛΣΙΟ', 'ΙΑΜΒΟΣ', 'ΙΑΣΜΟΣ', 'ΙΑΣΠΙΣ', 'ΙΑΤΡΟΣ',
      'ΙΓΚΛΟΥ', 'ΚΑΛΑΘΙ', 'ΚΑΛΑΜΙ', 'ΚΑΛΛΟΣ', 'ΚΑΛΥΒΑ', 'ΚΑΜΑΡΑ',
      'ΚΑΜΑΡΙ', 'ΚΑΜΕΡΑ', 'ΚΑΜΙΝΙ', 'ΛΑΓΑΝΑ', 'ΛΑΔΕΡΑ', 'ΛΑΔΕΡΟ',
      'ΛΑΔΙΚΟ', 'ΛΑΔΙΛΑ', 'ΝΑΥΤΗΣ', 'ΟΔΗΓΟΣ', 'ΤΑΞΙΔΙ', 'ΦΑΓΗΤΟ',
      'ΩΡΑΙΟΣ'
    ]
    else array[
      'ΓΑΤΟΣ', 'ΑΕΤΟΣ', 'ΛΥΚΟΣ', 'ΙΠΠΟΣ', 'ΤΟΝΟΣ', 'ΦΩΚΙΑ',
      'ΕΛΑΦΙ', 'ΑΛΟΓΟ', 'ΠΟΥΛΙ', 'ΠΑΠΙΑ', 'ΣΦΗΚΑ', 'ΜΥΔΙΑ',
      'ΚΡΕΑΣ', 'ΠΙΤΣΑ', 'ΣΟΥΠΑ', 'ΦΑΚΕΣ', 'ΧΥΜΟΣ', 'ΚΑΦΕΣ',
      'ΚΡΑΣΙ', 'ΜΠΙΡΑ', 'ΓΥΡΟΣ', 'ΚΡΕΜΑ', 'ΖΕΛΕΣ', 'ΦΑΝΤΑ',
      'ΣΠΙΤΙ', 'ΠΟΡΤΑ', 'ΣΚΑΛΑ', 'ΛΑΜΠΑ', 'ΡΟΛΟΙ', 'ΚΗΠΟΣ',
      'ΣΤΕΓΗ', 'ΠΙΑΤΟ', 'ΚΟΥΠΑ', 'ΧΤΕΝΑ', 'ΟΡΟΦΗ', 'ΤΖΑΚΙ',
      'ΦΥΛΛΟ', 'ΚΛΑΔΙ', 'ΠΕΥΚΟ', 'ΕΛΑΤΟ', 'ΜΗΛΙΑ', 'ΡΟΔΙΑ',
      'ΣΥΚΙΑ', 'ΗΛΙΟΣ', 'ΒΡΟΧΗ', 'ΧΙΟΝΙ', 'ΛΙΜΝΗ', 'ΒΟΥΝΟ',
      'ΛΟΦΟΣ', 'ΔΑΣΟΣ', 'ΠΑΡΚΟ', 'ΑΜΜΟΣ', 'ΠΕΤΡΑ', 'ΣΤΟΜΑ',
      'ΠΛΑΤΗ', 'ΔΟΝΤΙ', 'ΧΕΙΛΗ', 'ΦΡΥΔΙ', 'ΠΑΙΔΙ', 'ΦΙΛΟΣ',
      'ΨΑΡΑΣ', 'ΠΑΛΤΟ', 'ΜΑΓΙΟ', 'ΤΣΕΠΗ', 'ΣΤΥΛΟ', 'ΚΟΛΛΑ',
      'ΧΑΡΤΙ', 'ΜΠΑΛΑ', 'ΜΥΛΟΣ', 'ΤΡΕΝΟ', 'ΠΛΟΙΟ', 'ΒΑΡΚΑ',
      'ΧΩΡΙΟ', 'ΑΓΟΡΑ', 'ΝΥΧΤΑ', 'ΒΡΑΔΥ', 'ΛΕΠΤΟ', 'ΜΗΝΑΣ',
      'ΖΕΣΤΗ', 'ΠΑΓΟΣ', 'ΑΓΙΟΣ', 'ΑΕΡΑΣ', 'ΑΡΘΡΟ', 'ΑΣΤΡΟ',
      'ΑΦΡΟΣ', 'ΒΑΡΟΣ', 'ΒΕΛΟΣ', 'ΒΟΛΤΑ', 'ΒΥΘΟΣ', 'ΓΑΜΟΣ',
      'ΓΕΛΙΟ', 'ΓΕΝΟΣ', 'ΓΕΥΣΗ', 'ΓΙΑΛΙ', 'ΓΝΩΜΗ', 'ΔΕΡΜΑ',
      'ΔΕΣΜΗ', 'ΔΗΜΟΣ', 'ΔΡΑΣΗ', 'ΕΛΕΟΣ', 'ΕΣΤΙΑ', 'ΗΜΕΡΑ',
      'ΗΡΩΑΣ', 'ΘΑΥΜΑ', 'ΘΥΜΟΣ', 'ΙΣΤΟΣ', 'ΚΑΡΤΑ', 'ΚΛΑΣΗ',
      'ΚΛΙΜΑ', 'ΚΟΜΜΑ', 'ΚΟΝΤΑ', 'ΚΟΠΟΣ', 'ΚΡΗΝΗ', 'ΚΡΙΣΗ',
      'ΚΤΗΜΑ', 'ΚΥΒΟΣ', 'ΚΥΡΙΑ', 'ΛΑΘΟΣ', 'ΛΑΣΠΗ', 'ΛΕΣΧΗ',
      'ΛΕΥΚΟ', 'ΛΙΘΟΣ', 'ΛΙΣΤΑ', 'ΛΟΓΟΣ', 'ΜΑΝΙΑ', 'ΜΑΣΚΑ',
      'ΜΑΥΡΟ', 'ΜΕΛΟΣ', 'ΜΕΡΟΣ', 'ΜΕΤΡΟ', 'ΜΙΚΡΟ', 'ΜΙΣΟΣ',
      'ΜΟΙΡΑ', 'ΜΟΡΦΗ', 'ΜΠΟΤΑ', 'ΜΥΘΟΣ', 'ΝΕΥΡΟ', 'ΝΕΦΟΣ',
      'ΝΟΗΜΑ', 'ΝΟΜΟΣ', 'ΝΟΣΟΣ', 'ΝΟΤΑΣ', 'ΝΟΤΟΣ', 'ΞΕΝΟΣ',
      'ΞΙΦΟΣ', 'ΟΓΚΟΣ', 'ΟΘΟΝΗ', 'ΟΙΚΙΑ', 'ΟΜΑΔΑ', 'ΟΝΟΜΑ',
      'ΟΡΕΞΗ', 'ΟΡΚΟΣ', 'ΟΥΣΙΑ', 'ΠΑΘΟΣ', 'ΠΑΛΙΟ', 'ΠΑΝΤΑ',
      'ΠΑΠΑΣ', 'ΠΑΡΕΑ', 'ΠΑΡΟΝ', 'ΠΑΣΧΑ', 'ΠΑΥΣΗ', 'ΠΕΔΙΟ',
      'ΠΕΖΟΣ', 'ΠΕΙΝΑ', 'ΠΕΛΜΑ', 'ΠΕΝΤΕ', 'ΠΕΡΣΙ', 'ΠΗΛΟΣ',
      'ΠΙΑΝΟ', 'ΠΙΕΣΗ', 'ΠΙΚΡΑ', 'ΠΙΣΤΗ', 'ΠΛΑΚΑ', 'ΠΛΑΝΗ',
      'ΠΛΑΣΗ', 'ΠΛΗΓΗ', 'ΠΟΘΟΣ', 'ΠΟΛΛΑ', 'ΠΟΝΟΣ', 'ΠΟΥΡΟ',
      'ΠΡΑΞΗ', 'ΠΡΩΤΑ', 'ΠΡΩΤΗ', 'ΠΡΩΤΟ', 'ΠΤΗΣΗ', 'ΡΑΒΔΙ',
      'ΡΑΔΙΟ', 'ΡΑΜΜΑ', 'ΡΕΣΤΑ', 'ΡΕΥΜΑ', 'ΡΟΜΠΑ', 'ΡΟΥΧΑ',
      'ΣΑΚΟΣ', 'ΣΑΡΚΑ', 'ΣΑΥΡΑ', 'ΣΕΙΡΑ', 'ΣΙΩΠΗ', 'ΣΚΕΠΗ',
      'ΣΚΕΨΗ', 'ΣΚΗΝΗ', 'ΣΟΦΙΑ', 'ΣΟΦΟΣ', 'ΣΠΑΘΙ', 'ΣΠΙΘΑ',
      'ΣΤΑΣΗ', 'ΣΤΕΚΙ', 'ΣΤΕΝΟ', 'ΣΤΗΛΗ', 'ΣΤΟΛΗ', 'ΣΥΡΜΑ',
      'ΣΧΕΣΗ', 'ΣΧΗΜΑ', 'ΣΩΡΟΣ', 'ΤΑΒΛΙ', 'ΤΑΡΤΑ', 'ΤΑΦΟΣ',
      'ΤΕΚΝΟ', 'ΤΕΛΟΣ', 'ΤΕΝΤΑ', 'ΤΕΡΑΣ', 'ΤΕΧΝΗ', 'ΤΜΗΜΑ',
      'ΤΟΚΟΣ', 'ΤΟΛΜΗ', 'ΤΟΠΟΣ', 'ΤΟΠΙΟ', 'ΤΡΕΛΑ', 'ΤΡΟΠΗ',
      'ΤΡΟΦΗ', 'ΤΡΥΠΑ', 'ΤΥΠΟΣ', 'ΥΓΕΙΑ', 'ΥΛΙΚΟ', 'ΥΜΝΟΣ',
      'ΥΠΝΟΣ', 'ΦΑΡΜΑ', 'ΦΑΡΟΣ', 'ΦΛΕΒΑ', 'ΦΟΒΟΣ', 'ΦΟΡΟΣ',
      'ΦΤΕΡΟ', 'ΦΩΤΙΑ', 'ΧΑΡΜΑ', 'ΧΑΣΜΑ', 'ΧΙΛΙΑ', 'ΧΝΩΤΟ',
      'ΧΟΡΔΗ', 'ΧΟΡΟΣ', 'ΧΟΡΤΟ', 'ΧΡΕΙΑ', 'ΧΡΕΟΣ', 'ΧΡΗΜΑ',
      'ΧΡΗΣΗ', 'ΧΡΥΣΟ', 'ΧΡΩΜΑ', 'ΧΥΤΡΑ', 'ΨΗΦΟΣ', 'ΨΥΧΡΑ',
      'ΨΩΝΙΑ', 'ΩΡΑΙΟ', 'ΑΝΘΟΣ', 'ΚΑΛΟΣ', 'ΚΑΚΟΣ', 'ΨΗΛΟΣ',
      'ΑΡΓΟΣ', 'ΚΡΥΟΣ', 'ΞΙΝΟΣ', 'ΓΕΡΟΣ', 'ΜΙΚΡΗ', 'ΩΡΑΙΑ',
      'ΚΟΝΤΗ', 'ΛΕΠΤΗ', 'ΠΙΚΡΗ', 'ΠΑΛΙΑ', 'ΒΡΕΧΩ', 'ΤΡΕΧΩ',
      'ΠΑΙΖΩ', 'ΒΛΕΠΩ', 'ΑΚΟΥΩ', 'ΓΡΑΦΩ', 'ΚΛΑΙΩ', 'ΜΠΟΡΩ',
      'ΦΕΥΓΩ', 'ΒΓΑΖΩ', 'ΠΕΦΤΩ', 'ΡΙΧΝΩ', 'ΚΟΙΤΩ', 'ΠΕΡΝΩ',
      'ΦΕΡΝΩ', 'ΣΕΡΝΩ', 'ΑΓΑΠΩ', 'ΜΙΛΑΩ', 'ΓΕΛΑΩ', 'ΠΕΤΑΩ',
      'ΚΡΑΤΩ', 'ΖΗΤΑΩ', 'ΡΩΤΑΩ', 'ΑΓΑΠΗ', 'ΚΙΜΑΣ', 'ΛΕΓΚΟ',
      'ΒΩΛΟΣ', 'ΑΓΕΛΗ', 'ΑΓΝΟΣ', 'ΑΓΟΡΙ', 'ΑΓΡΟΣ', 'ΑΓΧΟΣ',
      'ΑΔΕΙΑ', 'ΑΖΩΤΟ', 'ΑΗΔΙΑ'
    ]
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
    when 'kids' then array[
      'ΓΑΤΑ', 'ΧΗΝΑ', 'ΚΟΤΑ', 'ΑΡΝΙ', 'ΦΙΔΙ', 'ΨΑΡΙ',
      'ΜΥΓΑ', 'ΧΕΛΙ', 'ΜΥΔΙ', 'ΒΟΔΙ', 'ΓΙΔΑ', 'ΟΥΡΑ',
      'ΜΗΛΟ', 'ΣΥΚΟ', 'ΡΟΔΙ', 'ΨΩΜΙ', 'ΤΥΡΙ', 'ΓΑΛΑ',
      'ΑΥΓΟ', 'ΡΥΖΙ', 'ΠΙΤΑ', 'ΚΕΙΚ', 'ΤΟΣΤ', 'ΝΕΡΟ',
      'ΤΣΑΙ', 'ΣΟΔΑ', 'ΦΕΤΑ', 'ΜΕΛΙ', 'ΛΑΔΙ', 'ΣΑΛΑ',
      'ΠΑΝΑ', 'ΚΕΡΙ', 'ΧΑΛΙ', 'ΑΥΛΗ', 'ΤΑΨΙ', 'ΜΠΟΛ',
      'ΡΑΦΙ', 'ΘΥΡΑ', 'ΣΟΒΑ', 'ΣΤΟΡ', 'ΣΟΛΑ', 'ΠΑΝΙ',
      'ΡΙΖΑ', 'ΕΛΙΑ', 'ΝΗΣΙ', 'ΚΥΜΑ', 'ΞΥΛΟ', 'ΦΥΤΟ',
      'ΦΥΣΗ', 'ΧΩΜΑ', 'ΧΛΟΗ', 'ΑΥΓΗ', 'ΣΚΙΑ', 'ΡΕΜΑ',
      'ΠΗΓΗ', 'ΛΙΡΑ', 'ΜΑΤΙ', 'ΜΥΤΗ', 'ΑΥΤΙ', 'ΧΕΡΙ',
      'ΠΟΔΙ', 'ΝΥΧΙ', 'ΩΜΟΣ', 'ΜΑΜΑ', 'ΜΩΡΟ', 'ΦΙΛΗ',
      'ΜΑΝΑ', 'ΚΟΡΗ', 'ΣΩΜΑ', 'ΦΩΝΗ', 'ΨΥΧΗ', 'ΧΑΔΙ',
      'ΖΩΝΗ', 'ΜΠΛΕ', 'ΓΟΜΑ', 'ΠΑΖΛ', 'ΖΑΡΙ', 'ΣΠΟΡ',
      'ΣΤΑΡ', 'ΛΕΞΗ', 'ΤΑΞΗ', 'ΠΕΝΑ', 'ΡΗΜΑ', 'ΡΙΜΑ',
      'ΣΗΜΑ', 'ΤΑΞΙ', 'ΠΟΛΗ', 'ΟΔΟΣ', 'ΧΩΡΑ', 'ΤΡΑΜ',
      'ΜΕΡΑ', 'ΠΡΩΙ', 'ΚΡΥΟ', 'ΧΘΕΣ', 'ΑΚΡΗ', 'ΑΡΧΗ',
      'ΒΗΜΑ', 'ΔΕΜΑ', 'ΔΙΨΑ', 'ΔΩΡΟ', 'ΕΡΓΟ', 'ΕΥΧΗ',
      'ΗΧΟΣ', 'ΘΕΜΑ', 'ΘΕΣΗ', 'ΘΗΚΗ', 'ΙΔΕΑ', 'ΚΕΛΙ',
      'ΚΕΦΙ', 'ΚΙΛΟ', 'ΚΟΠΗ', 'ΛΗΨΗ', 'ΛΙΓΟ', 'ΛΥΠΗ',
      'ΛΥΣΗ', 'ΜΑΖΙ', 'ΜΕΣΗ', 'ΜΕΣΟ', 'ΜΙΛΙ', 'ΝΗΜΑ',
      'ΝΙΚΗ', 'ΝΟΥΣ', 'ΟΡΙΟ', 'ΟΡΜΗ', 'ΟΡΟΣ', 'ΟΣΜΗ',
      'ΠΑΛΗ', 'ΠΕΡΑ', 'ΠΟΛΥ', 'ΠΟΣΟ', 'ΠΡΙΝ', 'ΠΥΛΗ',
      'ΡΑΓΑ', 'ΡΟΔΑ', 'ΡΟΔΟ', 'ΡΟΛΑ', 'ΡΟΤΑ', 'ΣΑΡΙ',
      'ΣΙΓΗ', 'ΣΙΜΑ', 'ΣΟΥΤ', 'ΤΑΖΙ', 'ΤΑΣΗ', 'ΤΙΜΗ',
      'ΤΟΜΗ', 'ΤΟΞΟ', 'ΤΟΣΟ', 'ΤΡΙΑ', 'ΤΥΧΗ', 'ΥΔΡΑ',
      'ΥΨΟΣ', 'ΦΑΚΗ', 'ΦΑΣΗ', 'ΦΗΜΗ', 'ΦΟΡΑ', 'ΦΥΓΗ',
      'ΦΥΛΗ', 'ΦΥΛΟ', 'ΧΑΟΣ', 'ΧΑΠΙ', 'ΧΑΡΑ', 'ΧΟΛΗ',
      'ΨΑΘΑ', 'ΨΕΜΑ', 'ΨΙΧΑ', 'ΑΙΜΑ', 'ΑΚΜΗ', 'ΑΚΟΗ',
      'ΑΚΡΟ', 'ΑΚΤΗ', 'ΑΛΑΣ', 'ΑΛΚΗ', 'ΑΛΜΑ', 'ΑΝΙΑ',
      'ΑΞΙΑ', 'ΑΠΛΑ', 'ΒΑΣΗ', 'ΒΑΦΗ', 'ΒΙΔΑ', 'ΒΙΛΑ',
      'ΒΙΟΣ', 'ΒΟΛΗ', 'ΒΥΝΗ', 'ΓΑΖΑ', 'ΓΙΟΣ', 'ΓΚΟΛ',
      'ΓΚΡΙ', 'ΓΟΒΑ', 'ΓΡΙΑ', 'ΓΥΡΑ', 'ΔΑΔΙ', 'ΔΕΚΑ',
      'ΔΕΞΙ', 'ΔΕΣΗ', 'ΔΙΚΗ', 'ΔΙΝΗ', 'ΔΟΜΗ', 'ΔΟΞΑ',
      'ΔΟΡΥ', 'ΔΟΣΗ', 'ΔΡΥΣ', 'ΔΩΜΑ', 'ΕΔΡΑ', 'ΕΘΟΣ',
      'ΖΑΛΗ', 'ΖΕΡΟ', 'ΖΕΣΗ', 'ΖΗΤΩ', 'ΗΘΟΣ', 'ΗΛΟΣ',
      'ΘΕΟΣ', 'ΚΑΚΗ', 'ΚΑΚΟ', 'ΚΑΛΗ', 'ΚΑΛΟ', 'ΚΑΡΕ',
      'ΚΑΤΩ', 'ΛΑΟΣ', 'ΜΑΧΗ', 'ΜΠΑΡ', 'ΝΑΟΣ', 'ΟΔΟΙ',
      'ΟΠΛΟ', 'ΟΡΙΑ', 'ΠΑΣΑ', 'ΠΑΣΟ', 'ΠΑΤΙ', 'ΠΑΧΥ',
      'ΠΙΛΑ', 'ΠΙΠΑ', 'ΠΙΣΩ', 'ΠΝΕΩ', 'ΠΝΕΙ', 'ΠΝΟΗ',
      'ΠΟΖΑ', 'ΜΗΛΑ', 'ΣΥΚΑ', 'ΑΥΓΑ', 'ΔΩΡΑ', 'ΕΡΓΑ',
      'ΚΙΛΑ', 'ΜΕΡΗ', 'ΤΟΞΑ', 'ΦΥΛΑ', 'ΩΡΕΣ', 'ΨΗΛΗ',
      'ΨΗΛΟ', 'ΑΡΓΗ', 'ΑΡΓΟ', 'ΞΙΝΗ', 'ΞΙΝΟ', 'ΓΕΡΗ',
      'ΓΕΡΟ', 'ΚΡΥΑ', 'ΕΧΕΙ', 'ΛΕΕΙ', 'ΠΑΕΙ', 'ΖΕΙΣ',
      'ΤΡΩΣ', 'ΣΑΚΑ', 'ΣΑΚΙ', 'ΣΑΛΙ', 'ΣΕΛΑ', 'ΣΕΝΑ',
      'ΣΙΓΑ', 'ΤΑΜΑ', 'ΤΑΝΚ', 'ΤΑΣΙ', 'ΤΑΦΗ', 'ΤΑΧΥ',
      'ΦΑΒΑ', 'ΦΑΓΙ', 'ΧΑΖΑ', 'ΧΑΚΙ', 'ΩΜΟΥ'
    ]
    when 'hard' then array[
      'ΜΑΓΑΖΙ', 'ΣΙΝΕΜΑ', 'ΣΤΑΔΙΟ', 'ΓΗΠΕΔΟ', 'ΛΙΜΑΝΙ', 'ΑΝΟΙΞΗ',
      'ΧΡΟΝΟΣ', 'ΑΝΕΜΟΣ', 'ΒΡΑΧΟΣ', 'ΣΠΗΛΙΑ', 'ΚΟΡΜΟΣ', 'ΚΡΙΝΟΣ',
      'ΑΣΤΕΡΙ', 'ΠΟΤΑΜΙ', 'ΚΕΦΑΛΙ', 'ΜΑΛΛΙΑ', 'ΚΟΙΛΙΑ', 'ΓΟΝΑΤΟ',
      'ΛΑΙΜΟΣ', 'ΚΑΡΔΙΑ', 'ΓΛΩΣΣΑ', 'ΜΕΤΩΠΟ', 'ΣΤΗΘΟΣ', 'ΓΙΑΓΙΑ',
      'ΑΔΕΡΦΗ', 'ΦΟΡΕΜΑ', 'ΦΟΥΣΤΑ', 'ΚΑΠΕΛΟ', 'ΓΑΝΤΙΑ', 'ΚΑΣΚΟΛ',
      'ΜΠΟΤΕΣ', 'ΓΥΑΛΙΑ', 'ΚΟΥΜΠΙ', 'ΤΟΙΧΟΣ', 'ΚΟΥΒΑΣ', 'ΣΚΟΥΠΑ',
      'ΨΥΓΕΙΟ', 'ΠΟΤΗΡΙ', 'ΤΗΓΑΝΙ', 'ΚΑΝΑΤΑ', 'ΒΙΒΛΙΟ', 'ΜΟΛΥΒΙ',
      'ΨΑΛΙΔΙ', 'ΤΣΑΝΤΑ', 'ΚΟΥΚΛΑ', 'ΠΑΤΙΝΙ', 'ΚΟΥΝΙΑ', 'ΜΗΧΑΝΗ',
      'ΣΚΥΛΟΣ', 'ΧΟΙΡΟΣ', 'ΤΑΥΡΟΣ', 'ΚΡΙΑΡΙ', 'ΤΡΑΓΟΣ', 'ΚΑΜΗΛΑ',
      'ΜΑΙΜΟΥ', 'ΤΙΓΡΗΣ', 'ΓΑΡΙΔΑ', 'ΚΥΚΝΟΣ', 'ΓΑΥΡΟΣ', 'ΞΙΦΙΑΣ',
      'ΑΧΙΝΟΣ', 'ΚΟΧΥΛΙ', 'ΑΛΕΠΟΥ', 'ΧΕΛΩΝΑ', 'ΚΑΜΠΙΑ', 'ΑΡΑΧΝΗ',
      'ΓΕΡΑΚΙ', 'ΚΟΡΑΚΙ', 'ΑΗΔΟΝΙ', 'ΚΟΥΚΟΣ', 'ΟΡΤΥΚΙ', 'ΠΑΓΩΝΙ',
      'ΦΡΥΝΟΣ', 'ΑΧΛΑΔΙ', 'ΛΕΜΟΝΙ', 'ΠΕΠΟΝΙ', 'ΚΕΡΑΣΙ', 'ΑΝΑΝΑΣ',
      'ΜΑΝΓΚΟ', 'ΣΑΛΑΤΑ', 'ΠΑΤΑΤΑ', 'ΣΚΟΡΔΟ', 'ΑΡΑΚΑΣ', 'ΠΑΓΩΤΟ',
      'ΤΟΥΡΤΑ', 'ΚΑΡΟΤΟ', 'ΛΑΧΑΝΟ', 'ΦΑΣΟΛΙ', 'ΡΕΒΙΘΙ', 'ΚΟΥΚΙΑ',
      'ΣΑΛΑΜΙ', 'ΖΑΜΠΟΝ', 'ΦΙΛΕΤΟ', 'ΚΕΦΤΕΣ', 'ΑΡΝΑΚΙ', 'ΚΟΜΠΟΣ',
      'ΜΙΣΘΟΣ', 'ΜΠΟΓΙΑ', 'ΠΟΙΗΜΑ', 'ΠΡΟΙΚΑ', 'ΠΥΡΓΟΣ', 'ΣΤΙΒΟΣ',
      'ΧΑΡΤΗΣ', 'ΜΕΓΑΛΗ', 'ΓΛΥΚΙΑ', 'ΑΣΧΗΜΗ', 'ΔΥΝΑΤΗ', 'ΚΑΘΑΡΗ',
      'ΜΑΛΑΚΗ', 'ΣΚΛΗΡΗ', 'ΠΑΙΡΝΩ', 'ΞΕΚΙΝΩ', 'ΚΟΙΤΑΩ', 'ΑΓΑΘΟΣ',
      'ΑΓΑΛΜΑ', 'ΑΓΑΜΟΣ', 'ΑΓΓΕΙΟ', 'ΑΓΕΝΗΣ', 'ΑΓΚΥΡΑ', 'ΑΓΝΟΙΑ',
      'ΑΓΟΝΟΣ', 'ΑΓΡΙΜΙ', 'ΑΓΡΙΟΣ', 'ΑΓΩΝΑΣ', 'ΑΓΩΝΙΑ', 'ΑΔΕΛΦΗ',
      'ΑΔΙΚΟΣ', 'ΑΔΟΛΟΣ', 'ΑΕΡΙΟΣ', 'ΑΓΚΑΘΙ', 'ΑΓΟΡΙΑ', 'ΒΑΓΟΝΙ',
      'ΒΑΘΜΟΣ', 'ΒΑΛΕΤΟ', 'ΒΑΛΙΖΑ', 'ΒΑΛΤΟΣ', 'ΒΑΛΩΜΑ', 'ΓΑΖΕΛΑ',
      'ΓΑΛΑΝΗ', 'ΓΑΛΕΡΑ', 'ΓΑΛΗΝΗ', 'ΓΑΛΛΙΑ', 'ΓΚΑΡΑΖ', 'ΓΑΣΤΡΑ',
      'ΓΕΛΟΙΟ', 'ΓΕΝΙΚΑ', 'ΓΕΡΑΝΙ', 'ΓΕΦΥΡΑ', 'ΓΙΑΛΟΣ', 'ΓΙΛΕΚΟ',
      'ΓΙΟΡΤΗ', 'ΓΙΟΥΧΑ', 'ΓΚΑΛΟΠ', 'ΓΚΡΙΠΗ', 'ΓΚΡΙΖΑ', 'ΓΚΡΟΥΠ',
      'ΓΛΑΡΟΣ', 'ΓΛΕΝΤΙ', 'ΓΛΙΤΣΑ', 'ΓΛΥΠΤΟ', 'ΓΟΝΕΑΣ', 'ΓΟΝΕΙΣ',
      'ΓΟΥΛΙΑ', 'ΓΡΑΜΜΑ', 'ΓΡΑΜΜΗ', 'ΓΡΑΠΤΑ', 'ΓΡΑΠΤΟ', 'ΓΡΙΑΝΑ',
      'ΓΡΙΛΙΑ', 'ΓΡΙΦΟΣ', 'ΓΡΟΘΙΑ', 'ΓΡΥΛΟΣ', 'ΓΡΥΠΑΣ', 'ΓΥΜΝΟΣ',
      'ΔΑΝΕΙΟ', 'ΔΑΠΑΝΗ', 'ΔΑΠΕΔΟ', 'ΔΕΙΓΜΑ', 'ΔΕΙΛΙΑ', 'ΔΕΙΠΝΟ',
      'ΔΕΚΑΔΑ', 'ΔΕΚΑΡΑ', 'ΔΕΛΕΑΡ', 'ΔΕΛΤΙΟ', 'ΔΕΛΦΟΣ', 'ΔΕΜΑΤΙ',
      'ΔΕΝΤΡΟ', 'ΔΕΣΜΟΣ', 'ΔΕΧΤΗΣ', 'ΔΗΛΑΔΗ', 'ΔΗΛΩΣΗ', 'ΔΙΑΙΤΑ',
      'ΔΙΒΑΝΙ', 'ΔΙΚΑΙΟ', 'ΔΙΚΟΠΗ', 'ΔΙΚΤΥΟ', 'ΔΙΜΗΝΟ', 'ΔΙΟΡΙΑ',
      'ΔΙΠΛΟΣ', 'ΔΙΠΟΛΟ', 'ΔΙΣΚΟΣ', 'ΔΙΤΥΠΟ', 'ΔΙΦΡΟΣ', 'ΔΙΦΥΗΣ',
      'ΔΙΧΑΛΑ', 'ΔΙΧΗΛΟ', 'ΔΟΚΑΡΙ', 'ΔΟΚΙΜΗ', 'ΔΟΛΩΜΑ', 'ΔΟΝΗΣΗ',
      'ΔΟΣΙΜΟ', 'ΔΟΥΛΙΑ', 'ΔΟΥΛΟΣ', 'ΔΟΥΝΑΙ', 'ΔΟΧΕΙΟ', 'ΔΡΑΚΟΣ',
      'ΔΡΑΧΜΗ', 'ΔΡΟΜΟΣ', 'ΔΡΟΣΙΑ', 'ΔΡΟΣΟΣ', 'ΔΡΥΜΟΣ', 'ΔΥΝΑΜΗ',
      'ΔΩΔΕΚΑ', 'ΔΩΔΩΝΗ', 'ΔΩΡΕΑΝ', 'ΕΑΥΤΟΣ', 'ΕΒΔΟΜΗ', 'ΕΒΕΝΟΣ',
      'ΕΓΓΟΝΗ', 'ΕΓΓΥΟΣ', 'ΕΓΕΡΣΗ', 'ΕΓΧΥΣΗ', 'ΕΔΑΦΟΣ', 'ΕΔΕΣΜΑ',
      'ΕΔΡΑΝΟ', 'ΕΙΔΗΣΗ', 'ΕΙΔΩΛΟ', 'ΕΙΚΟΝΑ', 'ΕΙΚΟΣΙ', 'ΕΙΡΗΝΗ',
      'ΕΙΡΜΟΣ', 'ΕΙΣΡΟΗ', 'ΖΑΓΟΡΙ', 'ΖΑΘΕΟΣ', 'ΖΑΚΕΤΑ', 'ΖΑΛΑΔΑ',
      'ΖΑΜΑΝΙ', 'ΖΑΟΥΡΑ', 'ΖΑΠΕΙΟ', 'ΖΑΦΤΗΣ', 'ΖΑΧΑΡΗ', 'ΖΒΟΥΡΑ',
      'ΖΕΟΥΣΑ', 'ΖΕΡΒΟΣ', 'ΖΕΣΤΟΣ', 'ΖΕΥΓΟΣ', 'ΖΗΛΕΙΑ', 'ΖΗΤΗΜΑ',
      'ΖΗΤΗΣΗ', 'ΖΗΤΙΜΑ', 'ΖΗΤΩΣΑ', 'ΗΓΕΣΙΑ', 'ΗΓΕΤΗΣ', 'ΗΓΗΤΩΡ',
      'ΗΘΙΚΟΣ', 'ΗΛΙΩΣΗ', 'ΗΛΩΤΑΣ', 'ΗΜΕΡΟΣ', 'ΘΑΛΕΙΑ', 'ΘΑΛΛΟΣ',
      'ΘΑΛΠΟΣ', 'ΘΑΛΣΙΟ', 'ΙΑΜΒΟΣ', 'ΙΑΣΜΟΣ', 'ΙΑΣΠΙΣ', 'ΙΑΤΡΟΣ',
      'ΙΓΚΛΟΥ', 'ΚΑΛΑΘΙ', 'ΚΑΛΑΜΙ', 'ΚΑΛΛΟΣ', 'ΚΑΛΥΒΑ', 'ΚΑΜΑΡΑ',
      'ΚΑΜΑΡΙ', 'ΚΑΜΕΡΑ', 'ΚΑΜΙΝΙ', 'ΛΑΓΑΝΑ', 'ΛΑΔΕΡΑ', 'ΛΑΔΕΡΟ',
      'ΛΑΔΙΚΟ', 'ΛΑΔΙΛΑ', 'ΝΑΥΤΗΣ', 'ΟΔΗΓΟΣ', 'ΤΑΞΙΔΙ', 'ΦΑΓΗΤΟ',
      'ΩΡΑΙΟΣ', 'ΣΚΥΛΟΙ', 'ΧΟΙΡΟΙ', 'ΤΑΥΡΟΙ', 'ΤΡΑΓΟΙ', 'ΚΥΚΝΟΙ',
      'ΓΑΥΡΟΙ', 'ΞΙΦΙΕΣ', 'ΑΧΙΝΟΙ', 'ΚΟΥΚΟΙ', 'ΦΡΥΝΟΙ', 'ΣΚΟΡΔΑ',
      'ΠΑΓΩΤΑ', 'ΚΑΡΟΤΑ', 'ΛΑΧΑΝΑ', 'ΦΙΛΕΤΑ', 'ΤΟΙΧΟΙ', 'ΨΥΓΕΙΑ',
      'ΒΙΒΛΙΑ', 'ΣΤΑΔΙΑ', 'ΓΗΠΕΔΑ', 'ΧΡΟΝΟΙ', 'ΑΝΕΜΟΙ', 'ΒΡΑΧΟΙ',
      'ΚΟΡΜΟΙ', 'ΚΡΙΝΟΙ', 'ΓΟΝΑΤΑ', 'ΛΑΙΜΟΙ', 'ΜΕΤΩΠΑ', 'ΚΑΠΕΛΑ',
      'ΣΚΥΛΟΥ', 'ΧΟΙΡΟΥ', 'ΤΑΥΡΟΥ', 'ΤΡΑΓΟΥ', 'ΚΥΚΝΟΥ', 'ΓΑΥΡΟΥ',
      'ΑΧΙΝΟΥ', 'ΚΟΥΚΟΥ', 'ΦΡΥΝΟΥ', 'ΤΟΙΧΟΥ', 'ΤΡΕΧΕΙ', 'ΠΑΙΖΕΙ',
      'ΒΛΕΠΕΙ', 'ΑΚΟΥΕΙ', 'ΓΡΑΦΕΙ', 'ΚΛΑΙΕΙ', 'ΜΠΟΡΕΙ', 'ΦΕΥΓΕΙ',
      'ΒΓΑΖΕΙ', 'ΠΕΦΤΕΙ', 'ΡΙΧΝΕΙ', 'ΦΕΡΝΕΙ', 'ΣΕΡΝΕΙ', 'ΜΙΛΑΕΙ',
      'ΓΕΛΑΕΙ', 'ΠΕΤΑΕΙ', 'ΖΗΤΑΕΙ', 'ΡΩΤΑΕΙ', 'ΜΕΓΑΛΟ', 'ΜΕΓΑΛΑ',
      'ΑΣΧΗΜΟ', 'ΑΣΧΗΜΑ', 'ΔΥΝΑΤΟ', 'ΔΥΝΑΤΑ', 'ΚΑΘΑΡΟ', 'ΚΑΘΑΡΑ',
      'ΜΑΛΑΚΟ', 'ΜΑΛΑΚΑ', 'ΣΚΛΗΡΟ', 'ΣΚΛΗΡΑ', 'ΑΓΑΘΟΙ', 'ΑΓΑΜΟΙ',
      'ΑΓΓΕΙΑ', 'ΑΓΟΝΟΙ', 'ΑΓΡΙΟΙ', 'ΑΓΩΝΕΣ', 'ΑΔΙΚΟΙ', 'ΑΔΟΛΟΙ',
      'ΑΕΡΙΟΙ', 'ΒΑΘΜΟΙ', 'ΒΑΛΕΤΑ', 'ΒΑΛΤΟΙ', 'ΓΙΑΛΟΙ', 'ΓΙΛΕΚΑ',
      'ΓΛΑΡΟΙ', 'ΓΛΥΠΤΑ', 'ΓΡΙΦΟΙ', 'ΓΡΥΛΟΙ', 'ΓΥΜΝΟΙ', 'ΔΑΝΕΙΑ',
      'ΔΑΠΕΔΑ', 'ΔΕΙΠΝΑ', 'ΔΕΛΤΙΑ', 'ΔΕΛΦΟΙ', 'ΔΕΝΤΡΑ', 'ΔΕΣΜΟΙ',
      'ΔΕΧΤΕΣ', 'ΔΙΚΑΙΑ', 'ΔΙΚΤΥΑ', 'ΔΙΜΗΝΑ', 'ΔΙΠΛΟΙ', 'ΔΙΠΟΛΑ',
      'ΔΙΣΚΟΙ', 'ΔΙΤΥΠΑ', 'ΔΙΦΡΟΙ', 'ΔΙΧΗΛΑ', 'ΔΟΥΛΟΙ', 'ΔΟΧΕΙΑ',
      'ΔΡΑΚΟΙ', 'ΔΡΟΜΟΙ', 'ΔΡΟΣΟΙ', 'ΔΡΥΜΟΙ', 'ΕΑΥΤΟΙ', 'ΕΒΕΝΟΙ',
      'ΕΓΓΥΟΙ', 'ΕΔΡΑΝΑ', 'ΕΙΔΩΛΑ', 'ΕΙΡΜΟΙ', 'ΖΑΘΕΟΙ', 'ΖΑΠΕΙΑ',
      'ΖΑΡΙΕΣ', 'ΖΑΦΤΕΣ', 'ΖΕΡΒΟΙ', 'ΖΕΣΤΟΙ', 'ΗΓΕΤΕΣ', 'ΗΘΙΚΟΙ',
      'ΗΛΩΤΕΣ', 'ΗΜΕΡΟΙ', 'ΘΑΛΛΟΙ', 'ΘΑΛΠΟΙ', 'ΙΑΜΒΟΙ', 'ΙΑΣΜΟΙ',
      'ΙΑΤΡΟΙ', 'ΛΑΔΙΚΑ', 'ΝΑΥΤΕΣ', 'ΟΔΗΓΟΙ', 'ΦΑΓΗΤΑ', 'ΩΡΑΙΟΙ',
      'ΑΓΑΠΗΣ', 'ΔΡΟΜΩΝ', 'ΚΗΠΟΥΣ', 'ΠΑΙΔΙΑ', 'ΑΝΤΡΕΣ', 'ΑΝΤΡΩΝ',
      'ΣΠΙΤΙΑ', 'ΛΙΜΝΕΣ', 'ΛΙΜΝΩΝ', 'ΧΙΟΝΙΑ', 'ΒΡΟΧΕΣ', 'ΚΥΜΑΤΑ',
      'ΦΙΛΟΥΣ', 'ΠΡΩΙΝΑ', 'ΒΡΑΔΙΑ', 'ΠΕΜΠΤΗ'
    ]
    else array[
      'ΓΑΤΟΣ', 'ΑΕΤΟΣ', 'ΛΥΚΟΣ', 'ΙΠΠΟΣ', 'ΤΟΝΟΣ', 'ΦΩΚΙΑ',
      'ΕΛΑΦΙ', 'ΑΛΟΓΟ', 'ΠΟΥΛΙ', 'ΠΑΠΙΑ', 'ΣΦΗΚΑ', 'ΜΥΔΙΑ',
      'ΚΡΕΑΣ', 'ΠΙΤΣΑ', 'ΣΟΥΠΑ', 'ΦΑΚΕΣ', 'ΧΥΜΟΣ', 'ΚΑΦΕΣ',
      'ΚΡΑΣΙ', 'ΜΠΙΡΑ', 'ΓΥΡΟΣ', 'ΚΡΕΜΑ', 'ΖΕΛΕΣ', 'ΦΑΝΤΑ',
      'ΣΠΙΤΙ', 'ΠΟΡΤΑ', 'ΣΚΑΛΑ', 'ΛΑΜΠΑ', 'ΡΟΛΟΙ', 'ΚΗΠΟΣ',
      'ΣΤΕΓΗ', 'ΠΙΑΤΟ', 'ΚΟΥΠΑ', 'ΧΤΕΝΑ', 'ΟΡΟΦΗ', 'ΤΖΑΚΙ',
      'ΦΥΛΛΟ', 'ΚΛΑΔΙ', 'ΠΕΥΚΟ', 'ΕΛΑΤΟ', 'ΜΗΛΙΑ', 'ΡΟΔΙΑ',
      'ΣΥΚΙΑ', 'ΗΛΙΟΣ', 'ΒΡΟΧΗ', 'ΧΙΟΝΙ', 'ΛΙΜΝΗ', 'ΒΟΥΝΟ',
      'ΛΟΦΟΣ', 'ΔΑΣΟΣ', 'ΠΑΡΚΟ', 'ΑΜΜΟΣ', 'ΠΕΤΡΑ', 'ΣΤΟΜΑ',
      'ΠΛΑΤΗ', 'ΔΟΝΤΙ', 'ΧΕΙΛΗ', 'ΦΡΥΔΙ', 'ΠΑΙΔΙ', 'ΦΙΛΟΣ',
      'ΨΑΡΑΣ', 'ΠΑΛΤΟ', 'ΜΑΓΙΟ', 'ΤΣΕΠΗ', 'ΣΤΥΛΟ', 'ΚΟΛΛΑ',
      'ΧΑΡΤΙ', 'ΜΠΑΛΑ', 'ΜΥΛΟΣ', 'ΤΡΕΝΟ', 'ΠΛΟΙΟ', 'ΒΑΡΚΑ',
      'ΧΩΡΙΟ', 'ΑΓΟΡΑ', 'ΝΥΧΤΑ', 'ΒΡΑΔΥ', 'ΛΕΠΤΟ', 'ΜΗΝΑΣ',
      'ΖΕΣΤΗ', 'ΠΑΓΟΣ', 'ΑΓΙΟΣ', 'ΑΕΡΑΣ', 'ΑΡΘΡΟ', 'ΑΣΤΡΟ',
      'ΑΦΡΟΣ', 'ΒΑΡΟΣ', 'ΒΕΛΟΣ', 'ΒΟΛΤΑ', 'ΒΥΘΟΣ', 'ΓΑΜΟΣ',
      'ΓΕΛΙΟ', 'ΓΕΝΟΣ', 'ΓΕΥΣΗ', 'ΓΙΑΛΙ', 'ΓΝΩΜΗ', 'ΔΕΡΜΑ',
      'ΔΕΣΜΗ', 'ΔΗΜΟΣ', 'ΔΡΑΣΗ', 'ΕΛΕΟΣ', 'ΕΣΤΙΑ', 'ΗΜΕΡΑ',
      'ΗΡΩΑΣ', 'ΘΑΥΜΑ', 'ΘΥΜΟΣ', 'ΙΣΤΟΣ', 'ΚΑΡΤΑ', 'ΚΛΑΣΗ',
      'ΚΛΙΜΑ', 'ΚΟΜΜΑ', 'ΚΟΝΤΑ', 'ΚΟΠΟΣ', 'ΚΡΗΝΗ', 'ΚΡΙΣΗ',
      'ΚΤΗΜΑ', 'ΚΥΒΟΣ', 'ΚΥΡΙΑ', 'ΛΑΘΟΣ', 'ΛΑΣΠΗ', 'ΛΕΣΧΗ',
      'ΛΕΥΚΟ', 'ΛΙΘΟΣ', 'ΛΙΣΤΑ', 'ΛΟΓΟΣ', 'ΜΑΝΙΑ', 'ΜΑΣΚΑ',
      'ΜΑΥΡΟ', 'ΜΕΛΟΣ', 'ΜΕΡΟΣ', 'ΜΕΤΡΟ', 'ΜΙΚΡΟ', 'ΜΙΣΟΣ',
      'ΜΟΙΡΑ', 'ΜΟΡΦΗ', 'ΜΠΟΤΑ', 'ΜΥΘΟΣ', 'ΝΕΥΡΟ', 'ΝΕΦΟΣ',
      'ΝΟΗΜΑ', 'ΝΟΜΟΣ', 'ΝΟΣΟΣ', 'ΝΟΤΑΣ', 'ΝΟΤΟΣ', 'ΞΕΝΟΣ',
      'ΞΙΦΟΣ', 'ΟΓΚΟΣ', 'ΟΘΟΝΗ', 'ΟΙΚΙΑ', 'ΟΜΑΔΑ', 'ΟΝΟΜΑ',
      'ΟΡΕΞΗ', 'ΟΡΚΟΣ', 'ΟΥΣΙΑ', 'ΠΑΘΟΣ', 'ΠΑΛΙΟ', 'ΠΑΝΤΑ',
      'ΠΑΠΑΣ', 'ΠΑΡΕΑ', 'ΠΑΡΟΝ', 'ΠΑΣΧΑ', 'ΠΑΥΣΗ', 'ΠΕΔΙΟ',
      'ΠΕΖΟΣ', 'ΠΕΙΝΑ', 'ΠΕΛΜΑ', 'ΠΕΝΤΕ', 'ΠΕΡΣΙ', 'ΠΗΛΟΣ',
      'ΠΙΑΝΟ', 'ΠΙΕΣΗ', 'ΠΙΚΡΑ', 'ΠΙΣΤΗ', 'ΠΛΑΚΑ', 'ΠΛΑΝΗ',
      'ΠΛΑΣΗ', 'ΠΛΗΓΗ', 'ΠΟΘΟΣ', 'ΠΟΛΛΑ', 'ΠΟΝΟΣ', 'ΠΟΥΡΟ',
      'ΠΡΑΞΗ', 'ΠΡΩΤΑ', 'ΠΡΩΤΗ', 'ΠΡΩΤΟ', 'ΠΤΗΣΗ', 'ΡΑΒΔΙ',
      'ΡΑΔΙΟ', 'ΡΑΜΜΑ', 'ΡΕΣΤΑ', 'ΡΕΥΜΑ', 'ΡΟΜΠΑ', 'ΡΟΥΧΑ',
      'ΣΑΚΟΣ', 'ΣΑΡΚΑ', 'ΣΑΥΡΑ', 'ΣΕΙΡΑ', 'ΣΙΩΠΗ', 'ΣΚΕΠΗ',
      'ΣΚΕΨΗ', 'ΣΚΗΝΗ', 'ΣΟΦΙΑ', 'ΣΟΦΟΣ', 'ΣΠΑΘΙ', 'ΣΠΙΘΑ',
      'ΣΤΑΣΗ', 'ΣΤΕΚΙ', 'ΣΤΕΝΟ', 'ΣΤΗΛΗ', 'ΣΤΟΛΗ', 'ΣΥΡΜΑ',
      'ΣΧΕΣΗ', 'ΣΧΗΜΑ', 'ΣΩΡΟΣ', 'ΤΑΒΛΙ', 'ΤΑΡΤΑ', 'ΤΑΦΟΣ',
      'ΤΕΚΝΟ', 'ΤΕΛΟΣ', 'ΤΕΝΤΑ', 'ΤΕΡΑΣ', 'ΤΕΧΝΗ', 'ΤΜΗΜΑ',
      'ΤΟΚΟΣ', 'ΤΟΛΜΗ', 'ΤΟΠΟΣ', 'ΤΟΠΙΟ', 'ΤΡΕΛΑ', 'ΤΡΟΠΗ',
      'ΤΡΟΦΗ', 'ΤΡΥΠΑ', 'ΤΥΠΟΣ', 'ΥΓΕΙΑ', 'ΥΛΙΚΟ', 'ΥΜΝΟΣ',
      'ΥΠΝΟΣ', 'ΦΑΡΜΑ', 'ΦΑΡΟΣ', 'ΦΛΕΒΑ', 'ΦΟΒΟΣ', 'ΦΟΡΟΣ',
      'ΦΤΕΡΟ', 'ΦΩΤΙΑ', 'ΧΑΡΜΑ', 'ΧΑΣΜΑ', 'ΧΙΛΙΑ', 'ΧΝΩΤΟ',
      'ΧΟΡΔΗ', 'ΧΟΡΟΣ', 'ΧΟΡΤΟ', 'ΧΡΕΙΑ', 'ΧΡΕΟΣ', 'ΧΡΗΜΑ',
      'ΧΡΗΣΗ', 'ΧΡΥΣΟ', 'ΧΡΩΜΑ', 'ΧΥΤΡΑ', 'ΨΗΦΟΣ', 'ΨΥΧΡΑ',
      'ΨΩΝΙΑ', 'ΩΡΑΙΟ', 'ΑΝΘΟΣ', 'ΚΑΛΟΣ', 'ΚΑΚΟΣ', 'ΨΗΛΟΣ',
      'ΑΡΓΟΣ', 'ΚΡΥΟΣ', 'ΞΙΝΟΣ', 'ΓΕΡΟΣ', 'ΜΙΚΡΗ', 'ΩΡΑΙΑ',
      'ΚΟΝΤΗ', 'ΛΕΠΤΗ', 'ΠΙΚΡΗ', 'ΠΑΛΙΑ', 'ΒΡΕΧΩ', 'ΤΡΕΧΩ',
      'ΠΑΙΖΩ', 'ΒΛΕΠΩ', 'ΑΚΟΥΩ', 'ΓΡΑΦΩ', 'ΚΛΑΙΩ', 'ΜΠΟΡΩ',
      'ΦΕΥΓΩ', 'ΒΓΑΖΩ', 'ΠΕΦΤΩ', 'ΡΙΧΝΩ', 'ΚΟΙΤΩ', 'ΠΕΡΝΩ',
      'ΦΕΡΝΩ', 'ΣΕΡΝΩ', 'ΑΓΑΠΩ', 'ΜΙΛΑΩ', 'ΓΕΛΑΩ', 'ΠΕΤΑΩ',
      'ΚΡΑΤΩ', 'ΖΗΤΑΩ', 'ΡΩΤΑΩ', 'ΑΓΑΠΗ', 'ΚΙΜΑΣ', 'ΛΕΓΚΟ',
      'ΒΩΛΟΣ', 'ΑΓΕΛΗ', 'ΑΓΝΟΣ', 'ΑΓΟΡΙ', 'ΑΓΡΟΣ', 'ΑΓΧΟΣ',
      'ΑΔΕΙΑ', 'ΑΖΩΤΟ', 'ΑΗΔΙΑ', 'ΑΔΥΤΟ', 'ΑΕΡΙΑ', 'ΑΕΡΙΟ',
      'ΑΕΡΟΣ', 'ΑΗΘΗΣ', 'ΑΘΕΟΣ', 'ΑΛΟΓΑ', 'ΠΟΔΙΑ', 'ΧΕΡΙΑ',
      'ΜΑΤΙΑ', 'ΧΥΜΟΙ', 'ΓΥΡΟΙ', 'ΚΗΠΟΙ', 'ΠΙΑΤΑ', 'ΦΥΛΛΑ',
      'ΠΕΥΚΑ', 'ΕΛΑΤΑ', 'ΗΛΙΟΙ', 'ΒΟΥΝΑ', 'ΛΟΦΟΙ', 'ΠΑΡΚΑ',
      'ΑΜΜΟΙ', 'ΦΙΛΟΙ', 'ΠΑΛΤΑ', 'ΜΥΛΟΙ', 'ΤΡΕΝΑ', 'ΠΛΟΙΑ',
      'ΧΩΡΙΑ', 'ΛΕΠΤΑ', 'ΜΗΝΕΣ', 'ΠΑΓΟΙ', 'ΜΙΚΡΑ', 'ΚΟΝΤΟ',
      'ΖΕΣΤΑ', 'ΖΕΣΤΟ', 'ΠΙΚΡΟ', 'ΓΛΥΚΑ', 'ΓΛΥΚΟ', 'ΑΣΠΡΟ',
      'ΑΣΗΜΙ', 'ΠΕΡΛΑ', 'ΤΡΙΤΗ', 'ΜΑΙΟΣ', 'ΕΝΝΙΑ', 'ΕΚΑΤΟ',
      'ΒΟΛΕΙ', 'ΤΕΝΙΣ', 'ΣΚΑΚΙ', 'ΝΤΑΜΑ', 'ΒΙΟΛΙ', 'ΚΟΡΝΟ',
      'ΜΑΓΜΑ', 'ΠΑΧΝΗ', 'ΦΑΣΣΑ', 'ΛΑΓΟΣ', 'ΑΣΒΟΣ', 'ΒΙΔΡΑ',
      'ΖΕΒΡΑ', 'ΡΕΓΓΑ', 'ΡΟΦΟΣ', 'ΧΑΝΟΣ', 'ΠΕΡΚΑ', 'ΑΒΡΟΣ',
      'ΑΓΑΘΟ', 'ΑΙΓΙΣ', 'ΑΙΤΙΑ', 'ΑΙΤΙΟ', 'ΑΙΧΜΗ', 'ΑΙΩΡΑ',
      'ΒΑΘΟΣ', 'ΒΑΘΡΟ', 'ΒΑΙΝΩ', 'ΒΑΛΜΑ', 'ΒΑΜΜΑ', 'ΒΑΜΟΣ',
      'ΓΑΝΤΙ', 'ΓΕΝΙΑ', 'ΓΕΝΝΑ', 'ΓΕΥΜΑ', 'ΓΗΡΑΣ', 'ΓΝΩΣΗ',
      'ΓΟΝΟΣ', 'ΓΡΑΦΗ', 'ΓΡΙΠΗ', 'ΓΥΜΝΟ', 'ΓΥΠΑΣ', 'ΓΥΨΟΣ',
      'ΓΩΝΙΑ', 'ΔΑΚΡΥ', 'ΔΑΦΝΗ', 'ΔΕΞΙΑ', 'ΔΗΘΕΝ', 'ΔΙΠΛΑ',
      'ΔΙΠΛΗ', 'ΔΙΠΛΟ', 'ΔΙΧΩΣ', 'ΔΙΩΞΗ', 'ΔΟΓΜΑ', 'ΔΟΚΟΣ',
      'ΔΟΛΟΣ', 'ΔΟΜΟΣ', 'ΔΟΥΛΗ', 'ΔΡΑΜΑ', 'ΔΡΑΜΙ', 'ΔΥΑΔΑ',
      'ΔΥΤΗΣ', 'ΔΩΡΕΑ', 'ΔΩΡΟΝ', 'ΕΘΙΜΟ', 'ΕΙΧΕΣ', 'ΖΑΒΟΣ',
      'ΖΑΝΤΑ', 'ΖΕΛΙΑ', 'ΖΕΝΙΘ', 'ΖΕΝΙΤ', 'ΖΕΥΞΗ', 'ΖΗΛΙΑ',
      'ΖΗΛΟΣ', 'ΖΗΜΙΑ', 'ΗΔΟΝΗ', 'ΗΘΙΚΗ', 'ΗΘΙΚΟ', 'ΘΑΛΙΑ',
      'ΘΑΛΛΩ', 'ΘΑΛΟΣ', 'ΘΑΛΟΥ', 'ΘΑΛΠΑ', 'ΘΑΛΠΗ', 'ΓΑΤΟΥ',
      'ΑΕΤΟΥ', 'ΛΥΚΟΥ', 'ΙΠΠΟΥ', 'ΤΟΝΟΥ', 'ΓΥΡΟΥ', 'ΚΗΠΟΥ',
      'ΛΟΦΟΥ', 'ΠΑΓΟΥ', 'ΑΓΙΟΥ', 'ΑΦΡΟΥ', 'ΒΥΘΟΥ', 'ΓΑΜΟΥ',
      'ΔΗΜΟΥ', 'ΘΥΜΟΥ', 'ΙΣΤΟΥ', 'ΚΥΒΟΥ', 'ΛΙΘΟΥ', 'ΛΟΓΟΥ',
      'ΜΥΘΟΥ', 'ΜΥΛΟΥ', 'ΝΟΜΟΥ', 'ΝΟΣΟΥ', 'ΝΟΤΟΥ', 'ΞΕΝΟΥ',
      'ΟΓΚΟΥ', 'ΟΡΚΟΥ', 'ΠΕΖΟΥ', 'ΠΗΛΟΥ', 'ΠΟΘΟΥ', 'ΠΟΝΟΥ',
      'ΣΑΚΟΥ', 'ΣΟΦΟΥ', 'ΣΩΡΟΥ', 'ΤΑΦΟΥ', 'ΤΟΚΟΥ', 'ΤΟΠΟΥ',
      'ΤΥΠΟΥ', 'ΥΜΝΟΥ', 'ΥΠΝΟΥ', 'ΦΑΡΟΥ', 'ΦΙΛΟΥ', 'ΦΟΒΟΥ',
      'ΦΟΡΟΥ', 'ΧΑΡΤΗ', 'ΧΟΡΟΥ', 'ΧΥΜΟΥ', 'ΨΗΦΟΥ'
    ]
  end;
$$;

-- Category emoji per kids answer, index-aligned with the kids pool.
create or replace function public.lingo_kids_categories()
returns text[]
language sql
immutable
security definer
set search_path = ''
as $$
  select array[
      '🐾', '🐾', '🐾', '🐾', '🐾', '🐾',
      '🐾', '🐾', '🐾', '🐾', '🐾', '🐾',
      '🍎', '🍎', '🍎', '🍎', '🍎', '🍎',
      '🍎', '🍎', '🍎', '🍎', '🍎', '🍎',
      '🍎', '🍎', '🍎', '🍎', '🍎', '🍎',
      '🍎', '🏠', '🏠', '🏠', '🏠', '🏠',
      '🏠', '🏠', '🏠', '🏠', '🏠', '🏠',
      '🌿', '🌿', '🌿', '🌿', '🌿', '🌿',
      '🌿', '🌿', '🌿', '🌿', '🌿', '🌿',
      '🌿', '🌿', '🙂', '🙂', '🙂', '🙂',
      '🙂', '🙂', '🙂', '🙂', '🙂', '🙂',
      '🙂', '🙂', '🙂', '🙂', '🙂', '🙂',
      '👕', '👕', '🎨', '🎨', '🎨', '🎨',
      '🎨', '🎨', '🎨', '🎨', '🎨', '🎨',
      '🎨', '🚗', '🚗', '🚗', '🚗', '🚗',
      '☀️', '☀️', '☀️', '☀️', '💭', '💭',
      '💭', '💭', '💭', '💭', '💭', '💭',
      '💭', '💭', '💭', '💭', '💭', '💭',
      '💭', '💭', '💭', '💭', '💭', '💭',
      '💭', '💭', '💭', '💭', '💭', '💭',
      '💭', '💭', '💭', '💭', '💭', '💭',
      '💭', '💭', '💭', '💭', '💭', '💭',
      '💭', '💭', '💭', '💭', '💭', '💭',
      '💭', '💭', '💭', '💭', '💭', '💭',
      '💭', '💭', '💭', '💭', '💭', '💭',
      '💭', '💭', '💭', '💭', '💭', '💭',
      '💭', '💭', '💭', '💭', '💭', '💭',
      '💭', '💭', '💭'
    ];
$$;
-- END GENERATED LINGO POOLS

-- Colour pattern for a guess: G right place, Y in the word elsewhere,
-- X not in the word. Two passes so duplicate letters are handled
-- correctly (greens consume copies first), mirroring evaluateGuess()
-- in src/lingo/engine.ts.
create or replace function public.lingo_pattern(p_guess text, p_answer text)
returns text
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  v_len integer := char_length(p_answer);
  v_result text[] := array_fill('X'::text, array[v_len]);
  v_remaining text[] := array[]::text[];
  i integer;
  v_pos integer;
begin
  for i in 1..v_len loop
    if substring(p_guess from i for 1) = substring(p_answer from i for 1) then
      v_result[i] := 'G';
    else
      v_remaining := v_remaining || substring(p_answer from i for 1);
    end if;
  end loop;
  for i in 1..v_len loop
    if v_result[i] = 'X' then
      v_pos := array_position(v_remaining, substring(p_guess from i for 1));
      if v_pos is not null then
        v_result[i] := 'Y';
        v_remaining := v_remaining[1:v_pos - 1] || v_remaining[v_pos + 1:];
      end if;
    end if;
  end loop;
  return array_to_string(v_result, '');
end;
$$;

-- Uniform state payload. The secret word is included only once the
-- battle is finished; the kids category emoji only after the start;
-- guesses only ever the caller's own.
create or replace function public.lingo_battle_state_json(
  p_battle_id uuid,
  p_profile_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle public.lingo_battles%rowtype;
  v_secret public.lingo_secrets%rowtype;
  v_started boolean;
begin
  select * into v_battle from public.lingo_battles where id = p_battle_id;
  select * into v_secret from public.lingo_secrets where battle_id = p_battle_id;
  v_started := v_battle.status in ('countdown', 'playing', 'finished')
    and v_battle.starts_at is not null
    and v_battle.starts_at <= now();
  return jsonb_build_object(
    'battle', to_jsonb(v_battle),
    'players', coalesce((
      select jsonb_agg(to_jsonb(p) order by p.slot)
      from public.lingo_players p
      where p.battle_id = p_battle_id
    ), '[]'::jsonb),
    'my_guesses', coalesce((
      select jsonb_agg(
        jsonb_build_object('guess', g.guess, 'pattern', g.pattern)
        order by g.attempt_no
      )
      from public.lingo_guesses g
      where g.battle_id = p_battle_id
        and g.profile_id = p_profile_id
    ), '[]'::jsonb),
    'category_emoji', case when v_started then v_secret.category_emoji end,
    'word', case when v_battle.status = 'finished' then v_secret.word end
  );
end;
$$;

-- Ranking: solved players first by fewest attempts, then fastest
-- finish; exhausted players after them; players who left last.
create or replace function public.finalize_lingo_battle(p_battle_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_winner uuid;
begin
  with ranked as (
    select
      id,
      rank() over (
        order by
          (status = 'left'),
          solved desc,
          attempts_used asc,
          finished_at asc nulls last
      ) as r
    from public.lingo_players
    where battle_id = p_battle_id
  )
  update public.lingo_players p
  set rank = ranked.r,
      status = case when p.status = 'left' then 'left' else 'finished' end,
      finished_at = coalesce(p.finished_at, now())
  from ranked
  where p.id = ranked.id;

  select case when count(*) = 1 then min(profile_id::text)::uuid end
    into v_winner
  from public.lingo_players
  where battle_id = p_battle_id and rank = 1 and solved;

  update public.lingo_battles
  set status = 'finished',
      finished_at = now(),
      winner_profile_id = v_winner
  where id = p_battle_id;
end;
$$;

-- Countdown -> playing once starts_at passes; finish once nobody is
-- still guessing.
create or replace function public.advance_lingo_battle(p_battle_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle public.lingo_battles%rowtype;
begin
  select * into v_battle
  from public.lingo_battles
  where id = p_battle_id
  for update;
  if not found then
    return;
  end if;

  if v_battle.status = 'countdown' and v_battle.starts_at <= now() then
    update public.lingo_players
    set status = 'playing'
    where battle_id = p_battle_id and status = 'ready';
    update public.lingo_battles
    set status = 'playing'
    where id = p_battle_id;
    v_battle.status := 'playing';
  end if;

  if v_battle.status = 'playing'
     and not exists (
       select 1 from public.lingo_players
       where battle_id = p_battle_id and status = 'playing'
     )
     and exists (
       select 1 from public.lingo_players
       where battle_id = p_battle_id and status <> 'left'
     ) then
    perform public.finalize_lingo_battle(p_battle_id);
  end if;
end;
$$;

-- Lazy expiry on every access. A started battle with guesses is
-- finalized instead of expired, so results are not lost.
create or replace function public.lock_lingo_battle(p_battle_id uuid)
returns public.lingo_battles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle public.lingo_battles%rowtype;
begin
  select * into v_battle
  from public.lingo_battles
  where id = p_battle_id
  for update;
  if not found then
    raise exception 'Το παιχνίδι δεν βρέθηκε' using hint = 'battle_not_found';
  end if;

  if v_battle.status in ('waiting', 'countdown', 'playing')
     and v_battle.expires_at <= now() then
    if v_battle.status in ('countdown', 'playing')
       and exists (
         select 1 from public.lingo_guesses where battle_id = p_battle_id
       ) then
      perform public.finalize_lingo_battle(p_battle_id);
    else
      update public.lingo_players
      set ready = false,
          status = case when status = 'left' then 'left' else 'joined' end
      where battle_id = p_battle_id;
      update public.lingo_battles
      set status = 'expired'
      where id = p_battle_id;
    end if;
    select * into v_battle from public.lingo_battles where id = p_battle_id;
  end if;

  return v_battle;
end;
$$;

create or replace function public.expire_stale_lingo_battles_for_profile(
  p_profile_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle_id uuid;
begin
  for v_battle_id in
    select b.id
    from public.lingo_battles b
    join public.lingo_players p on p.battle_id = b.id
    where p.profile_id = p_profile_id
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at <= now()
  loop
    perform public.lock_lingo_battle(v_battle_id);
  end loop;
end;
$$;

-- Mutual exclusion across all six games: every assert function now
-- also checks Lingo, and the new Lingo assert checks the other five.
-- (Stale battles never block: each check requires expires_at > now(),
-- so no other game's create path needs to expire Lingo battles.)
create or replace function public.assert_not_in_active_battle_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.battle_players p
    join public.battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.spot_players p
    join public.spot_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.draw_players p
    join public.draw_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.arrows_players p
    join public.arrows_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.quiz_players p
    join public.quiz_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.lingo_players p
    join public.lingo_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
end;
$$;

create or replace function public.assert_not_in_active_spot_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.battle_players p
    join public.battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.spot_players p
    join public.spot_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.draw_players p
    join public.draw_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.arrows_players p
    join public.arrows_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.quiz_players p
    join public.quiz_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.lingo_players p
    join public.lingo_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
end;
$$;

create or replace function public.assert_not_in_active_draw_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.battle_players p
    join public.battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.spot_players p
    join public.spot_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.draw_players p
    join public.draw_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.arrows_players p
    join public.arrows_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.quiz_players p
    join public.quiz_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.lingo_players p
    join public.lingo_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
end;
$$;

create or replace function public.assert_not_in_active_arrows_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.battle_players p
    join public.battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.spot_players p
    join public.spot_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.draw_players p
    join public.draw_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.arrows_players p
    join public.arrows_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.quiz_players p
    join public.quiz_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.lingo_players p
    join public.lingo_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
end;
$$;

create or replace function public.assert_not_in_active_quiz_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.battle_players p
    join public.battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.spot_players p
    join public.spot_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.draw_players p
    join public.draw_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.arrows_players p
    join public.arrows_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.quiz_players p
    join public.quiz_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.lingo_players p
    join public.lingo_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
end;
$$;

create or replace function public.assert_not_in_active_lingo_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.battle_players p
    join public.battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.spot_players p
    join public.spot_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.draw_players p
    join public.draw_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.arrows_players p
    join public.arrows_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.quiz_players p
    join public.quiz_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.lingo_players p
    join public.lingo_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception 'Έχεις ήδη ενεργό παιχνίδι'
      using hint = 'already_in_battle';
  end if;
end;
$$;

create or replace function public.start_lingo_battle(p_battle_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle public.lingo_battles%rowtype;
  v_pool text[];
  v_index integer;
begin
  select * into v_battle from public.lingo_battles where id = p_battle_id;
  v_pool := public.lingo_answer_pool(v_battle.difficulty);
  v_index := 1 + floor(random() * array_length(v_pool, 1))::integer;

  delete from public.lingo_guesses where battle_id = p_battle_id;
  insert into public.lingo_secrets (battle_id, family_id, word, category_emoji)
  values (
    p_battle_id,
    v_battle.family_id,
    v_pool[v_index],
    case
      when v_battle.difficulty = 'kids'
        then (public.lingo_kids_categories())[v_index]
    end
  )
  on conflict (battle_id) do update
    set word = excluded.word,
        category_emoji = excluded.category_emoji;

  update public.lingo_players
  set attempts_used = 0, solved = false, finished_at = null, rank = null
  where battle_id = p_battle_id;

  update public.lingo_battles
  set status = 'countdown',
      starts_at = now() + interval '5 seconds',
      finished_at = null,
      winner_profile_id = null,
      expires_at = now() + interval '30 minutes'
  where id = p_battle_id;
end;
$$;

create or replace function public.create_lingo_battle(p_difficulty text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_battle public.lingo_battles%rowtype;
begin
  v_profile := public.require_current_profile();
  if p_difficulty not in ('kids', 'family', 'hard') then
    raise exception 'Διάλεξε επίπεδο δυσκολίας' using hint = 'invalid_difficulty';
  end if;
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_draw_battles_for_profile(v_profile.id);
  perform public.expire_stale_arrows_battles_for_profile(v_profile.id);
  perform public.expire_stale_quiz_battles_for_profile(v_profile.id);
  perform public.expire_stale_lingo_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_lingo_battle(v_profile.id);

  insert into public.lingo_battles (
    family_id, host_profile_id, code, difficulty, word_length, max_attempts
  )
  values (
    v_profile.family_id,
    v_profile.id,
    public.generate_battle_code(),
    p_difficulty,
    public.lingo_word_length(p_difficulty),
    public.lingo_max_attempts(p_difficulty)
  )
  returning * into v_battle;

  insert into public.lingo_players (battle_id, family_id, profile_id, slot, is_host)
  values (v_battle.id, v_profile.family_id, v_profile.id, 1, true);

  return public.lingo_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

create or replace function public.join_lingo_battle(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_battle public.lingo_battles%rowtype;
  v_slot integer;
begin
  v_profile := public.require_current_profile();
  select * into v_battle
  from public.lingo_battles
  where code = upper(trim(p_code))
    and family_id = v_profile.family_id
    and status in ('waiting', 'countdown', 'playing')
  order by created_at desc
  limit 1;
  if not found then
    raise exception 'Δεν βρέθηκε παιχνίδι με αυτόν τον κωδικό'
      using hint = 'battle_not_found';
  end if;

  v_battle := public.lock_lingo_battle(v_battle.id);

  if exists (
    select 1 from public.lingo_players
    where battle_id = v_battle.id and profile_id = v_profile.id
      and status <> 'left'
  ) then
    return public.lingo_battle_state_json(v_battle.id, v_profile.id);
  end if;

  if v_battle.status <> 'waiting' then
    raise exception 'Το παιχνίδι έχει ήδη ξεκινήσει'
      using hint = 'battle_already_started';
  end if;

  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_draw_battles_for_profile(v_profile.id);
  perform public.expire_stale_arrows_battles_for_profile(v_profile.id);
  perform public.expire_stale_quiz_battles_for_profile(v_profile.id);
  perform public.expire_stale_lingo_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_lingo_battle(v_profile.id, v_battle.id);

  select min(candidate) into v_slot
  from generate_series(1, 4) as candidate
  where not exists (
    select 1 from public.lingo_players
    where battle_id = v_battle.id and slot = candidate
  );
  if v_slot is null then
    raise exception 'Το παιχνίδι είναι γεμάτο' using hint = 'battle_full';
  end if;

  insert into public.lingo_players (battle_id, family_id, profile_id, slot)
  values (v_battle.id, v_profile.family_id, v_profile.id, v_slot)
  on conflict (battle_id, profile_id) do update
    set status = 'joined', ready = false, slot = excluded.slot,
        attempts_used = 0, solved = false, finished_at = null, rank = null;

  return public.lingo_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

create or replace function public.set_lingo_ready(
  p_battle_id uuid,
  p_ready boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_battle public.lingo_battles%rowtype;
  v_count integer;
  v_ready integer;
begin
  v_profile := public.require_current_profile();
  v_battle := public.lock_lingo_battle(p_battle_id);
  if v_battle.family_id <> v_profile.family_id then
    raise exception 'Το παιχνίδι δεν βρέθηκε' using hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.lingo_players
    where battle_id = p_battle_id and profile_id = v_profile.id
      and status <> 'left'
  ) then
    raise exception 'Δεν συμμετέχεις σε αυτό το παιχνίδι'
      using hint = 'not_a_player';
  end if;

  if v_battle.status = 'waiting' then
    update public.lingo_players
    set ready = p_ready,
        status = case when p_ready then 'ready' else 'joined' end
    where battle_id = p_battle_id and profile_id = v_profile.id;

    select count(*), count(*) filter (where ready)
      into v_count, v_ready
    from public.lingo_players
    where battle_id = p_battle_id and status <> 'left';

    if v_count >= 2 and v_ready = v_count then
      perform public.start_lingo_battle(p_battle_id);
    end if;
  elsif v_battle.status = 'countdown' and not p_ready then
    -- Cancelling during the countdown returns everyone to the lobby.
    delete from public.lingo_secrets where battle_id = p_battle_id;
    delete from public.lingo_guesses where battle_id = p_battle_id;
    update public.lingo_players
    set ready = false, status = 'joined',
        attempts_used = 0, solved = false, finished_at = null, rank = null
    where battle_id = p_battle_id and status <> 'left';
    update public.lingo_battles
    set status = 'waiting', starts_at = null
    where id = p_battle_id;
  end if;

  perform public.advance_lingo_battle(p_battle_id);
  return public.lingo_battle_state_json(p_battle_id, v_profile.id);
end;
$$;

create or replace function public.get_lingo_battle_state(p_battle_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_battle public.lingo_battles%rowtype;
begin
  v_profile := public.require_current_profile();
  v_battle := public.lock_lingo_battle(p_battle_id);
  if v_battle.family_id <> v_profile.family_id then
    raise exception 'Το παιχνίδι δεν βρέθηκε' using hint = 'battle_not_found';
  end if;
  perform public.advance_lingo_battle(p_battle_id);
  return public.lingo_battle_state_json(p_battle_id, v_profile.id);
end;
$$;

create or replace function public.submit_lingo_guess(
  p_battle_id uuid,
  p_guess text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_battle public.lingo_battles%rowtype;
  v_player public.lingo_players%rowtype;
  v_secret public.lingo_secrets%rowtype;
  v_guess text;
  v_pattern text;
  v_solved boolean;
  v_attempts integer;
begin
  v_profile := public.require_current_profile();
  v_battle := public.lock_lingo_battle(p_battle_id);
  if v_battle.family_id <> v_profile.family_id then
    raise exception 'Το παιχνίδι δεν βρέθηκε' using hint = 'battle_not_found';
  end if;
  perform public.advance_lingo_battle(p_battle_id);
  select * into v_battle from public.lingo_battles where id = p_battle_id;

  select * into v_player
  from public.lingo_players
  where battle_id = p_battle_id and profile_id = v_profile.id
  for update;
  if not found or v_player.status = 'left' then
    raise exception 'Δεν συμμετέχεις σε αυτό το παιχνίδι'
      using hint = 'not_a_player';
  end if;
  if v_battle.status <> 'playing' or v_player.status <> 'playing' then
    raise exception 'Το παιχνίδι δεν είναι σε εξέλιξη'
      using hint = 'battle_not_playing';
  end if;

  -- Normalise: uppercase, tonos/dialytika stripped, final sigma -> sigma.
  v_guess := translate(
    upper(trim(coalesce(p_guess, ''))),
    'ΆΈΉΊΌΎΏΪΫς',
    'ΑΕΗΙΟΥΩΙΥΣ'
  );
  if char_length(v_guess) <> v_battle.word_length
     or v_guess !~ '^[Α-Ω]+$' then
    raise exception 'Η λέξη πρέπει να έχει % γράμματα', v_battle.word_length
      using hint = 'invalid_guess';
  end if;
  if not (v_guess = any (public.lingo_allowed_words(v_battle.difficulty))) then
    -- No attempt is consumed for an unknown word.
    raise exception 'Δεν ξέρω αυτή τη λέξη' using hint = 'unknown_word';
  end if;

  select * into v_secret from public.lingo_secrets where battle_id = p_battle_id;
  if not found then
    raise exception 'Το παιχνίδι δεν είναι σε εξέλιξη'
      using hint = 'battle_not_playing';
  end if;

  v_pattern := public.lingo_pattern(v_guess, v_secret.word);
  v_solved := v_guess = v_secret.word;
  v_attempts := v_player.attempts_used + 1;

  insert into public.lingo_guesses (
    battle_id, family_id, profile_id, attempt_no, guess, pattern
  )
  values (
    p_battle_id, v_battle.family_id, v_profile.id,
    v_attempts, v_guess, v_pattern
  );

  update public.lingo_players
  set attempts_used = v_attempts,
      solved = v_solved,
      status = case
        when v_solved or v_attempts >= v_battle.max_attempts
          then 'finished'
        else 'playing'
      end,
      finished_at = case
        when v_solved or v_attempts >= v_battle.max_attempts
          then now()
        else finished_at
      end
  where id = v_player.id;

  perform public.advance_lingo_battle(p_battle_id);
  return public.lingo_battle_state_json(p_battle_id, v_profile.id);
end;
$$;

create or replace function public.leave_lingo_battle(p_battle_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_battle public.lingo_battles%rowtype;
  v_remaining integer;
  v_new_host uuid;
begin
  v_profile := public.require_current_profile();
  v_battle := public.lock_lingo_battle(p_battle_id);
  if v_battle.family_id <> v_profile.family_id then
    raise exception 'Το παιχνίδι δεν βρέθηκε' using hint = 'battle_not_found';
  end if;

  update public.lingo_players
  set status = 'left', ready = false, is_host = false
  where battle_id = p_battle_id and profile_id = v_profile.id;

  select count(*) into v_remaining
  from public.lingo_players
  where battle_id = p_battle_id and status <> 'left';

  if v_battle.status = 'countdown' and v_remaining < 2 then
    delete from public.lingo_secrets where battle_id = p_battle_id;
    delete from public.lingo_guesses where battle_id = p_battle_id;
    update public.lingo_players
    set ready = false,
        status = case when status = 'left' then 'left' else 'joined' end,
        attempts_used = 0, solved = false, finished_at = null, rank = null
    where battle_id = p_battle_id;
    update public.lingo_battles
    set status = 'waiting', starts_at = null
    where id = p_battle_id;
  elsif v_battle.status in ('countdown', 'playing') and v_remaining = 0 then
    if exists (
      select 1 from public.lingo_guesses where battle_id = p_battle_id
    ) then
      perform public.finalize_lingo_battle(p_battle_id);
    else
      update public.lingo_battles
      set status = 'cancelled'
      where id = p_battle_id;
    end if;
  end if;

  -- Host transfer to the earliest remaining player.
  if v_remaining > 0 and not exists (
    select 1 from public.lingo_players
    where battle_id = p_battle_id and is_host and status <> 'left'
  ) then
    select profile_id into v_new_host
    from public.lingo_players
    where battle_id = p_battle_id and status <> 'left'
    order by slot
    limit 1;
    update public.lingo_players
    set is_host = true
    where battle_id = p_battle_id and profile_id = v_new_host;
    update public.lingo_battles
    set host_profile_id = v_new_host
    where id = p_battle_id;
  end if;

  perform public.advance_lingo_battle(p_battle_id);
  return public.lingo_battle_state_json(p_battle_id, v_profile.id);
end;
$$;

create or replace function public.rematch_lingo_battle(p_battle_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_battle public.lingo_battles%rowtype;
  v_new public.lingo_battles%rowtype;
  v_slot integer := 0;
  v_participant record;
begin
  v_profile := public.require_current_profile();
  v_battle := public.lock_lingo_battle(p_battle_id);
  if v_battle.family_id <> v_profile.family_id then
    raise exception 'Το παιχνίδι δεν βρέθηκε' using hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.lingo_players
    where battle_id = p_battle_id and profile_id = v_profile.id
      and status <> 'left'
  ) then
    raise exception 'Δεν συμμετέχεις σε αυτό το παιχνίδι'
      using hint = 'not_a_player';
  end if;

  -- Idempotent while a live rematch exists.
  select * into v_new
  from public.lingo_battles
  where rematch_of_battle_id = p_battle_id
    and status in ('waiting', 'countdown', 'playing')
  order by created_at desc
  limit 1;
  if found then
    if not exists (
      select 1 from public.lingo_players
      where battle_id = v_new.id and profile_id = v_profile.id
        and status <> 'left'
    ) then
      perform public.assert_not_in_active_lingo_battle(v_profile.id, v_new.id);
      select min(candidate) into v_slot
      from generate_series(1, 4) as candidate
      where not exists (
        select 1 from public.lingo_players
        where battle_id = v_new.id and slot = candidate
      );
      if v_slot is not null then
        insert into public.lingo_players (battle_id, family_id, profile_id, slot)
        values (v_new.id, v_profile.family_id, v_profile.id, v_slot)
        on conflict (battle_id, profile_id) do update
          set status = 'joined', ready = false, slot = excluded.slot;
      end if;
    end if;
    return public.lingo_battle_state_json(v_new.id, v_profile.id);
  end if;

  perform public.assert_not_in_active_lingo_battle(v_profile.id, p_battle_id);

  insert into public.lingo_battles (
    family_id, host_profile_id, code, difficulty, word_length,
    max_attempts, rematch_of_battle_id
  )
  values (
    v_battle.family_id,
    v_profile.id,
    public.generate_battle_code(),
    v_battle.difficulty,
    v_battle.word_length,
    v_battle.max_attempts,
    p_battle_id
  )
  returning * into v_new;

  -- Pre-join previous participants who are not in another battle.
  for v_participant in
    select p.profile_id
    from public.lingo_players p
    where p.battle_id = p_battle_id and p.status <> 'left'
    order by (p.profile_id = v_profile.id) desc, p.slot
  loop
    begin
      perform public.assert_not_in_active_lingo_battle(
        v_participant.profile_id, p_battle_id
      );
    exception when others then
      continue;
    end;
    v_slot := v_slot + 1;
    if v_slot > 4 then
      exit;
    end if;
    insert into public.lingo_players (
      battle_id, family_id, profile_id, slot, is_host
    )
    values (
      v_new.id, v_battle.family_id, v_participant.profile_id, v_slot,
      v_participant.profile_id = v_profile.id
    );
  end loop;

  return public.lingo_battle_state_json(v_new.id, v_profile.id);
end;
$$;

create or replace function public.expire_lingo_battle(p_battle_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_battle public.lingo_battles%rowtype;
begin
  v_profile := public.require_current_profile();
  v_battle := public.lock_lingo_battle(p_battle_id);
  if v_battle.family_id <> v_profile.family_id then
    raise exception 'Το παιχνίδι δεν βρέθηκε' using hint = 'battle_not_found';
  end if;
  perform public.advance_lingo_battle(p_battle_id);
  return public.lingo_battle_state_json(p_battle_id, v_profile.id);
end;
$$;

alter table public.lingo_battles enable row level security;
alter table public.lingo_players enable row level security;
alter table public.lingo_secrets enable row level security;
alter table public.lingo_guesses enable row level security;

create policy "family can read lingo battles"
  on public.lingo_battles
  for select
  to authenticated
  using (family_id = public.current_family_id());

create policy "family can read lingo players"
  on public.lingo_players
  for select
  to authenticated
  using (family_id = public.current_family_id());

-- No policies on lingo_secrets / lingo_guesses: clients cannot read
-- the secret word or anyone's guesses directly.

revoke all on public.lingo_battles from public, anon, authenticated;
revoke all on public.lingo_players from public, anon, authenticated;
revoke all on public.lingo_secrets from public, anon, authenticated;
revoke all on public.lingo_guesses from public, anon, authenticated;
grant select on public.lingo_battles to authenticated;
grant select on public.lingo_players to authenticated;
grant all on public.lingo_battles to service_role;
grant all on public.lingo_players to service_role;
grant all on public.lingo_secrets to service_role;
grant all on public.lingo_guesses to service_role;

revoke all on function public.lingo_word_length(text)
  from public, anon, authenticated;
revoke all on function public.lingo_max_attempts(text)
  from public, anon, authenticated;
revoke all on function public.lingo_answer_pool(text)
  from public, anon, authenticated;
revoke all on function public.lingo_allowed_words(text)
  from public, anon, authenticated;
revoke all on function public.lingo_kids_categories()
  from public, anon, authenticated;
revoke all on function public.lingo_pattern(text, text)
  from public, anon, authenticated;
revoke all on function public.lingo_battle_state_json(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.finalize_lingo_battle(uuid)
  from public, anon, authenticated;
revoke all on function public.advance_lingo_battle(uuid)
  from public, anon, authenticated;
revoke all on function public.lock_lingo_battle(uuid)
  from public, anon, authenticated;
revoke all on function public.expire_stale_lingo_battles_for_profile(uuid)
  from public, anon, authenticated;
revoke all on function public.assert_not_in_active_lingo_battle(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.start_lingo_battle(uuid)
  from public, anon, authenticated;
revoke all on function public.derive_family_from_lingo_battle()
  from public, anon, authenticated;

grant execute on function public.create_lingo_battle(text) to authenticated;
grant execute on function public.join_lingo_battle(text) to authenticated;
grant execute on function public.set_lingo_ready(uuid, boolean) to authenticated;
grant execute on function public.get_lingo_battle_state(uuid) to authenticated;
grant execute on function public.submit_lingo_guess(uuid, text) to authenticated;
grant execute on function public.leave_lingo_battle(uuid) to authenticated;
grant execute on function public.rematch_lingo_battle(uuid) to authenticated;
grant execute on function public.expire_lingo_battle(uuid) to authenticated;

-- Realtime for the public tables only; secrets/guesses stay private.
alter publication supabase_realtime add table public.lingo_battles;
alter publication supabase_realtime add table public.lingo_players;
