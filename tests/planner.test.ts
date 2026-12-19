import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PHASE1_CAPABILITIES } from "../src/domain/contracts/wire.js";
import { validatePack } from "../src/domain/planning/packValidator.js";
import { planLevel } from "../src/domain/planning/planner.js";
import { emptyProgress } from "../src/domain/planning/progress.js";
import { ROOT, loadDemo } from "./helpers.js";

const config = {
  level_length: 24,
  session_policy: { soft_minutes: 10, hard_minutes: 15 },
  now: new Date("2026-12-19T10:00:00Z"),
};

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
        const pack = planLevel(
          { id: "00000000-0000-4000-8000-00000000c41d", stage: t.stage },
          emptyProgress(),
          pkg,
          PHASE1_CAPABILITIES,
          config,
          seed,
        );
        expect(pack, `${t.id} ${t.stage} seed ${seed}`).toBeTruthy();
        expect(pack!.slots.length).toBeGreaterThanOrEqual(20);
        expect(pack!.slots.length).toBeLessThanOrEqual(30);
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
