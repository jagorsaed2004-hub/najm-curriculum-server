# Cursor — Najm Learning Client in Unity, Phase 1

You are adding the **learning layer** to *Najm* (نجم), an existing Unity game for children aged 3–6 (pre-K, KG1, KG2).
Most players **cannot read**: everything is Egyptian-Arabic voice, pictures, tap and drag.

The curriculum lives on a **server** (built by another agent). Unity's job: download **level packs**, play them with
mini-games (even offline), and report what the child did. Unity never knows what is being taught.

Read in this order:
1. `CURSOR_UNITY_BRIEF.md` (this file)
2. `NAJM_CONTRACT.md` — the wire contract with the server. **Implement it exactly. Do not change it.**
3. `examples/level_packs/*.json` — real-shape packs; you build against these in **mock mode** before the server exists
4. `NAJM_CONTENT_CONSTITUTION.md` §A.3–A.4 only — what items and faces mean (for rendering)

---

## 0. Step 0 — inspect, report, then WAIT

Do not modify anything. Inspect the Unity project and reply:

```
UNITY: version, render pipeline (Built-in/URP/HDRP), target platforms in Build Settings
UI: UGUI / UI Toolkit / both; TextMeshPro version; any Arabic/RTL text solution already installed
INPUT: old Input Manager / new Input System; touch handling
ASYNC & JSON: Awaitable / UniTask / coroutines; Newtonsoft JSON present?
SCENES: list; which are the room and the planets journey; how scenes load
EXISTING SYSTEMS: audio manager, save system, scene manager, Addressables, any networking
NAJM CHARACTER: how Najm is animated/voiced today (where audio clips live)
PLAN: folder + asmdef layout you'll add, files you'll touch in existing code (list), conflicts with this brief
QUESTIONS: max 3
```

Then **stop and wait for "GO"**.

---

## 1. Goal of Phase 1

1. **Mock mode** first: play the 3 example packs end-to-end from `StreamingAssets` with no server.
2. **Live mode**: same code against the real API (Contract §10), switched by a config asset — no code changes.
3. Five mechanics: `listen_pick` (select), `basket_drop` (select), `memory_cards` (pair), `drag_match` (pair), `feed_creature` (quantity).
   Every planet plays a mix of them from its first level; the server picks and rotates them per slot.
4. Offline: finish a whole level with no network, start the prefetched next level, sync events when back online.
5. A thin **bridge** to the existing game (room, planets, Najm, rewards, story beats) — no rewrite of existing scenes.

Out of scope: new art, cutscenes, the pet, the full parent report screen, more mechanics.

---

## 2. Architecture — assemblies and the dependency law

Put everything under `Assets/Najm/Learning/` with one **asmdef per module** so the compiler enforces the rules:

| Assembly | Contains | May reference |
|---|---|---|
| `Najm.Learning.Contracts` | DTOs for every Contract object (pack, task, item, event, API bodies), JSON (Newtonsoft, ignore unknown fields) | — |
| `Najm.Learning.MechanicApi` | `IMechanic`, `IMechanicContext`, `MechanicManifest`, `Interaction`, `Judgement` | Contracts |
| `Najm.Learning.Render` | `FaceRenderer`, face views, Arabic text handling, placeholders | Contracts |
| `Najm.Learning.Mechanics.<Id>` (one each) | one mini-game | Contracts, MechanicApi, Render — **nothing else** |
| `Najm.Learning.Net` | `IApiClient`, `LiveApiClient`, `MockApiClient`, auth token, retry/backoff | Contracts |
| `Najm.Learning.Storage` | `PackStore`, `AssetCache`, `EventQueue` (durable) | Contracts |
| `Najm.Learning.Runtime` | `LevelRunner`, judges, adaptivity, hints, session timer, `MechanicRegistry`, capabilities, sync | all of the above except individual mechanics (found via registry) |
| `Najm.Learning.Bridge` | adapter to the existing game | Runtime (events only) + existing game assemblies |

If a mechanic's code ever mentions a letter, a number, a word, Arabic, or an item ID, the design is broken.

---

## 3. Mechanic API

```csharp
public sealed class MechanicManifest {
    public string Id; public string Schema;        // "select" | "pair" | "quantity" | ...
    public int Version; public string MinStage;    // "prek" | "kg1" | "kg2"
    public string Motor;                           // "tap" | "drag" | "trace"
    public int MaxItems;
}

public interface IMechanicContext {
    FaceRenderer Faces { get; }                    // draws any ItemRef into a RectTransform
    void PlayPrompt();                             // replays the task prompt sequence
    void PlayItemName(string itemId);              // speaks an item's audio.name (if any)
    bool IsRtl { get; }
    Judgement Report(Interaction interaction);     // runtime judges; mechanic only animates the result
}

public interface IMechanic {
    MechanicManifest Manifest { get; }
    void Begin(ResolvedTask task, IMechanicContext ctx);
    void ShowHint(IReadOnlyList<string> targetItemIds, int strength);   // 1 = pulse, 2 = glow + Najm points, 3 = guide hand
    void End();                                    // cleanup; runtime destroys the instance
}
```

