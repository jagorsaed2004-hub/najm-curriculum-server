# Phase 1 verification (review #3)

ar_kg_demo **v0.2.0** — F1 streak levels, N1 `max_new_skills_hard=2`, N2 answer rotation.

| Artifact | Notes |
| --- | --- |
| `pack_kg2_first` | New kg2 child, seed 1 |
| `pack_kg2_prefetch` | After level 1 first-try via `applySlotCompleted` |
| `pack_kg2_level3` | Third planned level in the progression chain |
| `pack_kg2_after_group1` | Review #3 repro: GROUP1 mastered, light 30, seed 12345 |
| `pack_kg1_first` / `pack_en_kg2_first` | Other cold starts |
| `progression_3levels.md` | Skill / normal level / options across 3 packs |
| `*.plan_trace.json` / `*.slots.md` | Per-pack planner trace + slot table |

See `pnpm-test.txt` for the full suite (39 tests).
