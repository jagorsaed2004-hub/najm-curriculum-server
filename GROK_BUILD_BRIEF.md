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
`planLevel(child, progress, curriculum, capabilities, config, seed) → LevelPack` (Contract §6).

1. **Current planet** = first planet (in `planet_map` order) not yet lit (light < 100) whose skills are available.
2. **Candidate skills** on that planet whose prereqs are mastered, ordered: in-progress first, then new.
3. Fill `level_length` slots (config, default 24, range 20–30):
   - slot 1–2 `warmup`: mastered/in-progress skills at their level − 1
   - ~60% `core`: current skills
   - ~20% `practice`: same skills, different exercises/schemas
   - ~15% `review`: previously mastered skills (spaced repetition: least recently practised first)
   - last slot `boss`: hardest current exercise at the child's level
   - at most 1 brand-new skill introduced per level
4. For each slot: pick exercise (rotate schemas), pick mechanic via **capabilities** (Contract §9), build 3 variants:
   `easier` = level − 1 (min 1), `normal` = child's level for that skill, `harder` = level + 1 (max) — different seeds,
   and **different target items across slots where possible** (don't ask "starts with ب" with بطة five times).
5. `items` = only referenced items; `assets` = Contract §6 rule (prompt audio + all item audio/images + `aud.fb.*`), with URLs + sha256 + bytes + `text`.
6. `rewards`: a `surprise_box` roughly every 8 slots; `story_beats`: when the projected light crosses 25/50/75/100 (`planet_XX.light_25` …).
7. `light.planet_before` = current light; `max_gain` = sum of light this level could award.

Idempotency: `POST /children/{id}/level-packs/next` with the same `after_pack_id` returns the same stored pack.
Prefetch: when `after_pack_id` is given, plan as if that pack's skills progressed as expected (simple: treat its slots as completed at normal).

### 4.4 Events → progress (domain + api)
- `POST /v1/events`: validate each, de-duplicate by `event_id`, store, return accepted/rejected (Contract §8).
- **Re-judge** every `attempt` against the stored task (pure judge per schema; `trace` trusts the client score ≥ 0.6) → mismatch → `qa_flags`.
- Update `skill_progress` from `slot_completed`:
  - attempts window = last 10 slot results (first_try = success);
  - practice day = calendar day (Africa/Cairo for now; make it a config value) of the event;
  - mastered when window accuracy ≥ skill `mastery.accuracy` **and** distinct days ≥ `mastery.distinct_days`;
  - base level: up one when the last 3 slots of that skill were first-try; down one when the last slot had ≥ 2 errors.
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
- `pnpm seed` uploads no media; the demos must still produce valid packs.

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
7. Simulated child (script): plays packs with 90% first-try success over 3 simulated days → all 7 Arabic skills mastered,
   `planet_01` light = 100, next pack moves to `planet_02`.
8. A tampered `attempt` (`correct: true` with a wrong interaction) creates a `rejudge_mismatch` flag and does not count as first-try.
9. Publish v0.2 of a curriculum → new packs use it; an already-issued pack is unchanged; rollback restores v0.1.
10. Lint/test: nothing in `src/domain/` imports from `src/infra/` or `src/api/`.
11. `openapi.yaml` is generated, committed, and matches Contract §10 paths and bodies.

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
