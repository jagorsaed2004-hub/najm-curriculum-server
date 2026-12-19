# Grok Build — Najm Curriculum Server, Phase 1 (v2)

> **This replaces the previous brief.** The game itself is a **Unity** project built by another agent (Cursor).
> You build the **server**: the brain that holds curricula, builds what each child plays, and tracks progress.
> Unity only renders tasks and reports what the child did. Change content on your side → no app update.

Read in this order:
1. `GROK_BUILD_BRIEF.md` (this file)
2. `NAJM_CONTRACT.md` — the wire contract with Unity. **Implement it exactly. Do not change it.**
3. `NAJM_CONTENT_CONSTITUTION.md` — the content data model your loader, validator and generators implement
4. `content/ar_kg_demo/`, `content/en_case_demo/` — demo curricula (seed data + tests)
5. `examples/level_packs/*.json` — the shape your pack builder must output
6. `tools/validate_reference.py` — reference validation rules (port them; keep the messages)

Your answers to the Step-0 questions: there is no existing server; build from scratch in this repo.
The Unity game exists elsewhere — you don't touch it. Placeholders: yes (see §6).

---

## 1. Stack (decided)

- **Node 22 LTS + TypeScript (strict)**, **Fastify**
- **PostgreSQL 16** with **Drizzle ORM** + migrations
- **S3-compatible object storage** for audio/images (MinIO locally; Cloudflare R2 or AWS S3 in production)
- **zod** for every request/response/content schema → generate **`openapi.yaml`** from it (Unity's agent builds its client from this file)
- **Vitest** for tests
- **Docker Compose** for local: api + postgres + minio
- Package manager: pnpm

No other frameworks without listing them in your report.

---

## 2. Repository layout

```
src/
  domain/            ← PURE TypeScript. No Fastify, no DB, no I/O imports.
    contracts/       ← zod schemas: content (Constitution) + wire (Contract)
    content/         ← loader (from parsed JSON/CSV), validator
    generators/      ← 12 generators (Constitution A.6)
    tasks/           ← task builder (exercise + level + seed → ResolvedTask), judge (re-judge per schema)
    planning/        ← level planner (which skills/exercises/variants fill 20–30 slots), mechanic selector
    progress/        ← mastery, adaptive base level, light
  infra/
    db/              ← drizzle schema, migrations, repositories
    storage/         ← S3 client, asset upload, content-addressed keys
  api/
    routes/          ← device, children, play, parent, admin
    auth/            ← device tokens, admin token
  cli/
    validate.ts      ← `pnpm validate content/<id>`
    seed.ts          ← load + publish demo curricula
content/  examples/  tools/   ← from the kit, unchanged
openapi.yaml                  ← generated, committed
```

**Dependency law:** `domain/` imports nothing from `infra/` or `api/`. Everything in `domain/` is unit-testable with plain objects.

---

## 3. Database (minimum)

| Table | Key columns |
|---|---|
| `devices` | id, install_id (unique), platform, app_version, token_hash, created_at |
| `children` | id, device_id, nickname, stage, avatar_id, created_at |
| `parent_settings` | device_id (pk), json |
| `content_packages` | id, curriculum_id, version, status (`invalid`/`valid`/`published`/`archived`), report_json, files_json, uploaded_at |
| `curriculum_live` | curriculum_id (pk), package_id |
| `assets` | asset_id + package_id (pk), kind, storage_key, sha256, bytes, text |
| `tracks` | stage (pk), curriculum_ids[] |
| `level_packs` | id, child_id, planet_id, level_index, after_pack_id, json, created_at, status (`issued`/`completed`) |
| `events` | event_id (pk, idempotency), child_id, pack_id, type, ts, received_at, payload_json |
| `skill_progress` | child_id + skill (pk), level, attempts_window_json, practice_days[], mastered_at, first_practised_at |
| `planet_light` | child_id + planet_id (pk), light |
| `rewards_owned` | child_id + reward_id (pk), at |
| `remote_config` | id=1, json |
| `qa_flags` | id, kind (`live_review`/`rejudge_mismatch`), ref, detail_json, created_at, resolved |

Content packages are stored as parsed JSON in `files_json` (they're small). Assets go to object storage.

---

## 4. What to build

### 4.1 Content pipeline (admin API, no UI yet)
- `POST /v1/admin/packages` (zip of `content/<id>/`) → parse → **validate** (port every rule of `validate_reference.py`) → store with status `valid`/`invalid` + report.
- `POST /v1/admin/packages/{id}/assets` (multipart, filename = asset ID + ext) → store in S3 under `a/<sha256>.<ext>` / `i/<sha256>.png`. Accept `.wav`, `.ogg`, `.mp3`, `.png`.
  Phase 1: store as uploaded. (Phase 2: transcode wav → ogg mono.)
- `GET /v1/admin/packages/{id}/assets/missing` → manifest IDs without a file.
- `POST /v1/admin/packages/{id}/publish` → only if `valid`; becomes live for **new** packs; packs already issued stay as they are.
- `POST /v1/admin/curricula/{curriculum_id}/rollback`, `PUT /v1/admin/tracks`, `PATCH /v1/admin/config`, `GET /v1/admin/flags`.
- CLI `pnpm validate content/<id>` (same validator) and `pnpm seed` (uploads + publishes both demos, sets tracks: `kg1 → [ar_kg_demo]`, `kg2 → [ar_kg_demo]`).

### 4.2 Generators + task builder (domain)
Exactly Constitution A.6/A.8: distractor pools (`near`/`mid`/`far`), ambiguous exclusion, stage filtering,
"never satisfies the relation", "no target letter anywhere before kg2 level 3", pair well-formedness, items-on-screen limits.
Deterministic: same `(exercise, level, seed)` → identical task. Output = Contract §5 ResolvedTask with prompt placeholders resolved and options shuffled.
A generator that can't fill a task returns a typed error; the planner then picks another exercise.

### 4.3 Level planner (domain)
`planLevel(child, progress, curriculum, capabilities, config, seed) → { pack: LevelPack, trace }` (Contract §6).
Server config keys under `planner.*` (defaults below). These rules win on conflict with older bullet points.

1. **Current planet** = first planet (in `planet_map` order) not yet lit (light < 100) whose skills are available. **Never** pull skills from another planet for variety (R4).
2. **Candidate skills** on that planet whose prereqs are mastered, in **planet_map order**. New skills are introduced in that order (B3).
3. Fill `level_length` slots (config, default 24, range 20–30):
   - slot 1–2 `warmup`: mastered/in-progress skills at level − 1. A child with **no history** does **not** warm up from fresh skills; slots 1–2 are the first new skill (phase still `warmup`) (B2).
   - ~60% `core`: current skills
   - ~20% `practice`: same skills, **different exercise** than the last core slot of that skill when one exists (B1)
   - ~15% `review`: previously mastered skills (least recently practised first)
   - last slot `boss`: hardest playable exercise of a skill practised in **this level's core**; `harder` = normal + 1 (not max level) (B4)
   - `planner.max_new_skills_per_level` = 1 (default). Every phase counts toward the cap. Introduce sequentially in blocks of ≥ `planner.min_new_skill_block` (4) slots before the next new skill; after that, mix. Only when repetition rules cannot be met with allowed skills may the planner introduce the next entry skill — log `new_skill_cap_overridden` (R2). Hard ceiling: `planner.max_new_skills_hard` = 2 — never a 3rd new skill; if R1 still fails, relax repetition instead (N1).
4. Rotate across **all** playable exercises of the skill (weighted least-used this level) in core, practice, and boss (B1). Pick mechanic via **capabilities** (Contract §9). Build 3 variants: `easier` = level − 1, `normal` = child level, `harder` = level + 1 — different seeds; different targets where possible.
5. **Repetition (R1):** `planner.max_slots_same_target` = 8 — no `(exercise_id, target)` in more than 8 slots of one level, and never in more than 3 consecutive slots when any alternative exists.
   **Answer rotation (N2):** per exercise, pick the least-used possible answer in this level (ties by seed); never the same answer item in two consecutive slots of the same exercise when the pool has ≥2; per level, uses of one answer ≤ ⌈slots of that exercise / pool size⌉ + 1.
6. **Variety (R3):** `planner.max_same_mechanic_run` = 3, `planner.max_mechanic_share` = 0.5, `planner.min_schemas` = 2, `planner.min_mechanics` = 3. Hard when the candidate pool allows; otherwise build the pack anyway and log `variety_unreachable` + reason (`no_installed_mechanic`, …). Never block a child. Reference mechanics (validator + default caps): `listen_pick`, `basket_drop`, `memory_cards`, `drag_match`, `feed_creature`.
7. `items` / `assets` / `rewards` as before. **`max_gain`** stays the Contract potential sum. **`story_beats`** use **expected** light: first-practice awards always; a mastery award only if mastery would be reached assuming this level is completed first-try at normal on a new calendar day. No beat unless `planet_before + expected` crosses the threshold (B5).
8. **`plan_trace`** (server-only, `level_packs.plan_trace_json`, never in pack JSON): per-slot phase/skill/exercise/schema/mechanic/target + rejected candidates with reasons; level summary with histograms, new skills, beats + expected light, and planner logs.

Idempotency: `POST /children/{id}/level-packs/next` with the same `after_pack_id` returns the same stored pack.
Prefetch: when `after_pack_id` is given, plan as if that pack's skills progressed as expected (simple: treat its slots as completed at normal).

### 4.4 Events → progress (domain + api)
- `POST /v1/events`: validate each, de-duplicate by `event_id`, store, return accepted/rejected (Contract §8).
- **Re-judge** every `attempt` against the stored task (pure judge per schema; `trace` trusts the client score ≥ 0.6) → mismatch → `qa_flags`.
- Update `skill_progress` from `slot_completed`:
  - attempts window = last 10 slot results (first_try = success);
  - practice day = calendar day (Africa/Cairo for now; make it a config value) of the event;
  - mastered when window accuracy ≥ skill `mastery.accuracy` **and** distinct days ≥ `mastery.distinct_days`;
  - base level (F1): persistent `first_try_streak` — +1 level after 3 consecutive first-try slots (streak resets on every level change); ≥2 errors → −1 level and streak reset; clamp stored level to `[1, skill max exercise level]`. Prefetch uses the same `applySlotCompleted` path.
- Light: on first practice of a skill +20% of `skill.light`; on mastery the remaining 80%. Cap a planet at its total.
- `level_completed` → pack status `completed`.
- Live review (Constitution B.4) as a nightly job or on-demand endpoint → `qa_flags`.
- Respect `parent_settings.consents.detailed_progress = false`: after updating progress, drop `interaction` from stored attempts.

### 4.5 Device, children, parent, config
- `POST /v1/devices` → random 32-byte token, store hash only. All other endpoints require it.
- Children CRUD (Contract §10). A device sees only its own children.
- `GET /v1/children/{id}/progress`, `GET /v1/config`, parent report + settings (Contract §10).
- `X-Najm-Contract` header on every response; `426 app_too_old` below `min_app_version`.
- Admin endpoints: `Authorization: Bearer <ADMIN_TOKEN>` from env.

---

## 5. Privacy (kids' product — non-negotiable)

- Store only: nickname, stage, avatar ID, device info, events. No real names, birth dates, photos, location, contacts, ad IDs.
- No third-party analytics/ads SDKs. Logs must not contain tokens or raw request bodies of `/events`.
- `DELETE /v1/children/{id}` deletes the child and all their events/progress (Contract §10).

---

## 6. Placeholders until real assets exist

- A manifest ID without an uploaded file still goes into the pack's `assets` with `"url": null, "sha256": null, "bytes": 0` and its `text`
  (Contract §6). Unity treats it as missing (dev subtitle / placeholder card).
- `pnpm seed` uploads no media; the demos must still produce valid packs. `pnpm seed --dev-media` adds deterministic placeholder files (test 26).

---

## 7. Acceptance tests (Phase 1 done when all pass)

1. `pnpm validate content/ar_kg_demo` and `content/en_case_demo` → PASS. Seeded errors (word with "ال", missing audio ID,
   `pairs` > distinct letters, planet light < 100) are each reported. Upload of an invalid zip → status `invalid` + report.
2. Generators, 200 seeds each: `letter_at_position(ba, initial)` never returns `ar.word.qetta`, never a distractor starting with ب,
   never one containing ب below kg2 level 3; `near` distractors for ب start only with ت ث ن ي; `same_item_faces(upper,lower)` pairs
   each item with itself; determinism holds.
3. Every pack the planner produces for both demo tracks passes a **pack validator** you write from Contract §5–§6 (schema
   bodies, answer ∈ options, distinct pairs, items/assets completeness, items-on-screen ≤ stage and mechanic limits,
   mechanic ∈ capabilities). The three files in `examples/level_packs/` also pass it.
4. With capabilities lacking `memory_cards` and `drag_match`, no pack contains a `pair` task.
5. `next` is idempotent for the same `after_pack_id`; prefetch returns a different, valid pack.
6. Posting the same events twice changes nothing the second time.
7. Simulated child (script): plays packs with 90% first-try success over 3 simulated days → all 5 Arabic skills (ar_kg_demo v0.2.0) mastered,
   `planet_01` light = 100, next pack moves to `planet_02`.
8. A tampered `attempt` (`correct: true` with a wrong interaction) creates a `rejudge_mismatch` flag and does not count as first-try.
9. Publish v0.2 of a curriculum → new packs use it; an already-issued pack is unchanged; rollback restores v0.1.
10. Lint/test: nothing in `src/domain/` imports from `src/infra/` or `src/api/`.
11. `openapi.yaml` is generated, committed, and matches Contract §10 paths and bodies.
12. Cold start — new child, `ar_kg_demo`, kg1 and kg2, Phase-1 caps, 50 seeds: first new skill = first entry skill in planet_map order; new skills in R2 blocks; R1 holds; boss skill appears in this level's core; boss harder = normal+1; `plan_trace` has `variety_unreachable` with `no_installed_mechanic` for trace/complete.
13. Rotation — Phase-1 caps plus `catch_stars` (select) and `trace_path` (trace): every level has ≥2 mechanics, no run > 3, no mechanic > 50%.
14. `en_case_demo`, kg1 and kg2, Phase-1 caps: every level contains both select and pair tasks.
15. Story beats: no beat at threshold T unless `planet_before + expected light ≥ T`. New-child `ar_kg_demo` pack has no `light_25` beat.
16. Caps = `listen_pick` only → valid pack, `variety_unreachable` logged, no crash, no 204.
17. All planner output + the 3 example packs still pass the pack validator.
18. Progress (F1): 8 first-try slots → level 1,1,2,2,2,3,3,3 (one step per 3-streak), never above the skill's max level; after max, two slots with ≥2 errors bring it 2 below max.
19. R1 consecutive rule on new-child packs (kg1, kg2), the prefetch pack, and every pack generated in test 7: a run of the same `(exercise_id, target)` > 3 outside an intro block fails; an intro block > 4 fails.
20. `ar_kg_demo` v0.2.0 and `en_case_demo` validate with no `E_*`; a copy with three single-letter SOUND entry skills (select+trace) is invalid with `E_PLANET_ENTRY_VARIETY`.
21. New child kg1 and kg2, reference capabilities, 50 seeds: level 1 has ≥3 mechanics including both select and pair; R1 and R3 hold.
22. The test-7 child's first `planet_02` level: ≥3 mechanics including `feed_creature`.
23. GROUP1.SOUND mastered (and also with BA.INITIAL in progress), kg2, reference caps: ≤2 new skills in every level (N1).
24. Same scenarios, 50 seeds: no consecutive repeat of an answer item within the same exercise; per-answer usage within the N2 bound.

Integration block (local development):

25. `pnpm dev` starts the API on `HOST`/`PORT` (defaults `0.0.0.0` / `8787`) with PGlite data under `.data/`, serves stored objects at
    `/files/*` and puts real URLs in pack `assets` (`PUBLIC_BASE_URL`). `pnpm seed` uses the same data dir and fails with a clear message
    while the server holds it.
26. `pnpm seed --dev-media` uploads placeholder media for every manifest ID (short `.wav` tone, small solid-color `.png`), so packs
    carry real URL + sha256 + bytes.
27. `pnpm smoke` runs the full loop over real HTTP against `pnpm dev`: device → child → `next` → download + sha256-verify every
    asset → post slot events for the whole pack → `progress` → prefetch `next` → 426 check → delete child. Exit 0 only if every step matches the Contract.
28. Contract 1.1: pack `light.expected_gain` (integer, ≤ `max_gain`, the number story beats use); response header `X-Najm-Contract: 1.1`;
    1.0 clients keep working.
29. *(Deferred to before the first deploy)* Docker Compose (api + postgres + minio) with Postgres + S3 adapters behind the same
    interfaces; `DB_DRIVER=pglite|postgres`, `STORAGE_DRIVER=local|s3`. The test suite passes on both.

**Status (2026-12-19):** Phase 1 complete for local development — tests 1–28 pass (49/49 vitest) and `pnpm smoke` passes against
`pnpm dev` (see `verify/phase1/smoke.txt`). Test 29 is deferred; until then the dev stack is PGlite + local files.

---

## 8. Do NOT

- Change `NAJM_CONTRACT.md` or the content format. If something is unclear or blocks you, write it under CONTRACT ISSUES,
  pick the smallest interpretation that keeps every existing field meaning the same, and continue.
- Put any curriculum-specific logic (a letter, a skill code, Arabic text) in code. Tests may reference demo IDs; source code may not.
- Build UI (admin dashboard and parent web are Phase 2).
- Deploy anywhere public. Local Docker only in Phase 1.

---

## 9. Report format (end of every work block)

```
DONE: modules/tests completed (paths)
TESTS: passing / failing (by number in §7)
DECISIONS: interpretations made
CONTRACT ISSUES: anything in NAJM_CONTRACT.md that is unclear, missing, or seems wrong
CONSTITUTION ISSUES: same for the content rules
NEXT / BLOCKERS
```

Suggested order: docker + db skeleton → domain/contracts (zod) → loader + validator + CLI (test 1) → generators (test 2)
→ task builder + judge → planner + pack validator (tests 3–5) → api routes + openapi (test 11) → events/progress/light
(tests 6–8) → publish/rollback (test 9) → test 10. **Send a report after tests 1–3 pass**, before building the API.
