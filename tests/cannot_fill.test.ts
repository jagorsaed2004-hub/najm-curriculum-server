import { describe, expect, it } from "vitest";
import { lettersAtPosition, wordLetters } from "../src/domain/contracts/content.js";
import { buildTask } from "../src/domain/tasks/builder.js";
import { loadDemo } from "./helpers.js";

describe("cannot_fill without relaxing safety rules", () => {
  it("returns cannot_fill when near distractors cannot be filled without breaking letter safety", () => {
    const ar = loadDemo("ar_kg_demo");
    const base = ar.exercises.get("ex.ar.ba.initial.select.01")!;
    // Demand more near distractors than legal non-ب words that start with ت ث ن ي at this stage.
    const exercise = {
      ...base,
      levels: [{ level: 1, options: 20, distractors: "near" as const, hint: "after_1_error" as const }],
    };
    const built = buildTask({
      pkg: ar,
      exercise,
      level: 1,
      seed: 1,
      taskId: "cannot-fill",
    });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.error.code).toBe("cannot_fill");

    // Spot-check that a normal fill still never relaxes safety.
    const ok = buildTask({
      pkg: ar,
      exercise: base,
      level: 1,
      seed: 1,
      taskId: "ok",
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    for (const opt of (ok.task.task as { options: { item: string }[] }).options) {
      if ((ok.task.task as { answer: string[] }).answer.includes(opt.item)) continue;
      const w = ar.items.get(opt.item)!;
      expect(lettersAtPosition(w, "initial").has("ar.letter.ba")).toBe(false);
      expect(wordLetters(w).includes("ar.letter.ba")).toBe(false);
    }
  });
});