`Judgement` = `{ bool Correct; bool RoundComplete; }`. Mechanics are prefabs registered in a `MechanicRegistry` ScriptableObject;
capabilities (Contract §9) are generated from the registry automatically.

---

## 4. Runtime behaviour

**LevelRunner** — plays a pack slot by slot:
- picks the variant per Contract §7 (`easier`/`normal`/`harder` mode), instantiates `task.mechanic` (or the first available of `alt_mechanics`; none available → `content_warning`, skip slot),
- plays the prompt, starts the mechanic, judges each `Interaction`, logs events (Contract §8),
- after `rewards[].after_slot` / `story_beats[].after_slot` → raises bridge events,
- saves the current slot so a killed app resumes at the same slot.

**Judges** (pure C#, one per schema): `select` → item ∈ answer; `pair` → (a,b) is a listed pair (by item ID **and** face);
`quantity` → `count == target` when the child presses "done"; others stubbed with `NotSupported` until Phase 2.

**Hints** — follow the task's `hint` (Contract §7). Escalate: strength 1 → 2 → 3; at strength 3 the guide hand shows the answer
and the slot completes when the child taps it. A slot is never skipped for failure.

**Session timer** — `soft_minutes`/`hard_minutes` from the pack, overridden by parent settings. Soft reached → end at the next
slot boundary with the "Najm is sleepy" goodbye. Hard reached → end after the current slot. Respect `daily_limit_minutes`.

**Provisional light** — after each completed slot, preview `light.expected_gain / slots.Length` (rounded, capped) on top of
`planet_before` (Contract 1.1 §6). Never preview from `max_gain`. No `expected_gain` in the pack → no preview until sync.
Replace with the server's `GET /progress` value after sync.

**Sync** (Contract §11) — on launch/resume and every 60 s while online: flush `EventQueue` → refresh progress →
make sure current + next packs are downloaded and **all assets hash-verified** before marking a pack ready.
Offline and nothing new: free-play with completed tasks (no new progress). Never a blank screen.

**Storage** — under `Application.persistentDataPath/najm/`: `packs/<pack_id>.json`, `assets/<sha256>.<ext>`,
`events.jsonl` (append-only; written before sending; removed only after the server accepts). Survives app kill.

**MockApiClient** — reads `StreamingAssets/NajmMock/level_packs/*.json` in order, returns them for `next`, writes received
events to `persistentDataPath/najm/mock_events.jsonl`, returns a fake progress. A toggle simulates "offline".

**Config** — a `LearningConfig` ScriptableObject: `mode` (Mock/Live), `api_base_url`, `dev_subtitles` (on in dev builds only).

---

## 5. FaceRenderer (the only code that knows how to draw an item)

| Face | Render |
|---|---|
| `glyph`, `glyph.initial/medial/final` | the exact string from `attrs.glyph` / `attrs.forms.*`, large, properly **shaped Arabic** (keep the tatweel ـ) |
| `upper` / `lower` | `attrs.upper` / `attrs.lower` |
| `text` | `attrs.text` (kg2 only) |
| `image` | cached image of `item.image`; missing → placeholder card (soft color + the word's `attrs.text` or the item ID in dev) |
| `numeral` | `numeral_ar` when pack `numeral_system == "ar"`, else `numeral_latin` |
| `quantity` | N copies of the `object` item's image in a tidy grid (N = `attrs.value`) |
| `audio.name` / `audio.sound` | big speaker button that plays the clip |

**Arabic text:** TextMeshPro does not shape Arabic on its own. Use the project's existing solution if Step 0 finds one;
otherwise add **RTLTMPro** (open source, MIT). Verify with a test scene showing: `ب بـ ـبـ ـب بطة تفاحة ١٢٣٤٥` — letters must join correctly.

Missing audio: skip the clip, log `content_warning`, and in dev builds show the asset's `text` as a subtitle.

---

## 6. The five mechanics

| ID | Schema | Motor | Min stage | Max items | Behaviour |
|---|---|---|---|---|---|
| `listen_pick` | select | tap | prek | 6 | options float as big bubbles/stars; tap one; wrong = gentle wiggle; right = burst + praise |
| `basket_drop` | select | drag | prek | 4 | options sit on a low shelf (order mirrors with RTL); Najm holds a basket; drag the right one into it — or **tap** it and it flies in by itself. Drop zone = whole basket + wide margin. Wrong = hops back + retry; right = lands, sparkle + praise. Must look different from `listen_pick` (no floating bubbles/stars) |
| `memory_cards` | pair | tap | kg1 | 8 | all a-faces and b-faces face-down (shuffled with a fixed seed from `task_id`); flip two; a match stays open |
| `drag_match` | pair | drag | kg1 | 8 | a-faces on one side, b-faces (+ `extra_b`) on the other (sides mirror with RTL); drag a → b |
| `feed_creature` | quantity | tap | prek | 6 | a hungry creature + a tray of `max` objects; tap (or drag) an object to feed it; eaten count shown as pictures, not digits; tap the belly to take one back; big "done" button |

Each mechanic uses theme slots (background, collectible, creature) so the same code looks different on each planet.

---

## 7. Child-UX rules (every mechanic)

1. No instruction text on screen. Every instruction is Najm's voice (the prompt).
2. Touch targets ≥ 1.5 cm (~90 px at tablet density) with spacing.
3. No red X, no buzzer, no lost points. Wrong → wiggle + `aud.fb.try_again_1/2`. Right → happy animation + rotate `aud.fb.correct_1..3`.
4. Big replay-prompt (speaker) button always visible. Idle 6 s → replay prompt. Idle 20 s → Najm calls the child gently.
5. Tapping a picture may say its name (`PlayItemName`) — but only after the first answer attempt, so it doesn't give the answer away in `select`.
6. RTL layouts for `dir: "rtl"` packs; LTR for `ltr` packs (the English demo).
7. One moving distraction at most besides the task.
8. Landscape tablet first; must also work on a 6" phone.

---

## 8. Bridge to the existing game

`LearningBridge` exposes C# events the existing code subscribes to — it never edits existing scenes directly:
`OnLightPreview(planetId, light)`, `OnProgressSynced(Progress)`, `OnRewardDue(rewardId)`, `OnStoryBeatDue(beatId)`,
`OnSessionEnded(reason)`, `OnLevelCompleted(planetId)`. And one entry point: `StartLearning(childId)` called from the room/planets flow.
Unknown `reward_id` / `beat_id` → ignore silently.

**Parent area (Phase 1 minimum):** a parental gate (press-and-hold two corners 3 s, then a simple sum in Arabic digits),
then: pick/create child (nickname, stage, avatar), session minutes, daily limit, sound on/off, delete child. Uses Contract §10 parent/children endpoints.

---

## 9. Acceptance tests (Phase 1 done when all pass)

EditMode:
1. All 3 example packs deserialize; re-serializing keeps every field; an unknown extra field is ignored.
2. Judges: `select`, `pair` (item + face), `quantity` — correct and incorrect cases from the example packs.
3. Adaptivity (Contract §7): ≥2 errors → easier; 3 first-try in a row → harder; never below easier/above harder.
4. `EventQueue`: events survive a simulated restart; accepted events are removed; rejected stay with their code logged.
5. The asmdef of each mechanic references only Contracts, MechanicApi, Render (test reads the asmdef files).

PlayMode / manual (record a short video for each):
6. Mock mode plays `ar_planet01_level01` start to finish, including variant switching, a reward and a story beat.
7. Mock mode plays `en_planet01_level01` with **the same** `memory_cards`, `drag_match`, `listen_pick` — LTR layout, no code change.
8. `ar_planet02_level01`: `feed_creature` and numeral↔quantity cards render Arabic-Indic digits and object grids.
9. Arabic test string renders correctly joined (screenshot).
10. All assets missing (example URLs are placeholders) → placeholders + dev subtitles, no crash, `content_warning` events.
11. Offline simulation: finish a pack offline → next prefetched pack starts → reconnect → queue flushes.
12. Kill the app mid-slot → relaunch resumes at that slot.

13. Dev toggle "force mechanic": every `select` slot of `ar_planet01_level01` plays with `basket_drop` start to finish — RTL shelf,
    drag works, tap fallback works, the select judge is unchanged.

---

## 10. Do NOT

- Change `NAJM_CONTRACT.md`. Unclear or blocking → write it under CONTRACT ISSUES, choose the smallest interpretation, continue.
- Put curriculum knowledge in C# (letters, skill codes, Arabic words). Test code may reference the example IDs.
- Rewrite or restyle existing scenes; integrate through the bridge.
- Add analytics, ads, or social SDKs. Collect nothing beyond the Contract events.
- Add packages without listing them in the report.

---

## 11. Report format

```
DONE: what was built (paths)
TESTS: passing / failing (by number in §9)
DECISIONS: interpretations made
CONTRACT ISSUES: anything unclear, missing, or wrong in NAJM_CONTRACT.md
NEXT / BLOCKERS
```

Suggested order: Contracts DTOs (test 1) → MechanicApi + Render with Arabic test scene (test 9) → Storage + MockApiClient →
LevelRunner + judges + adaptivity (tests 2–3) → `listen_pick` → `memory_cards` (tests 6–7 partial) → **report** →
`drag_match` → `feed_creature` (test 8) → `basket_drop` (test 13) → EventQueue + sync + offline (tests 4, 10–12) → bridge + parent area → LiveApiClient.
