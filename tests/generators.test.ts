import { describe, expect, it } from "vitest";
import { lettersAtPosition, wordLetters } from "../src/domain/contracts/content.js";
import type { PairBody, SelectBody } from "../src/domain/contracts/wire.js";
import { buildTask } from "../src/domain/tasks/builder.js";
import { loadDemo } from "./helpers.js";

const SEEDS = 200;

describe("acceptance 2 — generators", () => {
  const ar = loadDemo("ar_kg_demo");
  const en = loadDemo("en_case_demo");
  const baSelect = ar.exercises.get("ex.ar.ba.initial.select.01")!;

  it("letter_at_position(ba, initial) obeys distractor rules across 200 seeds", () => {
    const ba = "ar.letter.ba";
    const nearStarts = new Set(["ar.letter.ta", "ar.letter.tha", "ar.letter.nun", "ar.letter.ya"]);
    for (const level of [1, 2, 3]) {
      for (let seed = 1; seed <= SEEDS; seed++) {
        const built = buildTask({
          pkg: ar,
          exercise: baSelect,
          level,
          seed,
          taskId: `t-${level}-${seed}`,
        });
        expect(built.ok, built.ok ? "" : built.error.message).toBe(true);
        if (!built.ok) continue;
        const body = built.task.task as SelectBody;
        const answer = body.answer[0]!;
        const answerWord = ar.items.get(answer)!;
        expect(lettersAtPosition(answerWord, "initial").has(ba)).toBe(true);
        for (const opt of body.options) {
          expect(opt.item).not.toBe("ar.word.qetta");
          if (opt.item === answer) continue;
          const w = ar.items.get(opt.item)!;
          expect(lettersAtPosition(w, "initial").has(ba)).toBe(false);
          if (level < 3) expect(wordLetters(w).includes(ba)).toBe(false);
          if (level === 3) {
            const start = [...lettersAtPosition(w, "initial")][0]!;
            expect(nearStarts.has(start)).toBe(true);
          }
        }
      }
    }
  });

  it("same_item_faces(upper, lower) pairs each item with itself", () => {
    const ex = en.exercises.get("ex.en.case.pair.01")!;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const built = buildTask({ pkg: en, exercise: ex, level: 2, seed, taskId: `p-${seed}` });
      expect(built.ok).toBe(true);
      if (!built.ok) continue;
      const body = built.task.task as PairBody;
      const aIds = body.pairs.map((p) => p.a.item);
      expect(new Set(aIds).size).toBe(aIds.length);
      for (const p of body.pairs) {
        expect(p.a.item).toBe(p.b.item);
        expect(p.a.face).toBe("upper");
        expect(p.b.face).toBe("lower");
      }
    }
  });

  it("is deterministic for the same exercise, level and seed", () => {
    const a = buildTask({ pkg: ar, exercise: baSelect, level: 2, seed: 42, taskId: "same" });
    const b = buildTask({ pkg: ar, exercise: baSelect, level: 2, seed: 42, taskId: "same" });
    expect(a).toEqual(b);
    const c = buildTask({ pkg: en, exercise: en.exercises.get("ex.en.case.select.01")!, level: 3, seed: 7, taskId: "x" });
    const d = buildTask({ pkg: en, exercise: en.exercises.get("ex.en.case.select.01")!, level: 3, seed: 7, taskId: "x" });
    expect(c).toEqual(d);
  });
});
