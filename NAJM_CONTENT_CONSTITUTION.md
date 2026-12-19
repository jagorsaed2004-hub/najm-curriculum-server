# Najm Content Constitution — v1.2

> The fixed rulebook for turning **any curriculum** into a Najm content package.
> Give this file + a curriculum to an AI. It produces the package. A second AI reviews it.
> The game engine reads the package. Nothing in the engine changes per curriculum.

---

## 0. How to use this file

**To produce content**, paste this into any AI, then attach this file and the curriculum:

```
You are the Najm Content Producer. Follow NAJM_CONTENT_CONSTITUTION.md exactly (Part A + Part C).
Curriculum attached. curriculum_id = <id>. Stage(s) = <prek|kg1|kg2>. Planet IDs = <list or "default">.
Output every file in section C.1, each in its own code block with its filename as the heading.
Do not invent fields, schemas or generators that are not in this file.
```

**To review content**, paste this into a *different* AI model than the one that produced it:

```
You are the Najm Content Reviewer. Follow NAJM_CONTENT_CONSTITUTION.md Part B exactly.
Attached: the constitution, the curriculum, and the content package.
Output review.md in the format of section B.3. Do not rewrite the package; list issues with exact IDs.
```

Pipeline: **Producer AI → validator script (engine CLI) → Reviewer AI → audio + image generation → game.**
Live play data later auto-flags weak exercises (see B.4).

---

# PART A — THE MODEL (Producer must know all of this)

## A.1 Core principle

The engine has 4 independent layers. Content only touches the bottom two.

| Layer | Knows about | Never knows about |
|---|---|---|
| Story / Planets | light units, planet IDs | letters, numbers, any subject |
| Mechanics (mini-games) | one task schema | what is being taught |
| Task schemas + generators | items, faces, relations | which mini-game will render them |
| Content (this package) | the curriculum | which mini-game, the story |

**Consequence for you, the producer:** you never choose a mini-game. You write exercises in terms of a
**schema** + a **generator**. The engine picks any compatible mini-game at runtime.

## A.2 Stages

| Code | Age | Can read? | Allowed prompt modality |
|---|---|---|---|
| `prek` | 3–4 | No | audio, image |
| `kg1` | 4–5 | No | audio, image |
| `kg2` | 5–6 | Beginning | audio, image, text (text only with audio too) |

## A.3 Items

An **item** is one atom of knowledge: a letter, a word, a number, a shape, a color, an object.

### Common fields (all items)

| Field | Req | Notes |
|---|---|---|
| `id` | ✓ | `<lang>.<type>.<slug>` lowercase ASCII. e.g. `ar.letter.ba`, `ar.word.batta`, `num.3`, `en.letter.a` |
| `type` | ✓ | `letter` · `word` · `number` · `shape` · `color` · `object` |
| `lang` | ✓ | `ar` · `en` · `none` (numbers, shapes, colors use `none` unless named in a language) |
| `stage_min` | ✓ | earliest stage this item may appear in |
| `audio` | ✓ | object of audio IDs (see per type). Every item MUST be speakable |
| `image` | – | image asset ID. **Required** for `word`, `object`, `shape`, `color` |
| `gender` | ✓ | `m` · `f` · `none` — Arabic grammatical gender of the spoken name |
| `tags` | – | free categories: `animal`, `food`, `home`, `nature`, `body`, `transport`… |
| `similar` | – | IDs of items easily confused with this one (drives "near" distractors) |
| `flags` | – | `ambiguous`, `tts_risky` (see A.9) |

### Per-type fields (`attrs`)

**`letter` (ar)**
```json
"attrs": {
  "glyph": "ب",
  "forms": {"isolated": "ب", "initial": "بـ", "medial": "ـبـ", "final": "ـب"},
  "connects_left": true
}
```
`connects_left: false` for ا د ذ ر ز و — these have no joined initial/medial form; use isolated/final shapes.
`audio`: `{"name": "<id of 'باء'>", "sound": "<id of short 'بَ'>"}` — `name` always required; `sound` required
whenever any exercise uses the `audio.sound` face or `$target.audio.sound` for that letter.

**Fixed Arabic letter IDs** (use exactly these, every package):

