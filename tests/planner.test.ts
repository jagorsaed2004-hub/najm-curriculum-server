import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Capabilities } from "../src/domain/contracts/wire.js";
import { PHASE1_CAPABILITIES, REFERENCE_CAPABILITIES } from "../src/domain/contracts/wire.js";
import { parsePackageFiles } from "../src/domain/content/loader.js";
import { validatePackage } from "../src/domain/content/validator.js";
import { validatePack } from "../src/domain/planning/packValidator.js";
import { planLevel } from "../src/domain/planning/planner.js";
import { emptyProgress } from "../src/domain/planning/progress.js";
import { ROOT, filesOf, loadDemo } from "./helpers.js";

const config = {
  level_length: 24,
  session_policy: { soft_minutes: 10, hard_minutes: 15 },
  now: new Date("2026-12-19T10:00:00Z"),
  planner: {
    max_slots_same_target: 8,
    max_new_skills_per_level: 1,
    max_new_skills_hard: 2,
    max_same_mechanic_run: 3,
    max_mechanic_share: 0.5,
    min_schemas: 2,
    min_mechanics: 3,
    min_new_skill_block: 4,
  },
};

function primaryAnswer(slot: { variants: { normal: { task: unknown } } }): string | null {
  const body = slot.variants.normal.task as Record<string, unknown>;
  const a = body["answer"];
  if (Array.isArray(a) && typeof a[0] === "string") return a[0];
  if (typeof a === "string") return a;
  return null;
}

function afterGroup1Progress() {
  return {
    skills: {
      "AR.LETTER.GROUP1.SOUND": {
        level: 3,
        mastered: true,
        attempts: 12,
        firstPractised: true,
        attemptsWindow: Array.from({ length: 10 }, () => true),
        practiceDays: ["2026-12-17", "2026-12-18", "2026-12-19"],
        lastPractisedAt: "2026-12-19",
      },
    },
    planetLight: { planet_01: 30 },
    levelIndex: { planet_01: 1 },
  };
}

function afterGroup1AndBaProgress() {
  const base = afterGroup1Progress();
  return {
    ...base,
    skills: {
      ...base.skills,
      "AR.LETTER.BA.INITIAL": {
        level: 1,
        mastered: false,
        attempts: 4,
        firstPractised: true,
        attemptsWindow: [true, true, true, true],
        practiceDays: ["2026-12-19"],
        lastPractisedAt: "2026-12-19",
      },
    },
    planetLight: { planet_01: 36 },
  };
}

const CHILD = { id: "00000000-0000-4000-8000-00000000c41d" as const };

function rotationCaps(): Capabilities {
  return {
    ...PHASE1_CAPABILITIES,
    mechanics: [
      ...PHASE1_CAPABILITIES.mechanics,
      { id: "catch_stars", schema: "select", version: 1, min_stage: "prek", motor: "tap", max_items: 6 },
      { id: "trace_path", schema: "trace", version: 1, min_stage: "kg1", motor: "trace", max_items: 1 },
    ],
  };
}

function listenPickOnly(): Capabilities {
  return {
    ...PHASE1_CAPABILITIES,
    mechanics: PHASE1_CAPABILITIES.mechanics.filter((m) => m.id === "listen_pick"),
  };
}

describe("acceptance 3 — packs and examples", () => {
  it("example level packs pass the pack validator", () => {
    const ar = loadDemo("ar_kg_demo");
    const en = loadDemo("en_case_demo");
    const cases: Array<[string, typeof ar, "kg1" | "kg2"]> = [
      ["ar_planet01_level01.json", ar, "kg2"],
      ["ar_planet02_level01.json", ar, "kg1"],
      ["en_planet01_level01.json", en, "kg1"],
    ];
    for (const [file, pkg, stage] of cases) {
      const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "examples/level_packs", file), "utf8"));
      const issues = validatePack(raw, { stage, capabilities: PHASE1_CAPABILITIES, pkg });
      expect(issues, `${file}: ${issues.map((i) => i.message).join("; ")}`).toEqual([]);
    }
  });

  it("planner packs for both demo tracks pass the pack validator", () => {
    const tracks: Array<{ id: "ar_kg_demo" | "en_case_demo"; stage: "kg1" | "kg2" }> = [
      { id: "ar_kg_demo", stage: "kg1" },
      { id: "ar_kg_demo", stage: "kg2" },
      { id: "en_case_demo", stage: "kg1" },
    ];
    for (const t of tracks) {
      const pkg = loadDemo(t.id);
      for (const seed of [1, 2, 99]) {
        const planned = planLevel(
          { id: CHILD.id, stage: t.stage },
          emptyProgress(),
          pkg,
          PHASE1_CAPABILITIES,
          config,
          seed,
        );
        expect(planned, `${t.id} ${t.stage} seed ${seed}`).toBeTruthy();
        const pack = planned!.pack;
        expect(pack.slots.length).toBeGreaterThanOrEqual(20);
        expect(pack.slots.length).toBeLessThanOrEqual(30);
        const issues = validatePack(pack, {
          stage: t.stage,
          capabilities: PHASE1_CAPABILITIES,
          pkg,
        });
        expect(issues, `${t.id} ${t.stage} seed ${seed}: ${issues.map((i) => `${i.path} ${i.message}`).join("; ")}`).toEqual([]);
      }
    }
  });
});

