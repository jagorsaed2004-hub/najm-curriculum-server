# Najm Contract — v1.1

> The single source of truth between the **server** (Grok Build) and the **Unity game** (Cursor).
> Both sides build against this file at the same time. Neither side changes it alone.
> Content format lives in `NAJM_CONTENT_CONSTITUTION.md`; this file defines what travels over the wire.

---

## 1. Who owns what

| Concern | Server | Unity |
|---|---|---|
| Curricula, versions, publish/rollback | ✓ | – |
| Validator, generators, building tasks | ✓ | – |
| Choosing skills, levels, mechanics for a child | ✓ | – |
| Official progress, mastery, planet light | ✓ (authoritative) | shows a provisional preview |
| Remote config (session length, rewards, seasons) | ✓ | reads |
| Audio / images | stores + CDN | downloads, caches, plays |
| Mini-game code, rendering, animation | – | ✓ |
| Judging a child's answer (instant feedback) | re-judges later for QA | ✓ |
| In-level adaptivity (easier/harder variant) | prepares variants | ✓ picks |
| Story, room, pet, cutscenes | – | ✓ |
| Parent area UI (behind parental gate) | data + settings API | ✓ |

**The rule:** Unity never knows what is being taught. It renders resolved tasks and reports what the child did.
Anything that should change without an app update lives on the server.
The only thing that needs an app update is a **new mechanic** (new C# code).

---

## 2. Core ideas

- **Level** = 20–30 task slots for one child on one planet, built by the server.
- **Level pack** = one level + everything needed to play it offline (render-ready items, asset list, rewards, story beats).
- Unity always holds **the current pack + the next pack** (prefetched). The child can finish a whole level offline, across as many sessions as needed.
- A **session** is a time box (default 10 min soft / 15 min hard). When time is up, Unity ends at the next slot boundary ("Najm is sleepy"). The level resumes next session at the next slot.
- Each slot carries **3 variants** — `easier`, `normal`, `harder` — so Unity can adapt within the level without the server.
- Events queue locally and sync when online. The server is authoritative; Unity's numbers are previews.

---

## 3. JSON conventions

- `snake_case` keys. UTF-8. Timestamps ISO-8601 UTC (`2026-12-19T10:00:00Z`).
- IDs: server-generated = UUID v4 strings; content IDs follow the Constitution (`ar.word.batta`, `AR.LETTER.BA.INITIAL`).
- Every response carries header `X-Najm-Contract: 1.1`. Every request carries `X-Najm-Contract`, `X-App-Version`, `Authorization: Bearer <device_token>`.
  A 1.0 client and a 1.1 server work together (minor versions are additive, §12).
- Errors: HTTP status + body `{"error": {"code": "string", "message": "string"}}`.
- Unknown fields must be **ignored** by both sides (forward compatibility). Missing required fields = reject.

---

## 4. Faces and ItemRefs

As in Constitution A.4. On the wire:

```json
{"item": "ar.word.batta", "face": "image"}
{"item": "num.3", "face": "quantity", "object": "ar.word.tuffaha"}
```

Faces: `glyph` · `glyph.initial` · `glyph.medial` · `glyph.final` · `upper` · `lower` · `text` · `image` · `numeral` · `quantity` · `audio.name` · `audio.sound`.

---

## 5. Resolved task (one per variant)

```json
{
  "task_id": "uuid",
  "exercise_id": "ex.ar.ba.initial.select.01",
  "skill": "AR.LETTER.BA.INITIAL",
  "level": 2,
  "schema": "select",
  "mechanic": "listen_pick",
  "alt_mechanics": ["catch_stars"],
  "hint": "after_1_error",
  "timer_s": null,
  "prompt": {"audio": ["aud.prompt.ar.find_starts_with_sound", "aud.ar.letter.ba.sound"], "show": []},
  "task": { "...schema body, see below..." }
}
```

`mechanic` = server's pick (only from the client's capabilities, §9). `alt_mechanics` = other installed mechanics of the same schema Unity may use if the first fails to load.
`prompt.audio` is already resolved — no placeholders reach Unity.

### Schema bodies

| `schema` | `task` body |
|---|---|
| `select` | `{"options": [ItemRef], "answer": ["item_id"]}` |
| `pair` | `{"pairs": [{"a": ItemRef, "b": ItemRef}], "extra_b": [ItemRef]}` |
| `classify` | `{"bins": [{"id": "b1", "label": ItemRef}], "items": [{"ref": ItemRef, "bin": "b1"}]}` |
| `order` | `{"items": [ItemRef], "correct_order": ["item_id"], "dir": "rtl"}` (items arrive shuffled) |
| `quantity` | `{"target": 3, "object": ItemRef, "max": 5}` |
| `trace` | `{"target": ItemRef, "tolerance": "wide", "guides": "dotted"}` |
| `complete` | `{"sequence": [ItemRef, null, ItemRef], "options": [ItemRef], "answer": "item_id"}` |
| `create` | `{"theme": "string"}` |

