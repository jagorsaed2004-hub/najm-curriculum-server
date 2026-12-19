import type {
  DistractorBand,
  Exercise,
  Face,
  Item,
  LetterPosition,
  LevelDef,
  LoadedPackage,
  Skill,
  Stage,
} from "../contracts/content.js";
import type { ItemRef, Prompt, TaskBody } from "../contracts/wire.js";

export interface GenError {
  code: "cannot_fill";
  message: string;
}

export interface GenOk {
  ok: true;
  /** Item used to resolve $target.* placeholders. */
  target: Item;
  /** For quantity: the number item whose name is spoken. */
  countItem?: Item;
  body: TaskBody;
  /** Extra prompt.show entries the generator wants (e.g. word image). */
  show: ItemRef[];
  referenced: string[];
}

export type GenResult = GenOk | { ok: false; error: GenError };

export interface GenContext {
  pkg: LoadedPackage;
  exercise: Exercise;
  skill: Skill;
  level: LevelDef;
  stage: Stage;
  seed: number;
  rand: () => number;
  /** Prefer targets whose key is not in this set (planner variety). */
  avoidKeys?: Set<string>;
  /** Per-answer usage counts in this level (N2 — least-used preference). */
  answerUsage?: Map<string, number>;
  /** Ban these answer item IDs for this slot (consecutive repeat). */
  banAnswers?: Set<string>;
}

export function fail(message: string): GenResult {
  return { ok: false, error: { code: "cannot_fill", message } };
}

export function ref(item: string, face: Face, object?: string): ItemRef {
  return object ? { item, face, object } : { item, face };
}

export function faceForPrompt(face: string): Face {
  return face as Face;
}

export function eligibleItems(ctx: GenContext, pred: (it: Item) => boolean): Item[] {
  const out: Item[] = [];
  for (const it of ctx.pkg.items.values()) {
    if ((it.flags ?? []).includes("ambiguous")) continue;
    if (stageIndexSafe(it.stage_min) > stageIndexSafe(ctx.stage) && stageIndexSafe(it.stage_min) > stageIndexSafe(ctx.skill.stage)) {
      continue;
    }
    if (stageIndexSafe(it.stage_min) > stageIndexSafe(ctx.skill.stage)) continue;
    if (pred(it)) out.push(it);
  }
  return out;
}

function stageIndexSafe(s: Stage): number {
  return s === "prek" ? 0 : s === "kg1" ? 1 : 2;
}

export function bandOf(ctx: GenContext): DistractorBand {
  return ctx.level.distractors ?? "far";
}

export function sameGroup(a: Item, b: Item): boolean {
  const ac = typeof a.attrs["category"] === "string" ? (a.attrs["category"] as string) : undefined;
  const bc = typeof b.attrs["category"] === "string" ? (b.attrs["category"] as string) : undefined;
  if (ac && bc && ac === bc) return true;
  const at = new Set(a.tags ?? []);
  for (const t of b.tags ?? []) if (at.has(t)) return true;
  return false;
}

export function pickTarget<T extends { id: string }>(
  candidates: T[],
  rand: () => number,
  avoid?: Set<string>,
  keyOf: (c: T) => string = (c) => c.id,
  usage?: Map<string, number>,
): T | undefined {
  if (candidates.length === 0) return undefined;
  let pool = candidates;
  if (avoid && avoid.size > 0) {
    const fresh = candidates.filter((c) => !avoid.has(keyOf(c)));
    if (fresh.length > 0) pool = fresh;
  }
  if (usage && pool.length > 0) {
    // Prefer least-used keys; ties broken by seed (rand among the least).
    let minU = Infinity;
    for (const c of pool) minU = Math.min(minU, usage.get(keyOf(c)) ?? 0);
    const least = pool.filter((c) => (usage.get(keyOf(c)) ?? 0) === minU);
    return least[Math.floor(rand() * least.length)];
  }
  return pool[Math.floor(rand() * pool.length)];
}

/**
 * N2 answer pick: hard-ban consecutive answer when pool ≥ 2; prefer least-used.
 * Soft avoidKeys still apply when provided.
 */
export function pickAnswer<T extends { id: string }>(
  candidates: T[],
  ctx: Pick<GenContext, "rand" | "answerUsage" | "banAnswers" | "avoidKeys">,
  keyOf: (c: T) => string = (c) => c.id,
  softAvoid?: Set<string>,
): T | undefined {
  if (candidates.length === 0) return undefined;
  let pool = candidates;
  if (ctx.banAnswers && ctx.banAnswers.size > 0 && candidates.length >= 2) {
    const fresh = candidates.filter((c) => !ctx.banAnswers!.has(keyOf(c)));
    if (fresh.length > 0) pool = fresh;
  }
  const avoid = softAvoid ?? ctx.avoidKeys;
  return pickTarget(pool, ctx.rand, avoid, keyOf, ctx.answerUsage);
}

export function collectIds(refs: Array<ItemRef | null | undefined>): string[] {
  const ids = new Set<string>();
  for (const r of refs) {
    if (!r) continue;
    ids.add(r.item);
    if (r.object) ids.add(r.object);
  }
  return [...ids];
}

export type { Prompt, LetterPosition };
