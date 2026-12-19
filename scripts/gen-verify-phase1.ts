/**
 * Regenerate verify/phase1 planner packs, traces, slot tables, and progression table.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REFERENCE_CAPABILITIES, PHASE1_CAPABILITIES } from "../src/domain/contracts/wire.js";
import { planLevel } from "../src/domain/planning/planner.js";
import { emptyProgress, type ChildProgress } from "../src/domain/planning/progress.js";
import {
  applySlotCompleted,
  emptySnapshot,
  toPlannerProgress,
} from "../src/domain/progress/apply.js";
import { loadPackage } from "../src/domain/content/loader.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "verify/phase1");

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

const CHILD = { id: "00000000-0000-4000-8000-00000000c41d" as const };

function loadDemo(id: string) {
  const dir = path.join(ROOT, "content", id);
  const read = (n: string) => fs.readFileSync(path.join(dir, n), "utf8");
  return loadPackage({
    "manifest.json": read("manifest.json"),
    "skills.json": read("skills.json"),
    "planet_map.json": read("planet_map.json"),
    "items.json": read("items.json"),
    "exercises.json": read("exercises.json"),
    "audio_manifest.csv": read("audio_manifest.csv"),
    "image_manifest.csv": read("image_manifest.csv"),
    "report.md": read("report.md"),
  });
}

function slotsMd(pack: { slots: Array<{ slot: number; phase: string; skill: string; variants: { normal: { exercise_id: string; schema: string; mechanic: string; level: number; task: unknown } } }> }, trace: { slots: Array<{ target: string }> }) {
  const lines = ["slot | phase | skill | exercise | schema | mechanic | target | normal_level | options", "--- | --- | --- | --- | --- | --- | --- | --- | ---"];
  for (let i = 0; i < pack.slots.length; i++) {
    const s = pack.slots[i]!;
    const n = s.variants.normal;
    const body = n.task as Record<string, unknown>;
    const opts = Array.isArray(body["options"]) ? (body["options"] as unknown[]).length : "";
    lines.push(
      `${s.slot} | ${s.phase} | ${s.skill} | ${n.exercise_id} | ${n.schema} | ${n.mechanic} | ${trace.slots[i]?.target ?? ""} | ${n.level} | ${opts}`,
    );
  }
  return lines.join("\n") + "\n";
}

function writePack(name: string, planned: NonNullable<ReturnType<typeof planLevel>>) {
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(planned.pack, null, 2) + "\n");
  fs.writeFileSync(path.join(OUT, `${name}.plan_trace.json`), JSON.stringify(planned.trace, null, 2) + "\n");
  fs.writeFileSync(path.join(OUT, `${name}.slots.md`), slotsMd(planned.pack, planned.trace));
}

function skillSummary(pack: { slots: Array<{ skill: string; variants: { normal: { level: number; task: unknown; exercise_id: string } } }> }) {
  const bySkill = new Map<string, { level: number; options: number; count: number }>();
  for (const s of pack.slots) {
    const n = s.variants.normal;
    const body = n.task as Record<string, unknown>;
    const opts = Array.isArray(body["options"]) ? (body["options"] as unknown[]).length : 0;
    const cur = bySkill.get(s.skill) ?? { level: n.level, options: opts, count: 0 };
    cur.count++;
    cur.level = n.level;
    if (opts > cur.options) cur.options = opts;
    bySkill.set(s.skill, cur);
  }
  return bySkill;
}

const ar = loadDemo("ar_kg_demo");
const en = loadDemo("en_case_demo");

// Cold starts
const kg2First = planLevel({ id: CHILD.id, stage: "kg2" }, emptyProgress(), ar, REFERENCE_CAPABILITIES, config, 1)!;
writePack("pack_kg2_first", kg2First);

const kg1First = planLevel({ id: CHILD.id, stage: "kg1" }, emptyProgress(), ar, REFERENCE_CAPABILITIES, config, 1)!;
writePack("pack_kg1_first", kg1First);

const enKg2 = planLevel({ id: CHILD.id, stage: "kg2" }, emptyProgress(), en, PHASE1_CAPABILITIES, config, 1)!;
writePack("pack_en_kg2_first", enKg2);

// Prefetch: apply first pack as first-try, then plan again
let snap = emptySnapshot();
for (const slot of kg2First.pack.slots) {
  snap = applySlotCompleted(snap, ar, slot.skill, true, 0, "2026-12-19T10:00:00Z", "Africa/Cairo");
}
const prefetchProgress = toPlannerProgress(snap);
prefetchProgress.levelIndex = { planet_01: 1 };
const kg2Prefetch = planLevel({ id: CHILD.id, stage: "kg2" }, prefetchProgress, ar, REFERENCE_CAPABILITIES, config, 2)!;
writePack("pack_kg2_prefetch", kg2Prefetch);

// After GROUP1 mastered (review #3 repro)
const afterGroup1: ChildProgress = {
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
const afterG1 = planLevel({ id: CHILD.id, stage: "kg2" }, afterGroup1, ar, REFERENCE_CAPABILITIES, config, 12345)!;
writePack("pack_kg2_after_group1", afterG1);

// 3-level progression table (review #2): first → prefetch → third
let snap2 = structuredClone(snap);
for (const slot of kg2Prefetch.pack.slots) {
  snap2 = applySlotCompleted(snap2, ar, slot.skill, true, 0, "2026-12-19T11:00:00Z", "Africa/Cairo");
}
const thirdProgress = toPlannerProgress(snap2);
thirdProgress.levelIndex = { planet_01: 2 };
const kg2Third = planLevel({ id: CHILD.id, stage: "kg2" }, thirdProgress, ar, REFERENCE_CAPABILITIES, config, 3)!;
writePack("pack_kg2_level3", kg2Third);

const packs = [
  ["pack_kg2_first (level 1)", kg2First.pack],
  ["pack_kg2_prefetch (level 2)", kg2Prefetch.pack],
  ["pack_kg2_level3 (level 3)", kg2Third.pack],
] as const;

const progLines = [
  "# 3-level progression (skill → normal level, options)",
  "",
  "| Pack | Skill | Normal level | Options (max in pack) | Slots |",
  "| --- | --- | ---: | ---: | ---: |",
];
for (const [label, pack] of packs) {
  for (const [skill, info] of skillSummary(pack)) {
    progLines.push(`| ${label} | ${skill} | ${info.level} | ${info.options || "—"} | ${info.count} |`);
  }
}
progLines.push("");
progLines.push("Prefetch uses `applySlotCompleted` (F1 streak). GROUP1.SOUND max exercise level = 3.");
fs.writeFileSync(path.join(OUT, "progression_3levels.md"), progLines.join("\n") + "\n");

fs.writeFileSync(
  path.join(OUT, "packs_meta.json"),
  JSON.stringify(
    {
      generated_at: new Date().toISOString(),
      content_version: ar.manifest.version,
      capabilities: "REFERENCE (5 mechanics) / PHASE1 for en",
      seeds: {
        pack_kg2_first: 1,
        pack_kg2_prefetch: 2,
        pack_kg2_level3: 3,
        pack_kg1_first: 1,
        pack_en_kg2_first: 1,
        pack_kg2_after_group1: 12345,
      },
      after_group1_new_skills: afterG1.trace.summary.new_skills,
      after_group1_logs: afterG1.trace.summary.logs,
    },
    null,
    2,
  ) + "\n",
);

fs.writeFileSync(
  path.join(OUT, "README.md"),
  `# Phase 1 verification (review #3)

ar_kg_demo **v0.2.0** — F1 streak levels, N1 \`max_new_skills_hard=2\`, N2 answer rotation.

| Artifact | Notes |
| --- | --- |
| \`pack_kg2_first\` | New kg2 child, seed 1 |
| \`pack_kg2_prefetch\` | After level 1 first-try via \`applySlotCompleted\` |
| \`pack_kg2_level3\` | Third planned level in the progression chain |
| \`pack_kg2_after_group1\` | Review #3 repro: GROUP1 mastered, light 30, seed 12345 |
| \`pack_kg1_first\` / \`pack_en_kg2_first\` | Other cold starts |
| \`progression_3levels.md\` | Skill / normal level / options across 3 packs |
| \`*.plan_trace.json\` / \`*.slots.md\` | Per-pack planner trace + slot table |

See \`pnpm-test.txt\` for the full suite (39 tests).
`,
);

console.log("Wrote verify/phase1 packs.");
console.log("after_group1 new_skills:", afterG1.trace.summary.new_skills);
console.log("prefetch GROUP1 level:", snap.skills["AR.LETTER.GROUP1.SOUND"]?.level);
