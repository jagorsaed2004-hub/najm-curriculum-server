import type { DistractorBand, Item } from "../contracts/content.js";
import { pickN, shuffle } from "../rng.js";
import { sameGroup } from "./types.js";

const WIDEN: Record<DistractorBand, DistractorBand[]> = {
  near: ["near", "mid", "far"],
  mid: ["mid", "far"],
  far: ["far"],
};

export function filterBand(
  pool: Item[],
  target: Item,
  band: DistractorBand,
  nearPred?: (cand: Item) => boolean,
): Item[] {
  if (band === "near") {
    if (nearPred) return pool.filter(nearPred);
    const similar = new Set(target.similar ?? []);
    return pool.filter((c) => similar.has(c.id));
  }
  if (band === "mid") return pool.filter((c) => sameGroup(c, target));
  return pool.slice();
}

/**
 * Constitution v1.1: fill from the requested band, then widen one step at a time
 * (near → mid → far). `legal` must already enforce the safety rules; widening
 * never adds items outside that pool. Returns null if still short.
 */
export function drawDistractors(
  legal: Item[],
  target: Item,
  need: number,
  band: DistractorBand,
  rand: () => number,
  nearPred?: (cand: Item) => boolean,
): Item[] | null {
  if (need <= 0) return [];
  const chosen: Item[] = [];
  const used = new Set<string>();
  for (const step of WIDEN[band]) {
    if (chosen.length >= need) break;
    const bucket = filterBand(legal, target, step, nearPred);
    for (const it of shuffle(bucket, rand)) {
      if (chosen.length >= need) break;
      if (used.has(it.id)) continue;
      used.add(it.id);
      chosen.push(it);
    }
  }
  return chosen.length >= need ? chosen : null;
}

export function drawStrict(legal: Item[], need: number, rand: () => number): Item[] | null {
  if (need <= 0) return [];
  if (legal.length < need) return null;
  return pickN(legal, need, rand);
}
