# Report — ar_kg_demo
- Skills: 7 | Items: 47 | Exercises: 17 | Audio lines: 67 | Images: 20
- Planets: planet_01 → 100 light · planet_02 → 100 light

## Assumptions
- Hand-built reference fixture to prove the engine, not a full curriculum.
- Entry skill `AR.LETTER.GROUP1.SOUND` groups ب ت ن so planet_01 opens with select + pair (Constitution A.11).
- Letter items exist for every letter used in any word, so `letters[]` always resolves.
- Numbers are spoken by Najm in Egyptian Arabic (واحد، اتنين، تلاتة…).

## Uncertain (needs reviewer attention)
- [ar.word.qetta] flagged `ambiguous` on purpose (Egyptian kids also say "بسة") — must never appear in letter exercises. It is here to test that the engine excludes it.
- [ar.word.thaalab] contains ب at the end; allowed only as a `near` distractor at kg2 level 3.
- [ar.word.toot] "توت" can mean mulberry or (in Egypt) is confused with strawberry "فراولة"; image is mulberries. Reviewer should confirm or swap.
- [aud.ar.letter.*.sound] letter phonemes are `tts_risky`; listen to every one after generation.

## Curriculum objectives not covered and why
- Demo scope only.