describe("acceptance 12 — cold start reference caps", () => {
  for (const stage of ["kg1", "kg2"] as const) {
    it(`ar_kg_demo ${stage}: GROUP1 first, R1/R2, boss, variety logs (50 seeds)`, () => {
      const pkg = loadDemo("ar_kg_demo");
      for (let seed = 1; seed <= 50; seed++) {
        const planned = planLevel({ id: CHILD.id, stage }, emptyProgress(), pkg, REFERENCE_CAPABILITIES, config, seed);
        expect(planned, `seed ${seed}`).toBeTruthy();
        const { pack, trace } = planned!;
        expect(pack.slots[0]!.skill, `seed ${seed}`).toBe("AR.LETTER.GROUP1.SOUND");
        expect(trace.summary.new_skills[0], `seed ${seed}`).toBe("AR.LETTER.GROUP1.SOUND");

        const counts = new Map<string, number>();
        for (const st of trace.slots) {
          const k = `${st.exercise_id}::${st.target}`;
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        for (const [k, n] of counts) expect(n, `seed ${seed} ${k}`).toBeLessThanOrEqual(8);

        const boss = pack.slots[pack.slots.length - 1]!;
        expect(boss.phase).toBe("boss");
        const coreSkills = new Set(pack.slots.filter((s) => s.phase === "core").map((s) => s.skill));
        expect(coreSkills.has(boss.skill), `seed ${seed}`).toBe(true);
        expect(boss.variants.harder.level).toBe(boss.variants.normal.level + 1);
        expect(validatePack(pack, { stage, capabilities: REFERENCE_CAPABILITIES, pkg })).toEqual([]);
      }
    });
  }
});

describe("acceptance 13 — rotation with extra mechanics", () => {
  const caps = rotationCaps();
  for (const stage of ["kg1", "kg2"] as const) {
    it(`ar_kg_demo ${stage}: ≥2 mechanics, run≤3, share≤50%`, () => {
      const pkg = loadDemo("ar_kg_demo");
      for (const seed of [1, 7, 21, 42]) {
        const planned = planLevel({ id: CHILD.id, stage }, emptyProgress(), pkg, caps, config, seed);
        expect(planned).toBeTruthy();
        const { pack, trace } = planned!;
        expect(Object.keys(trace.summary.mechanic_histogram).length, `seed ${seed}`).toBeGreaterThanOrEqual(2);
        const seq = pack.slots.map((s) => s.variants.normal.mechanic);
        let run = 1;
        let maxRun = 1;
        for (let i = 1; i < seq.length; i++) {
          if (seq[i] === seq[i - 1]) {
            run++;
            maxRun = Math.max(maxRun, run);
          } else run = 1;
        }
        expect(maxRun, `seed ${seed}`).toBeLessThanOrEqual(3);
        for (const [m, n] of Object.entries(trace.summary.mechanic_histogram)) {
          expect(n / pack.slots.length, `seed ${seed} ${m}`).toBeLessThanOrEqual(0.5 + 1e-9);
        }
      }
    });
  }
});

describe("acceptance 14 — en_case_demo select + pair", () => {
  for (const stage of ["kg1", "kg2"] as const) {
    it(`en_case_demo ${stage}: every level has select and pair`, () => {
      const pkg = loadDemo("en_case_demo");
      for (const seed of [1, 2, 3, 5, 8, 13]) {
        const planned = planLevel({ id: CHILD.id, stage }, emptyProgress(), pkg, PHASE1_CAPABILITIES, config, seed);
        expect(planned, `seed ${seed}`).toBeTruthy();
        const schemas = new Set(planned!.pack.slots.map((s) => s.variants.normal.schema));
        expect(schemas.has("select"), `seed ${seed}`).toBe(true);
        expect(schemas.has("pair"), `seed ${seed}`).toBe(true);
      }
    });
  }
});

describe("acceptance 15 — story beats use expected light", () => {
  it("new-child ar_kg_demo pack has no light_25 beat", () => {
    const pkg = loadDemo("ar_kg_demo");
    for (const seed of [1, 2, 99]) {
      const planned = planLevel({ id: CHILD.id, stage: "kg2" }, emptyProgress(), pkg, PHASE1_CAPABILITIES, config, seed);
      expect(planned).toBeTruthy();
      const beats = planned!.pack.story_beats.map((b) => b.beat_id);
      expect(beats.some((b) => b.endsWith("light_25")), `seed ${seed} beats=${beats}`).toBe(false);
      expect(planned!.trace.summary.expected_light).toBeLessThan(25);
    }
  });
});

describe("acceptance 16 — listen_pick only", () => {
  it("valid pack, variety_unreachable logged, no crash", () => {
    const pkg = loadDemo("ar_kg_demo");
    const caps = listenPickOnly();
    const planned = planLevel({ id: CHILD.id, stage: "kg2" }, emptyProgress(), pkg, caps, config, 11);
    expect(planned).toBeTruthy();
    expect(planned!.pack.slots.length).toBeGreaterThanOrEqual(20);
    expect(validatePack(planned!.pack, { stage: "kg2", capabilities: caps, pkg })).toEqual([]);
    expect(planned!.trace.summary.logs.some((l) => l.code === "variety_unreachable")).toBe(true);
    for (const s of planned!.pack.slots) {
      expect(s.variants.normal.mechanic).toBe("listen_pick");
    }
  });
});

describe("acceptance 17 — planner + examples still validate", () => {
  it("all planner output and 3 example packs pass pack validator", () => {
    const ar = loadDemo("ar_kg_demo");
    const en = loadDemo("en_case_demo");
    for (const file of ["ar_planet01_level01.json", "ar_planet02_level01.json", "en_planet01_level01.json"]) {
      const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "examples/level_packs", file), "utf8"));
      const pkg = file.startsWith("en") ? en : ar;
      const stage = file.includes("planet02") ? "kg1" : file.startsWith("en") ? "kg1" : "kg2";
      expect(validatePack(raw, { stage: stage as "kg1" | "kg2", capabilities: PHASE1_CAPABILITIES, pkg })).toEqual([]);
    }
    for (const [id, stage] of [
      ["ar_kg_demo", "kg1"],
      ["ar_kg_demo", "kg2"],
      ["en_case_demo", "kg1"],
      ["en_case_demo", "kg2"],
    ] as const) {
      const pkg = loadDemo(id);
      const planned = planLevel({ id: CHILD.id, stage }, emptyProgress(), pkg, PHASE1_CAPABILITIES, config, 3);
      expect(planned).toBeTruthy();
      expect(validatePack(planned!.pack, { stage, capabilities: PHASE1_CAPABILITIES, pkg })).toEqual([]);
    }
  });
});