| ا | أ | ب | ت | ث | ج | ح | خ | د | ذ | ر | ز | س | ش | ص |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| alif | alif_hamza | ba | ta | tha | jim | hha | kha | dal | dhal | ra | zay | sin | shin | sad |

| ض | ط | ظ | ع | غ | ف | ق | ك | ل | م | ن | ه | و | ي | ة | ى | ء |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| dad | tta | zza | ain | ghain | fa | qaf | kaf | lam | mim | nun | ha | waw | ya | ta_marbuta | alif_maqsura | hamza |

Full ID = `ar.letter.<slug>`, e.g. `ar.letter.hha` for ح, `ar.letter.ha` for ه.

**`letter` (en)**
```json
"attrs": {"upper": "A", "lower": "a"}
```
`audio`: `{"name": "...", "sound": "..."}` (sound = phonics sound, optional until phonics stage)

**`word`**
```json
"attrs": {
  "text": "بطة",
  "letters": ["ar.letter.ba", "ar.letter.tta", "ar.letter.ta_marbuta"],
  "category": "animal"
}
```
- `text` is stored **without "ال"**. Never start an Arabic word with "ال".
- `letters` = the letter items in written order, one per letter. Must exist in `items.json`.
- `ة` is its own item `ar.letter.ta_marbuta`. `ى` is `ar.letter.alif_maqsura`. Hamza forms: `أ`=`ar.letter.alif_hamza`, `ا`=`ar.letter.alif`.
- `audio`: `{"name": "..."}`

**`number`**
```json
"attrs": {"value": 3, "numeral_ar": "٣", "numeral_latin": "3"}
```
`audio`: `{"name": "..."}`. The curriculum manifest decides which numeral system is displayed.

**`shape` / `color` / `object`**
`attrs`: `{"name_text": "مربع"}`. `audio`: `{"name": "..."}`. Image required.
For `color`, the image is a plain swatch or a single object in that color.

## A.4 Faces — how one item is shown

A **face** is one way to present an item. Mechanics render *faces*, not items.
This is what lets a single item pair with itself (e.g. `A ↔ a`).

| Face | Valid for | Shows |
|---|---|---|
| `glyph` | letter | isolated glyph |
| `glyph.initial` / `.medial` / `.final` | ar letter | positional form |
| `upper` / `lower` | en letter | case form |
| `text` | word, shape, color, object | written name (kg2 only, always with audio) |
| `image` | word, object, shape, color | picture |
| `numeral` | number | digit in the manifest's numeral system |
| `quantity` | number | N copies of one picture (any item with an `image`, chosen by the generator from its `object_pool`) |
| `audio.name` | any | plays the name, shows a speaker button |
| `audio.sound` | letter | plays the sound, shows a speaker button |

An **ItemRef** = `{"item": "<id>", "face": "<face>"}`.

## A.5 The 8 task schemas

A **resolved task** is what the engine hands a mini-game. You don't write resolved tasks — the engine
builds them from your exercise + generator + difficulty. But you must know what each schema needs so you
pick the right generator.

| Schema | The child… | Resolved task shape | Correct when |
|---|---|---|---|
| `select` | picks the right one(s) from several | `prompt`, `options[ItemRef]`, `answer[ids]` | chosen ∈ answer |
| `pair` | matches A to B | `prompt`, `pairs[{a,b}]`, `extra_b[ItemRef]` | (a,b) is a listed pair |
| `classify` | sorts items into bins | `prompt`, `bins[{id,label:ItemRef}]`, `items[{ref,bin}]` | item dropped in its bin |
| `order` | arranges in sequence | `prompt`, `items[ItemRef]`, `correct_order[ids]`, `dir` | sequence matches |
| `quantity` | produces N of something | `prompt`, `target`, `object:ItemRef`, `max` | count == target |
| `trace` | follows a path with a finger | `prompt`, `target:ItemRef`, `tolerance` | path within tolerance |
| `complete` | fills a gap | `prompt`, `sequence[ItemRef|null]`, `options[ItemRef]`, `answer` | chosen == answer |
| `create` | makes something freely | `prompt`, `canvas` | always (completion-based) |

**Well-formedness rules** (validator enforces):
- `pair`: every `a` distinct, every `b` distinct. Never a pair exercise where all `a` are the same glyph — use `select` for single-target practice.
- `select`: at least one correct and one wrong option.
- `order`: `dir` comes from the content language (`ar` → `rtl`, `en` → `ltr`, `none` → `rtl` in an Arabic manifest).
- `classify`: 2–3 bins, every bin gets ≥1 item.

