import type { Exercise, Face, Item, LevelDef, LoadedPackage, Skill } from "../contracts/content.js";
import type { ItemRef, Prompt, ResolvedTask } from "../contracts/wire.js";
import { generate } from "../generators/registry.js";
import type { GenResult } from "../generators/types.js";
import { mulberry32 } from "../rng.js";

export interface BuildInput {
  pkg: LoadedPackage;
  exercise: Exercise;
  level: number;
  seed: number;
  taskId: string;
  mechanic?: string;
  altMechanics?: string[];
  avoidKeys?: Set<string>;
  answerUsage?: Map<string, number>;
  banAnswers?: Set<string>;
}

export interface BuildOk {
  ok: true;
  task: Omit<ResolvedTask, "mechanic" | "alt_mechanics"> & {
    mechanic: string;
    alt_mechanics: string[];
  };
  referenced: string[];
  targetId: string;
}

export type BuildResult = BuildOk | { ok: false; error: { code: "cannot_fill"; message: string } };

function levelDef(exercise: Exercise, level: number): LevelDef | undefined {
  const exact = exercise.levels.find((l) => l.level === level);
  if (exact) return exact;
  const sorted = [...exercise.levels].sort((a, b) => a.level - b.level);
  if (sorted.length === 0) return undefined;
  if (level <= sorted[0]!.level) return sorted[0];
  return sorted[sorted.length - 1];
}

function audioId(item: Item, kind: "name" | "sound"): string | undefined {
  return kind === "name" ? item.audio?.name : item.audio?.sound;
}

function resolvePrompt(
  exercise: Exercise,
  target: Item,
  countItem: Item | undefined,
  genShow: ItemRef[],
): Prompt {
  let seq = exercise.prompt.sequence;
  if (!seq && exercise.prompt.by_gender) {
    const g = target.gender === "f" ? "f" : "m";
    seq = exercise.prompt.by_gender[g] ?? exercise.prompt.by_gender.m;
  }
  seq = seq ?? [];
  const audio: string[] = [];
  const show: ItemRef[] = [...genShow];
  for (const token of seq) {
    if (token === "$target.audio.name") {
      const id = audioId(target, "name");
      if (id) audio.push(id);
      continue;
    }
    if (token === "$target.audio.sound") {
      const id = audioId(target, "sound");
      if (id) audio.push(id);
      continue;
    }
    if (token === "$count.audio.name") {
      const id = countItem ? audioId(countItem, "name") : audioId(target, "name");
      if (id) audio.push(id);
      continue;
    }
    if (token.startsWith("$target.")) {
      const face = token.slice("$target.".length) as Face;
      show.push({ item: target.id, face });
      continue;
    }
    if (token.startsWith("$")) continue;
    audio.push(token);
  }
  return { audio, show };
}

export function buildTask(input: BuildInput): BuildResult {
  const skill = input.pkg.skills.get(input.exercise.skill);
  if (!skill) return { ok: false, error: { code: "cannot_fill", message: `${input.exercise.id}: skill missing` } };
  const lv = levelDef(input.exercise, input.level);
  if (!lv) return { ok: false, error: { code: "cannot_fill", message: `${input.exercise.id}: no levels` } };
  const rand = mulberry32(input.seed >>> 0);
  const genCtx = {
    pkg: input.pkg,
    exercise: input.exercise,
    skill,
    level: lv,
    stage: skill.stage,
    seed: input.seed,
    rand,
    ...(input.avoidKeys ? { avoidKeys: input.avoidKeys } : {}),
    ...(input.answerUsage ? { answerUsage: input.answerUsage } : {}),
    ...(input.banAnswers ? { banAnswers: input.banAnswers } : {}),
  };
  const gen: GenResult = generate(genCtx);
  if (!gen.ok) return gen;
  const prompt = resolvePrompt(input.exercise, gen.target, gen.countItem, gen.show);
  const referenced = new Set(gen.referenced);
  referenced.add(gen.target.id);
  if (gen.countItem) referenced.add(gen.countItem.id);
  for (const s of prompt.show) {
    referenced.add(s.item);
    if (s.object) referenced.add(s.object);
  }
  const task: BuildOk["task"] = {
    task_id: input.taskId,
    exercise_id: input.exercise.id,
    skill: input.exercise.skill,
    level: lv.level,
    schema: input.exercise.schema,
    mechanic: input.mechanic ?? "",
    alt_mechanics: input.altMechanics ?? [],
    hint: lv.hint,
    timer_s: lv.timer_s ?? null,
    prompt,
    task: gen.body,
  };
  return { ok: true, task, referenced: [...referenced], targetId: gen.target.id };
}

export function maxLevel(exercise: Exercise): number {
  return exercise.levels.reduce((m, l) => Math.max(m, l.level), 1);
}

export function skillMaxLevel(pkg: LoadedPackage, skill: string): number {
  const exs = pkg.exercisesBySkill.get(skill) ?? [];
  return exs.reduce((m, e) => Math.max(m, maxLevel(e)), 1);
}