describe("acceptance 20 — A.11 planet entry variety", () => {
  it("ar_kg_demo v0.2 and en_case_demo validate with no E_*", () => {
    for (const id of ["ar_kg_demo", "en_case_demo"] as const) {
      const r = validatePackage(parsePackageFiles(filesOf(id)));
      expect(r.ok, id).toBe(true);
      expect(r.errors.some((e) => e.startsWith("E_")), id).toBe(false);
    }
  });

  it("three single-letter SOUND entry skills (select+trace) → E_PLANET_ENTRY_VARIETY", () => {
    const files = parsePackageFiles(filesOf("ar_kg_demo"));
    files.skills = [
      {
        code: "AR.LETTER.BA.SOUND",
        title_ar: "ب",
        domain: "arabic",
        stage: "kg1",
        prereqs: [],
        mastery: { accuracy: 0.8, distinct_days: 3 },
        light: 40,
      },
      {
        code: "AR.LETTER.TA.SOUND",
        title_ar: "ت",
        domain: "arabic",
        stage: "kg1",
        prereqs: [],
        mastery: { accuracy: 0.8, distinct_days: 3 },
        light: 30,
      },
      {
        code: "AR.LETTER.NUN.SOUND",
        title_ar: "ن",
        domain: "arabic",
        stage: "kg1",
        prereqs: [],
        mastery: { accuracy: 0.8, distinct_days: 3 },
        light: 30,
      },
    ];
    files.planets = [{ id: "planet_01", skills: ["AR.LETTER.BA.SOUND", "AR.LETTER.TA.SOUND", "AR.LETTER.NUN.SOUND"] }];
    files.exercises = [
      {
        id: "ex.ar.ba.sound.select.01",
        skill: "AR.LETTER.BA.SOUND",
        schema: "select",
        generator: {
          name: "listen_identify",
          params: { items: ["ar.letter.ba"], prompt_face: "audio.sound", option_face: "glyph" },
        },
        prompt: { sequence: ["aud.prompt.ar.which_letter_sound", "$target.audio.sound"] },
        levels: [{ level: 1, options: 2, distractors: "far", hint: "after_1_error" }],
      },
      {
        id: "ex.ar.ba.sound.trace.01",
        skill: "AR.LETTER.BA.SOUND",
        schema: "trace",
        generator: { name: "trace_glyph", params: { items: ["ar.letter.ba"], face: "glyph" } },
        prompt: { sequence: ["aud.prompt.ar.trace_letter", "$target.audio.sound"] },
        levels: [{ level: 1, tolerance: "wide", guides: "dotted", hint: "after_1_error" }],
      },
      {
        id: "ex.ar.ta.sound.select.01",
        skill: "AR.LETTER.TA.SOUND",
        schema: "select",
        generator: {
          name: "listen_identify",
          params: { items: ["ar.letter.ta"], prompt_face: "audio.sound", option_face: "glyph" },
        },
        prompt: { sequence: ["aud.prompt.ar.which_letter_sound", "$target.audio.sound"] },
        levels: [{ level: 1, options: 2, distractors: "far", hint: "after_1_error" }],
      },
      {
        id: "ex.ar.ta.sound.trace.01",
        skill: "AR.LETTER.TA.SOUND",
        schema: "trace",
        generator: { name: "trace_glyph", params: { items: ["ar.letter.ta"], face: "glyph" } },
        prompt: { sequence: ["aud.prompt.ar.trace_letter", "$target.audio.sound"] },
        levels: [{ level: 1, tolerance: "wide", guides: "dotted", hint: "after_1_error" }],
      },
      {
        id: "ex.ar.nun.sound.select.01",
        skill: "AR.LETTER.NUN.SOUND",
        schema: "select",
        generator: {
          name: "listen_identify",
          params: { items: ["ar.letter.nun"], prompt_face: "audio.sound", option_face: "glyph" },
        },
        prompt: { sequence: ["aud.prompt.ar.which_letter_sound", "$target.audio.sound"] },
        levels: [{ level: 1, options: 2, distractors: "far", hint: "after_1_error" }],
      },
      {
        id: "ex.ar.nun.sound.trace.01",
        skill: "AR.LETTER.NUN.SOUND",
        schema: "trace",
        generator: { name: "trace_glyph", params: { items: ["ar.letter.nun"], face: "glyph" } },
        prompt: { sequence: ["aud.prompt.ar.trace_letter", "$target.audio.sound"] },
        levels: [{ level: 1, tolerance: "wide", guides: "dotted", hint: "after_1_error" }],
      },
    ];
    const r = validatePackage(files);
    expect(r.ok).toBe(false);
    expect(r.errors.some((e) => e.startsWith("E_PLANET_ENTRY_VARIETY"))).toBe(true);
  });
});