## A.6 Generators (closed list — do not invent new ones)

A generator turns items into resolved tasks. You pick one per exercise and give its params.

| Generator | Schema(s) | Params | Produces |
|---|---|---|---|
| `listen_identify` | select | `items[]` (possible targets), `prompt_face`, `option_face` | play target's `prompt_face`; options show `option_face` |
| `letter_at_position` | select, pair | `letters[]`, `position` (`initial`/`medial`/`final`), `word_pool` (`all` or ids) | target letter ↔ word image whose letter at that position matches |
| `same_item_faces` | pair, select | `items[]`, `face_a`, `face_b` | each item's `face_a` ↔ its own `face_b` (e.g. upper↔lower, glyph↔audio.sound, numeral↔audio.name) |
| `numeral_quantity` | pair, select | `range[min,max]`, `object_pool[]` | numeral ↔ quantity of one object |
| `count_to` | quantity | `range[min,max]`, `object_pool[]` | "make N" with an object |
| `category_membership` | classify, select | `categories[]` (tags), `item_pool` | items sorted by tag |
| `odd_one_out` | select | `category` (tag), `item_pool` | 3 of the category + 1 not |
| `sequence` | order | `series` (`numbers`/`alphabet`/`items`), `range` or `items[]`, `face` | items in correct order |
| `pattern` | complete | `units[]` (2–3 item ids), `repeats` | AB AB _ / ABC ABC _ |
| `missing_letter` | complete | `word_pool`, `position` | word image + letters with one gap |
| `trace_glyph` | trace | `items[]`, `face` | trace the glyph face |
| `free_draw` | create | `theme` | open canvas |

**Generator semantics you must respect**
- `items[]` / `letters[]` / `word_pool` list the possible **targets** (correct answers). Distractors are never listed
  by you: the engine always draws them from the whole package (same `type`, item's `stage_min` ≤ skill stage,
  not `ambiguous`) using the level's `distractors` rule.
- `letter_at_position` with `initial` → `letters[0]`; `final` → last letter; `medial` → any index except first and last. Words flagged `ambiguous` are never used.

**What `$target` is and what the answer is, per generator** (v1.1 clarification):

| Generator | `$target` (used by prompt placeholders) | Options / B side | Answer |
|---|---|---|---|
| `listen_identify` | the target item | items of the same type, shown as `option_face` | target item ID |
| `letter_at_position` (select) | the **letter** (prompt plays its sound/name) | **word** images | ID(s) of the word(s) with that letter at that position |
| `letter_at_position` (pair) | – | a = letter (`glyph.<position>`), b = word image | the listed pairs |
| `same_item_faces` (select) | the target item (shown/played as `face_a`) | items shown as `face_b` | target item ID |
| `same_item_faces` (pair) | – | a = item `face_a`, b = same item `face_b` | the listed pairs |
| `numeral_quantity` | the number (select) | `numeral` ↔ `quantity` | number item ID / listed pairs |
| `count_to` | `$count` = the number to make | – | count == number value |
| `missing_letter` | the **word** (prompt plays its name; image goes in `prompt.show`) | **letters** | the missing letter's ID |
| `odd_one_out` | – | 4 items | the one outside the category |
| `category_membership` | – | items + 2–3 bins | each item's own bin |
| `sequence` | – | shuffled items | the correct order |
| `pattern` | – | sequence with a gap + options | the unit item that continues the pattern |
| `trace_glyph` | the item being traced | – | trace score ≥ threshold |

**When the distractor pool is too small** (v1.1 clarification):
1. Fill from the requested similarity first, then widen one step at a time: `near` → `mid` → `far`.
2. **Never relax** the safety rules to fill a task: "never satisfies the relation", ambiguous exclusion, stage filter, and the
   "no target letter anywhere before kg2 level 3" rule always hold.
3. Still not enough → the generator returns a typed error for that level (the planner picks another exercise or level).
   The validator reports any exercise level that can't be filled with the package's own items, so this is caught at upload time.
- A distractor must never satisfy the correctness relation (e.g. a "starts with ب" distractor must not start with ب).
- For `prek` and `kg1`, distractor words must not contain the target letter **anywhere**. From `kg2` level 3, they may contain it elsewhere.