Options are already shuffled by the server (seeded). Unity must not reorder them, except mirroring for `dir`.

In `complete` / `missing_letter`, the gap is `null` in `sequence`; the word image is in `prompt.show`.

---

## 6. Level pack

```json
{
  "pack_id": "uuid",
  "child_id": "uuid",
  "planet_id": "planet_01",
  "level_index": 4,
  "created_at": "2026-12-19T10:00:00Z",
  "expires_at": "2027-01-18T10:00:00Z",
  "content": {"curriculum_id": "ar_kg_demo", "version": "0.1.0"},
  "lang": "ar",
  "dir": "rtl",
  "numeral_system": "ar",
  "session_policy": {"soft_minutes": 10, "hard_minutes": 15},
  "light": {"planet_before": 40, "max_gain": 20, "expected_gain": 6},
  "items": { "ar.word.batta": { "...item exactly as in items.json (render fields)..." } },
  "assets": [
    {"id": "aud.ar.letter.ba.sound", "kind": "audio", "url": "https://cdn…/a/3f9c….ogg",
     "sha256": "…", "bytes": 8123, "text": "بَ"},
    {"id": "img.ar.word.batta", "kind": "image", "url": "https://cdn…/i/77ab….png",
     "sha256": "…", "bytes": 40211}
  ],
  "slots": [
    {
      "slot": 1,
      "phase": "warmup",
      "skill": "AR.LETTER.BA.SOUND",
      "variants": {"easier": {ResolvedTask}, "normal": {ResolvedTask}, "harder": {ResolvedTask}}
    }
  ],
  "rewards": [{"after_slot": 8, "type": "surprise_box", "reward_id": "rw.sticker.planet01.03"}],
  "story_beats": [{"after_slot": 24, "beat_id": "planet_01.light_50"}]
}
```

