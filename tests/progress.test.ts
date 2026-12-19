import { describe, expect, it } from "vitest";
import { applySlotCompleted, emptySnapshot, skillMaxExerciseLevel } from "../src/domain/progress/apply.js";
import { loadDemo } from "./helpers.js";

const SKILL = "AR.LETTER.GROUP1.SOUND";
const TZ = "Africa/Cairo";

describe("acceptance 18 — F1 first-try streak level-up", () => {
  it("8 first-try slots → levels 1,1,2,2,2,3,3,3 (not 1,1,2,3,4,5,6,7)", () => {
    const pkg = loadDemo("ar_kg_demo");
    let snap = emptySnapshot();
    const levels: number[] = [];
    for (let i = 0; i < 8; i++) {
      snap = applySlotCompleted(snap, pkg, SKILL, true, 0, `2026-12-19T10:0${i}:00Z`, TZ);
      levels.push(snap.skills[SKILL]!.level);
    }
    expect(levels).toEqual([1, 1, 2, 2, 2, 3, 3, 3]);
    expect(snap.skills[SKILL]!.firstTryStreak).toBe(2);
  });
});

describe("acceptance 19 — F1 errors demote + clamp + prefetch path", () => {
  it("≥2 errors → −1 and streak reset; clamp to [1, maxL]", () => {
    const pkg = loadDemo("ar_kg_demo");
    const maxL = skillMaxExerciseLevel(pkg, SKILL);
    expect(maxL).toBe(3);

    let snap = emptySnapshot();
    for (let i = 0; i < 8; i++) {
      snap = applySlotCompleted(snap, pkg, SKILL, true, 0, `2026-12-19T10:0${i}:00Z`, TZ);
    }
    expect(snap.skills[SKILL]!.level).toBe(3);

    const afterErrors: number[] = [];
    for (let i = 0; i < 3; i++) {
      snap = applySlotCompleted(snap, pkg, SKILL, false, 2, `2026-12-19T11:0${i}:00Z`, TZ);
      afterErrors.push(snap.skills[SKILL]!.level);
      expect(snap.skills[SKILL]!.firstTryStreak).toBe(0);
    }
    expect(afterErrors).toEqual([2, 1, 1]);

    // Many first-tries cannot exceed max exercise level.
    snap = emptySnapshot();
    for (let i = 0; i < 40; i++) {
      snap = applySlotCompleted(snap, pkg, SKILL, true, 0, `2026-12-20T12:${String(i).padStart(2, "0")}:00Z`, TZ);
    }
    expect(snap.skills[SKILL]!.level).toBe(maxL);
  });

  it("prefetch simulation: one full level of first-try stays at maxL (not unbounded)", () => {
    const pkg = loadDemo("ar_kg_demo");
    const maxL = skillMaxExerciseLevel(pkg, SKILL);
    let snap = emptySnapshot();
    // Simulate prefetch after a 24-slot GROUP1 level (same function as play.ts).
    for (let i = 0; i < 24; i++) {
      snap = applySlotCompleted(snap, pkg, SKILL, true, 0, `2026-12-19T14:${String(i).padStart(2, "0")}:00Z`, TZ);
    }
    expect(snap.skills[SKILL]!.level).toBe(maxL);
    expect(snap.skills[SKILL]!.level).toBeLessThanOrEqual(maxL);
  });
});