## A.7 Exercises

An **exercise** = schema + generator + prompt + difficulty ladder, attached to one skill.

```json
{
  "id": "ex.ar.ba.initial.select.01",
  "skill": "AR.LETTER.BA.INITIAL",
  "schema": "select",
  "generator": {
    "name": "letter_at_position",
    "params": {"letters": ["ar.letter.ba"], "position": "initial", "word_pool": "all"}
  },
  "prompt": {"sequence": ["aud.prompt.ar.find_starts_with_sound", "$target.audio.sound"]},
  "levels": [
    {"level": 1, "options": 2, "distractors": "far",  "hint": "after_1_error"},
    {"level": 2, "options": 3, "distractors": "mid",  "hint": "after_1_error"},
    {"level": 3, "options": 4, "distractors": "near", "hint": "after_2_errors"}
  ]
}
```

**Prompt sequences** are lists of audio IDs played in order. Placeholders the engine resolves:
`$target.audio.name`, `$target.audio.sound`, `$target.<face>` (shown, not played), `$count.audio.name` (for `quantity`).
Write prompts so they work for **any** target — no gendered words that depend on the target. If unavoidable,
write two prompt lines (`…_m`, `…_f`) and use `"prompt": {"by_gender": {"m": [...], "f": [...]}}`.

Every skill needs **≥2 exercises using different schemas** (variety + real mastery).

## A.8 Difficulty limits (validator enforces)

| Param | prek | kg1 | kg2 |
|---|---|---|---|
| `options` (select/complete) | 2–3 | 2–4 | 2–6 |
| pairs per `pair` task | 2–3 | 2–4 | 2–6 |
| items on screen max | 4 | 6 | 8 |
| `distractors` | far, mid | far, mid, near | far, mid, near |
| `timer_s` | never | never | optional, ≥15 |
| `hint` | `after_1_error` | `after_1_error` / `after_2_errors` | any of: `after_1_error`, `after_2_errors`, `on_request` |
| `quantity` max target | 5 | 10 | 20 |

Distractor similarity: `near` = from the target's `similar` list; `mid` = same `type` + same `category`/tag; `far` = same `type`, any other.
In `letter_at_position` / `missing_letter`, a `near` word distractor is a word whose letter **at that position** is in the target letter's `similar` list (e.g. تفاحة is a near distractor for "starts with ب").
Items on screen = `options`, or `2 × pairs + extra_b`, or `count` — must not exceed the stage max.
`object_pool` (in `count_to`, `numeral_quantity`) = IDs of any items that have an `image`.

**Allowed fields in a `levels[]` entry** (only those that apply to the schema):

| Field | Schemas | Values |
|---|---|---|
| `level` | all | 1, 2, 3 … (ascending) |
| `options` | select, complete | count of choices (A.8 limits) |
| `pairs` | pair | pairs per round (A.8 limits) |
| `count` | order, classify | items per round (≤ items-on-screen max) |
| `distractors` | select, pair (`extra_b`), complete | `far` · `mid` · `near` |
| `extra_b` | pair | 0–2 unmatched decoys on the B side |
| `hint` | all | `after_1_error` · `after_2_errors` · `on_request` |
| `timer_s` | select, pair, complete (kg2 only) | ≥15 or omitted |
| `tolerance` | trace | `wide` · `medium` · `tight` |
| `guides` | trace | `dotted` · `start_dot` · `none` |
| `target_max` | quantity | max N (A.8 limits) |

## A.9 Content rules (the ones AIs usually break)

1. **No "ال"** at the start of stored Arabic words.
2. **Egyptian-known, single-name words.** If an Egyptian child might call the picture something else
   (`عربية/سيارة`, `بسة/قطة`, `كورة/كرة`, `كوباية/كوب`), set `"flags": ["ambiguous"]`. Ambiguous words are never used in letter exercises.
3. **One clear picture.** Image must show one thing, centered, no text or letters, plain background.
4. **Avoid** in prek: scary animals, injury, weapons, fire, knives, medicine, darkness. Everywhere: religious,
   political, brand or celebrity content; food a culture forbids as a positive example.