Rules:
- `slots`: 20–30 entries (server config `level_length`). `phase` ∈ `warmup` · `core` · `practice` · `review` · `boss`.
- `items` contains **only** items referenced by the pack (prompts' `show`, options, pairs…). Unity renders from this map only.
- `assets` lists **every** audio and image ID the pack uses: prompt audio, every audio and image of every item in `items`
  (so a mechanic can say an item's name when it is tapped), and the shared feedback lines (`aud.fb.*`). `text` on audio assets = the spoken line (used for dev subtitles and accessibility).
- Asset URLs are content-addressed (hash in path) and immutable → cache forever by `sha256`.
- Before real media exists (development), an asset may have `"url": null, "sha256": null, "bytes": 0`. Unity treats it
  as missing: placeholder card for images, on-screen subtitle of `text` for audio (dev builds only), and the pack still counts as "ready".
- `variants.easier` may equal `normal` at level 1 (no easier level); same for `harder` at max level.
- `rewards` / `story_beats` reference IDs Unity knows (rewards catalog and beats are Unity-side content keyed by ID; unknown ID → skip silently).
- A pack is playable until `expires_at`. Expired + offline → still playable (never lock a child out); events are still accepted.
- `light.max_gain` = the most light this level could award (every skill it touches reaching mastery). `light.expected_gain` (v1.1)
  = the light the child will most likely have gained after completing the level: first-practice awards, plus a mastery award only
  where mastery would really be reached. Unity's provisional light preview uses `expected_gain`, never `max_gain`, so the
  planet's light doesn't drop when the server's real value arrives. Pack without `expected_gain` (older server) → no preview; wait for sync.

---

## 7. In-level adaptivity (Unity)

Per pack, Unity keeps `mode` ∈ {`easier`, `normal`, `harder`}, starting at `normal`.

- Slot finished with **≥2 errors** → next slot `easier` (from `harder` → `normal`).
- **3 slots in a row** correct on the first try → next slot `harder` (from `easier` → `normal`).
- Otherwise keep the current mode.

Hints follow the task's `hint` field: `after_1_error` → hint after the first wrong interaction; `after_2_errors` → after the second; `on_request` → hint button only.
A slot ends when the task is solved (always eventually — hints escalate until the answer is shown and the child taps it). Never skip a slot for failure.

---

## 8. Events

Every event:

```json
{
  "event_id": "uuid (client-generated, idempotency key)",
  "type": "attempt",
  "ts": "2026-12-19T10:03:12Z",
  "child_id": "uuid",
  "pack_id": "uuid",
  "session_id": "uuid (client-generated per session)",
  "payload": { }
}
```

| `type` | `payload` |
|---|---|
| `session_started` | `{"app_version": "", "slot": 5}` |
| `session_ended` | `{"reason": "soft_cap" | "hard_cap" | "level_done" | "app_closed", "slot": 12, "minutes": 10.5}` |
| `slot_started` | `{"slot": 5, "variant": "normal", "task_id": "", "mechanic": "memory_cards"}` |
| `attempt` | `{"slot": 5, "task_id": "", "interaction": {Interaction}, "correct": true, "ms": 2300, "hint_shown": false}` |
| `slot_completed` | `{"slot": 5, "task_id": "", "errors": 1, "first_try": false, "hints": 1, "ms": 14000}` |
| `reward_shown` | `{"reward_id": ""}` |
| `story_beat_shown` | `{"beat_id": ""}` |
| `level_completed` | `{"slots": 26, "minutes": 31.2}` |
| `content_warning` | `{"code": "missing_asset" | "mechanic_failed" | "bad_task", "ref": "", "detail": ""}` |

`Interaction` (what the child did — never a verdict):

```json
{"kind": "choose",  "item": "ar.word.batta"}
{"kind": "match",   "a": "ar.letter.ba", "b": "ar.word.batta"}
{"kind": "drop",    "item": "ar.word.feel", "bin": "b1"}
{"kind": "arrange", "order": ["num.1", "num.2", "num.3"]}
{"kind": "count",   "n": 3}
{"kind": "trace",   "score": 0.82, "strokes": 1}
{"kind": "done"}
```

Unity keeps unsent events in a durable local queue (survives app kill), sends in batches of ≤200, oldest first.
The server de-duplicates by `event_id` and re-judges `attempt` events against the stored task; a mismatch with
Unity's `correct` raises an internal QA flag (it does not change the child's progress).

---

## 9. Capabilities

Sent with every pack request so the server only uses mechanics the installed game has:

```json
{
  "app_version": "1.3.0",
  "contract_version": "1.1",
  "platform": "android",
  "mechanics": [
    {"id": "listen_pick",   "schema": "select",   "version": 1, "min_stage": "prek", "motor": "tap",  "max_items": 6},
    {"id": "memory_cards",  "schema": "pair",     "version": 1, "min_stage": "kg1",  "motor": "tap",  "max_items": 8},
    {"id": "drag_match",    "schema": "pair",     "version": 1, "min_stage": "kg1",  "motor": "drag", "max_items": 8},
    {"id": "feed_creature", "schema": "quantity", "version": 1, "min_stage": "prek", "motor": "tap",  "max_items": 6}
  ],
  "faces": ["glyph", "glyph.initial", "glyph.medial", "glyph.final", "upper", "lower", "text", "image", "numeral", "quantity", "audio.name", "audio.sound"]
}
```

Server rules: pick a mechanic whose `schema` matches, `min_stage ≤ child stage`, `max_items ≥` the variant's on-screen count;
avoid the mechanic used in the previous 2 slots when an alternative exists; skip exercises whose schema has no installed mechanic.

---

## 10. API v1

Base: `https://api.<domain>/v1`. Admin endpoints use a separate admin token.

### Device & children

| Method & path | Body | Response |
|---|---|---|
| `POST /devices` | `{"install_id": "uuid", "platform": "android", "app_version": "1.3.0"}` (no auth) | `201 {"device_id", "device_token"}` |
| `POST /children` | `{"nickname": "", "stage": "kg2", "avatar_id": ""}` | `201 {Child}` |
| `GET /children` | – | `200 {"children": [Child]}` |
| `PATCH /children/{id}` | any of `nickname`, `stage`, `avatar_id` | `200 {Child}` |
| `DELETE /children/{id}` | – (parent area only) | `204` — child, events and progress are erased |

`Child` = `{"id", "nickname", "stage", "avatar_id", "created_at"}`. No birth date, no real name required, no photo.

### Play

| Method & path | Body | Response |
|---|---|---|
| `POST /children/{id}/level-packs/next` | `{"capabilities": {…§9}, "after_pack_id": "uuid or null"}` | `200 {LevelPack}` · `204` nothing available |
| `GET /children/{id}/level-packs/{pack_id}` | – | `200 {LevelPack}` (re-download) |
| `POST /events` | `{"events": [Event]}` | `200 {"accepted": ["event_id"], "rejected": [{"event_id", "code"}]}` |
| `GET /children/{id}/progress` | – | `200 {Progress}` |
| `GET /config` | – | `200 {RemoteConfig}` |

`after_pack_id`: the pack the child is currently playing; the server builds the next one assuming that pack will be completed (prefetch).
Calling `next` twice with the same `after_pack_id` returns the same pack (idempotent).

`Progress`:
```json
{"planets": [{"id": "planet_01", "light": 55, "lit": false}],
 "skills": [{"code": "AR.LETTER.BA.SOUND", "level": 2, "mastered": true}],
 "rewards": ["rw.sticker.planet01.01"],
 "current_planet": "planet_01"}
```

`RemoteConfig`:
```json
{"session_policy": {"soft_minutes": 10, "hard_minutes": 15},
 "level_length": {"min": 20, "max": 30},
 "season": {"id": "ramadan_2027", "active": false},
 "min_app_version": "1.0.0",
 "flags": {}}
```

### Parent (Unity parent area, behind a parental gate)

| Method & path | Body | Response |
|---|---|---|
| `GET /parent/children/{id}/report?range=7d` | – | `200 {"minutes_by_day": [], "skills_mastered": [], "skills_in_progress": [], "struggling": [], "planets": []}` |
| `GET /parent/settings` | – | `200 {ParentSettings}` |
| `PUT /parent/settings` | `{ParentSettings}` | `200 {ParentSettings}` |

`ParentSettings` = `{"daily_limit_minutes": 30, "session_soft_minutes": 10, "sound": true, "consents": {"detailed_progress": true, "improvement_analytics": false}}`.
Server honors `consents` (e.g. without `detailed_progress`, attempts are aggregated and raw interactions dropped after scoring).

### Admin (dashboard, not used by Unity)

| Method & path | Purpose |
|---|---|
| `POST /admin/packages` (multipart zip of `content/<id>/`) | upload → validate → `{"package_id", "status": "valid"|"invalid", "report"}` |
| `POST /admin/packages/{package_id}/publish` | make this version live for new packs |
| `POST /admin/curricula/{curriculum_id}/rollback` | `{"version"}` → previous version live |
| `POST /admin/packages/{package_id}/assets` (multipart) | upload `.wav/.ogg/.png` by asset ID |
| `GET /admin/packages/{package_id}/assets/missing` | which manifest IDs have no file yet |
| `PUT /admin/tracks` | `{"stage": {"kg2": ["ar_kg_demo"]}}` which curricula a stage plays |
| `PATCH /admin/config` | edit RemoteConfig |
| `GET /admin/flags` | live-review flags (Constitution B.4) + re-judge mismatches |

### Error codes

`unauthorized` (401) · `forbidden` (403) · `not_found` (404) · `validation_failed` (422) · `app_too_old` (426, show "please update") · `rate_limited` (429) · `server_error` (500).

---

## 11. Offline & sync rules (Unity)

1. On launch / resume, if online: flush events → `GET /progress` → ensure current pack and next pack are downloaded with all assets.
2. A pack is "ready" only when **all** its assets are cached and hash-verified. Never start a level that isn't ready if a ready one exists.
3. Offline: play the current pack; when it ends, start the prefetched next pack if ready. If none: Najm plays a "free play" mode with already-completed tasks (no new progress) — never a blank screen.
4. Asset download failure → retry with backoff; a missing asset at play time → `content_warning`, skip that clip/use placeholder, continue.
5. Clock: event `ts` from device clock; server also stores receive time.

---

## 12. Versioning

- Contract `MAJOR.MINOR`. Minor = additive only (new optional fields, new event types, new endpoints). Major = breaking → new `/v2`.
- Mechanic `version` lets the server avoid features an older mechanic build can't do.
- Server rejects clients below `min_app_version` with `426 app_too_old`.

Changelog: **1.1** (2026-12-19) — added optional `light.expected_gain` to the level pack (§6).

---

## 13. Example files

`examples/level_packs/` — hand-built from the demo content:
- `ar_planet01_level01.json` — Arabic letters (listen_pick, memory_cards, drag_match)
- `ar_planet02_level01.json` — numbers & counting (listen_pick, feed_creature, memory_cards)
- `en_planet01_level01.json` — English upper/lower case (same mechanics, other curriculum)

They are short (not 20–30 slots) and asset URLs are placeholders. Unity uses them in **mock mode**; the server's
pack builder must produce the same shape.