describe("acceptance 21 — game mix on level 1", () => {
  for (const stage of ["kg1", "kg2"] as const) {
    it(`new child ${stage}: ≥3 mechanics, select+pair, R1/R3 (50 seeds)`, () => {
      const pkg = loadDemo("ar_kg_demo");
      for (let seed = 1; seed <= 50; seed++) {
        const planned = planLevel({ id: CHILD.id, stage }, emptyProgress(), pkg, REFERENCE_CAPABILITIES, config, seed);
        expect(planned, `seed ${seed}`).toBeTruthy();
        const { pack, trace } = planned!;
        const mechs = Object.keys(trace.summary.mechanic_histogram);
        expect(mechs.length, `seed ${seed} mechs=${mechs}`).toBeGreaterThanOrEqual(3);
        const schemas = new Set(pack.slots.map((s) => s.variants.normal.schema));
        expect(schemas.has("select"), `seed ${seed}`).toBe(true);
        expect(schemas.has("pair"), `seed ${seed}`).toBe(true);

        const counts = new Map<string, number>();
        for (const st of trace.slots) {
          const k = `${st.exercise_id}::${st.target}`;
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        for (const [, n] of counts) expect(n).toBeLessThanOrEqual(8);

        const seq = pack.slots.map((s) => s.variants.normal.mechanic);
        let run = 1;
        let maxRun = 1;
        for (let i = 1; i < seq.length; i++) {
          if (seq[i] === seq[i - 1]) {
            run++;
            maxRun = Math.max(maxRun, run);
          } else run = 1;
        }
        expect(maxRun, `seed ${seed}`).toBeLessThanOrEqual(3);
        for (const [m, n] of Object.entries(trace.summary.mechanic_histogram)) {
          expect(n / pack.slots.length, `seed ${seed} ${m}`).toBeLessThanOrEqual(0.5 + 1e-9);
        }
      }
    });
  }
});

describe("constitution warnings", () => {
  it("ar_kg_demo reports W_SKILL for INITIAL only (GROUP1 has pair)", () => {
    const r = validatePackage(parsePackageFiles(filesOf("ar_kg_demo")));
    expect(r.ok).toBe(true);
    expect(r.warnings.some((w) => w.includes("GROUP1.SOUND"))).toBe(false);
    expect(r.warnings.some((w) => w.startsWith("W_SKILL_ONE_PLAYABLE_SCHEMA") && w.includes("INITIAL"))).toBe(true);
    expect(r.errors.some((e) => e.startsWith("E_PLANET_ENTRY_VARIETY"))).toBe(false);
  });
});

describe("acceptance 23 — max_new_skills_hard ≤ 2", () => {
  it("after GROUP1 mastered: ≤2 new skills (repro seed 12345 + BA in progress)", () => {
    const pkg = loadDemo("ar_kg_demo");
    const scenarios = [afterGroup1Progress(), afterGroup1AndBaProgress()];
    for (const progress of scenarios) {
      for (const seed of [12345, 1, 7, 42, 99]) {
        const planned = planLevel(
          { id: CHILD.id, stage: "kg2" },
          progress,
          pkg,
          REFERENCE_CAPABILITIES,
          config,
          seed,
        );
        expect(planned, `seed ${seed}`).toBeTruthy();
        const newSkills = planned!.trace.summary.new_skills;
        expect(newSkills.length, `seed ${seed} new=${newSkills}`).toBeLessThanOrEqual(2);
        // Brand-new skills appearing in the pack (not already practised).
        const brandNew = new Set(
          planned!.pack.slots
            .map((s) => s.skill)
            .filter((code) => {
              const st = progress.skills[code as keyof typeof progress.skills];
              return !st || (!st.firstPractised && !st.mastered && st.attempts === 0);
            }),
        );
        expect(brandNew.size, `seed ${seed} brandNew=${[...brandNew]}`).toBeLessThanOrEqual(2);
      }
    }
  });
});

describe("acceptance 24 — N2 answer rotation", () => {
  it("50 seeds: no consecutive same-exercise answer; usage ≤ ceil(slots/pool)+1", () => {
    const pkg = loadDemo("ar_kg_demo");
    const scenarios = [afterGroup1Progress(), afterGroup1AndBaProgress()];
    for (const progress of scenarios) {
      for (let seed = 1; seed <= 50; seed++) {
        const planned = planLevel(
          { id: CHILD.id, stage: "kg2" },
          progress,
          pkg,
          REFERENCE_CAPABILITIES,
          config,
          seed,
        );
        expect(planned, `seed ${seed}`).toBeTruthy();
        const { pack } = planned!;

        // Consecutive: same exercise + same answer → fail when pool ≥ 2.
        const byEx = new Map<string, Array<{ slot: number; answer: string }>>();
        for (const slot of pack.slots) {
          const ans = primaryAnswer(slot);
          if (!ans) continue;
          const exId = slot.variants.normal.exercise_id;
          const list = byEx.get(exId) ?? [];
          list.push({ slot: slot.slot, answer: ans });
          byEx.set(exId, list);
        }
        for (const [exId, list] of byEx) {
          const pool = new Set(list.map((x) => x.answer));
          for (let i = 1; i < list.length; i++) {
            if (list[i]!.answer === list[i - 1]!.answer && pool.size >= 2) {
              expect.fail(
                `seed ${seed}: consecutive answer ${list[i]!.answer} on ${exId} slots ${list[i - 1]!.slot}-${list[i]!.slot}`,
              );
            }
          }
          const bound = Math.ceil(list.length / pool.size) + 1;
          const counts = new Map<string, number>();
          for (const x of list) counts.set(x.answer, (counts.get(x.answer) ?? 0) + 1);
          for (const [ans, n] of counts) {
            expect(n, `seed ${seed} ${exId} ${ans} uses=${n} bound=${bound}`).toBeLessThanOrEqual(bound);
          }
        }
      }
    }
  });
});