5. **Letter sounds** (`audio.sound`) are short phonemes that TTS often gets wrong → always flag the item `tts_risky`.
6. **Never confuse look-alikes in one task** unless `distractors: near` is intended (ب ت ث ن ي — ح خ ج — د ذ — ر ز — س ش — ص ض — ط ظ — ع غ — ف ق).
7. **ة is not ت.** A word ending in ة does not end with ت for `final` exercises.
8. **Avoid words where the target letter is silent or merged** (shadda, sun-letter assimilation) in letter exercises.
9. **Spoken Najm lines are Egyptian Arabic.** Letter names and words shown to the child follow school (فصحى) spelling.
10. **No text-only prompts before kg2.** Every prompt must be playable as audio.

## A.10 Skills, planets and light

**Skill**
```json
{
  "code": "AR.LETTER.BA.INITIAL",
  "title_ar": "حرف الباء في أول الكلمة",
  "domain": "arabic",
  "stage": "kg2",
  "prereqs": ["AR.LETTER.BA.SOUND"],
  "mastery": {"accuracy": 0.8, "distinct_days": 3},
  "light": 10
}
```
Code format: `<DOMAIN>.<AREA>.<TARGET>.<FACET>` uppercase. Code prefix ↔ `domain` field:
`AR`↔`arabic`, `EN`↔`english`, `MATH`↔`math`, `COG`↔`cognitive` (memory, patterns), `SEL`↔`sel` (feelings, behaviour), `WORLD`↔`world`.

**Planet map** — the game defines planets; you assign skills to them.
```json
{"planets": [{"id": "planet_01", "skills": ["AR.LETTER.BA.SOUND", "AR.LETTER.BA.INITIAL"]}]}
```
Each planet needs **total light ≥ 100**. Prereqs must be on the same or an earlier planet.
If no planet IDs are given, use `planet_01` … `planet_06`.

## A.11 Game mix per planet (v1.2)

Every planet must feel like a **mix of mini-games from its very first level**, never one game repeated.

**Playable schemas** = schemas the current game build has a mechanic for. The server keeps the mechanic list in config
(`validator.reference_mechanics`). Today the playable schemas are: `select`, `pair`, `quantity`.
Other schemas (`trace`, `complete`, `order`, `classify`, `create`) are still welcome — they become playable when the game
adds their mechanics — but they don't count toward the mix.

Rules (validator):
1. A planet's **entry skills** (no prereqs, or prereqs only on earlier planets) must together use **≥2 playable schemas**.
   Error `E_PLANET_ENTRY_VARIETY` if not.
2. With the reference mechanics, a planet as a whole should reach **≥3 distinct mechanics**. Warning `W_PLANET_MIX` if not.
3. Every skill should have ≥1 exercise in a playable schema other than `select` when its subject allows.
   Warning `W_SKILL_ONE_PLAYABLE_SCHEMA` if not.

How to meet them:
- A single-target skill (one letter) can't use `pair` (A.5). Make the **entry skill a small group** (2–4 items), e.g.
  `AR.LETTER.GROUP1.SOUND` for ب ت ن with `listen_identify` (select) + `same_item_faces` glyph↔audio.sound (pair),
  and put per-letter skills (position, tracing) after it.
- Multi-item skills (numbers 1–5, case A–F) get a `same_item_faces` pair exercise (e.g. numeral↔audio.name).
- A planet may mix domains (e.g. a letter group + a small counting skill) to bring `quantity` in early.
  Prereqs still sit on the same or an earlier planet.
- You still never choose a mini-game (A.1): you write schemas; the engine picks and rotates the mechanics.

---

# PART B — REVIEW (Reviewer AI)

## B.1 Two layers before you

1. **Validator script** (code) already checked structure: IDs, references, required fields, limits in A.8, well-formedness in A.5. You don't re-check those.
2. **You** check meaning — things code can't see.

## B.2 Reviewer checklist

For every item and exercise:
- [ ] Arabic/English spelling is correct; `letters[]` truly spells `text`
- [ ] The word really has the target letter at the claimed position, and the letter is clearly pronounced there
- [ ] An Egyptian 3–6-year-old knows this word and would say it by this name (else should be `ambiguous`)
- [ ] The image prompt describes one unambiguous thing a child would name correctly
- [ ] No distractor can be argued to be correct
- [ ] Content is safe and age-appropriate per A.9 rule 4
- [ ] Prompts make sense for every possible target (gender, number)
- [ ] Skill order and prereqs follow the curriculum's sequence
- [ ] Every curriculum objective for the stage is covered by at least one skill (list any missing)

