import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Capabilities } from "../src/domain/contracts/wire.js";
import { PHASE1_CAPABILITIES } from "../src/domain/contracts/wire.js";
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
    max_same_mechanic_run: 3,
    max_mechanic_share: 0.5,
    min_schemas: 2,
    min_new_skill_block: 4,
  },
};

const CHILD = { id: "00000000-0000-4000-8000-00000000c41d" as const };

function firstEntrySkill(pkgId: "ar_kg_demo" | "en_case_demo", stage: "kg1" | "kg2") {
  const pkg = loadDemo(pkgId);
  const planet = pkg.planets[0]!;
  for (const code of planet.skills) {
    const sk = pkg.skills.get(code)!;
    if (sk.stage === "prek" || sk.stage === stage || (stage === "kg2" && (sk.stage === "kg1" || sk.stage === "kg2"))) {
      // reachable at stage with empty progress (prereqs unmet → skip)
      const prereqs = sk.prereqs ?? [];
      if (prereqs.length === 0 && (sk.stage === "kg1" || sk.stage === "prek" || stage === "kg2")) {
        // stageIndex check: kg1 child cannot play kg2 skills
        if (stage === "kg1" && sk.stage === "kg2") continue;
        return code;
      }
    }
  }
  return planet.skills[0]!;
}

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

describe("acceptance 12 — cold start Phase-1 caps", () => {
  for (const stage of ["kg1", "kg2"] as const) {
    it(`ar_kg_demo ${stage}: entry order, R1/R2, boss, expected variety_unreachable (50 seeds)`, () => {
      const pkg = loadDemo("ar_kg_demo");
      const entry = firstEntrySkill("ar_kg_demo", stage);
      expect(entry).toBe("AR.LETTER.BA.SOUND");

      for (let seed = 1; seed <= 50; seed++) {
        const planned = planLevel({ id: CHILD.id, stage }, emptyProgress(), pkg, PHASE1_CAPABILITIES, config, seed);
        expect(planned, `seed ${seed}`).toBeTruthy();
        const { pack, trace } = planned!;

        // First new skill = first entry in planet_map order
        const firstSkill = pack.slots[0]!.skill;
        expect(firstSkill, `seed ${seed}`).toBe(entry);

        // New skills in blocks ≥4 before next distinct new skill appears
        const introOrder = trace.summary.new_skills;
        expect(introOrder[0], `seed ${seed}`).toBe(entry);
        const firstSeen: string[] = [];
        for (const sl of pack.slots) {
          if (!firstSeen.includes(sl.skill)) firstSeen.push(sl.skill);
        }
        // planet_map order among introduced
        const planetOrder = pkg.planets[0]!.skills;
        const ranked = firstSeen.filter((s) => introOrder.includes(s) || true);
        const idx = ranked.map((s) => planetOrder.indexOf(s)).filter((i) => i >= 0);
        for (let i = 1; i < idx.length; i++) expect(idx[i]!).toBeGreaterThan(idx[i - 1]!);

        // R2 blocks: when a new skill first appears, it gets a contiguous ≥4 block when the level still has room.
        for (let i = 0; i < introOrder.length; i++) {
          const code = introOrder[i]!;
          const start = pack.slots.findIndex((s) => s.skill === code);
          expect(start).toBeGreaterThanOrEqual(0);
          const room = pack.slots.length - start;
          const need = Math.min(4, room);
          if (need < 4 && i === introOrder.length - 1) continue; // last skill near end of pack
          const block = pack.slots.slice(start, start + need);
          expect(block.length).toBe(need);
          expect(block.every((s) => s.skill === code), `seed ${seed} block ${code} @${start + 1}`).toBe(true);
        }

        // R1: no (exercise, target) > 8
        const counts = new Map<string, number>();
        for (const st of trace.slots) {
          const k = `${st.exercise_id}::${st.target}`;
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        for (const [k, n] of counts) expect(n, `seed ${seed} ${k}`).toBeLessThanOrEqual(8);

        // Boss skill appeared in this level's core
        const boss = pack.slots[pack.slots.length - 1]!;
        expect(boss.phase).toBe("boss");
        const coreSkills = new Set(pack.slots.filter((s) => s.phase === "core").map((s) => s.skill));
        expect(coreSkills.has(boss.skill), `seed ${seed} boss ${boss.skill}`).toBe(true);

        // Boss harder = normal + 1
        const hard = boss.variants.harder.level;
        const normal = boss.variants.normal.level;
        expect(hard).toBe(normal + 1);

        // variety_unreachable with no_installed_mechanic (trace/complete not installed)
        expect(
          trace.summary.logs.some((l) => l.code === "variety_unreachable" && l.reason === "no_installed_mechanic"),
          `seed ${seed} logs=${JSON.stringify(trace.summary.logs)}`,
        ).toBe(true);

        expect(validatePack(pack, { stage, capabilities: PHASE1_CAPABILITIES, pkg })).toEqual([]);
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
        const mechs = Object.keys(trace.summary.mechanic_histogram);
        expect(mechs.length, `seed ${seed}`).toBeGreaterThanOrEqual(2);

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
        expect(schemas.has("select"), `seed ${seed} schemas=${[...schemas]}`).toBe(true);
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
      // max_gain may still be larger (Contract potential)
      expect(planned!.pack.light.max_gain).toBeGreaterThanOrEqual(planned!.trace.summary.expected_light - planned!.pack.light.planet_before);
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

describe("constitution warnings", () => {
  it("ar_kg_demo reports W_SKILL_ONE_PLAYABLE_SCHEMA and W_PLANET_ENTRY_VARIETY", async () => {
    const { parsePackageFiles } = await import("../src/domain/content/loader.js");
    const r = validatePackage(parsePackageFiles(filesOf("ar_kg_demo")));
    expect(r.ok).toBe(true);
    expect(r.warnings.some((w) => w.startsWith("W_SKILL_ONE_PLAYABLE_SCHEMA") && w.includes("SOUND"))).toBe(true);
    expect(r.warnings.some((w) => w.startsWith("W_SKILL_ONE_PLAYABLE_SCHEMA") && w.includes("INITIAL"))).toBe(true);
    expect(r.warnings.some((w) => w.startsWith("W_PLANET_ENTRY_VARIETY") && w.includes("planet_01"))).toBe(true);
  });
});