## B.3 Output: `review.md`

```markdown
# Review — <curriculum_id> v<version>
Verdict: PASS | PASS_WITH_FIXES | FAIL

## Blocking (must fix before release)
- [ID] problem → proposed fix

## Non-blocking
- [ID] problem → proposed fix

## Curriculum coverage gaps
- objective → missing skill
```
FAIL if any blocking issue concerns child safety or a factually wrong answer.

## B.4 Live review (engine, automatic)

After release, the engine flags an exercise for re-review when, over ≥30 attempts:
error rate > 60% at level 1, or median response time > 3× the skill median, or one specific distractor is chosen > 50% of the time.

---

# PART C — OUTPUT FORMAT (Producer)

## C.1 Files

All files go in `content/<curriculum_id>/`.

| File | Content |
|---|---|
| `manifest.json` | `curriculum_id`, `version`, `spec_version: "1.0"`, `lang`, `stages[]`, `numeral_system` (`ar`/`latin`), `source` (curriculum name), `produced_by` (model name) |
| `skills.json` | `{"skills": [ … ]}` |
| `planet_map.json` | `{"planets": [ … ]}` |
| `items.json` | `{"items": [ … ]}` |
| `exercises.json` | `{"exercises": [ … ]}` |
| `audio_manifest.csv` | every audio ID used anywhere |
| `image_manifest.csv` | every image ID used anywhere |
| `report.md` | what was built + uncertainties |

## C.2 `audio_manifest.csv`

Columns: `id,text,lang,voice,style,purpose,flags`

- `id`: `aud.<...>` — file will be `<id>.wav`
- `text`: exactly what is spoken. Egyptian Arabic for Najm lines; add tashkeel where pronunciation is ambiguous
- `voice`: `najm` (companion, Egyptian) · `narrator` (story) · `teacher_ar` (letter names/sounds, clear فصحى) · `teacher_en`
- `style`: `cheerful` · `calm` · `excited` · `gentle`
- `purpose`: `prompt` · `item_name` · `item_sound` · `feedback` · `story`
- `flags`: `tts_risky` or empty

Always include these shared lines (once per package, reuse everywhere):
`aud.fb.correct_1..3` (praise), `aud.fb.try_again_1..2` (gentle retry — never "wrong"/"غلط"), `aud.fb.hint` ("خليني أساعدك").

## C.3 `image_manifest.csv`

Columns: `id,prompt,item`

- `id`: `img.<item id without lang prefix…>` e.g. `img.ar.word.batta`
- `prompt`: describe only the subject. The global style is appended by the pipeline — don't repeat it.

**Global style (pipeline appends):** *"cute flat 2D children's illustration, soft rounded shapes, bright friendly
colors, single subject centered, plain white background, no text, no letters, no numbers, no watermark."*

## C.4 `report.md`

```markdown
# Report — <curriculum_id>
- Skills: N  | Items: N | Exercises: N | Audio lines: N | Images: N
- Planets: id → total light
## Assumptions
## Uncertain (needs reviewer attention)
- [ID] why
## Curriculum objectives not covered and why
```

## C.5 Producer self-check (do this before output)

- [ ] Every ID referenced anywhere exists
- [ ] Every audio/image ID appears in its manifest exactly once
- [ ] No Arabic word starts with "ال"; `letters[]` spells `text`
- [ ] Every skill has ≥2 exercises with different schemas
- [ ] Every exercise's generator supports its schema (A.6)
- [ ] Levels respect A.8 for the skill's stage
- [ ] Pair exercises have distinct a's (A.5)
- [ ] Each planet totals ≥100 light; prereqs never on a later planet
- [ ] Letter sound items flagged `tts_risky`
- [ ] Prompts contain no target-dependent gender
- [ ] Each planet's entry skills use ≥2 playable schemas (A.11)

---

## Appendix — full worked example

See the package `content/ar_kg_demo/` shipped with this file: group entry skill for ب ت ن sounds,
per-letter initial skills, a review skill pairing the three, and counting 1–5. And `content/en_case_demo/`
(English upper/lower case A–F), which proves the same engine runs a different curriculum with zero code changes.
