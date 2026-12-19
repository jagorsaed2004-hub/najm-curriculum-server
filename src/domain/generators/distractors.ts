import type { DistractorBand, Item } from "../contracts/content.js";
import { pickN, shuffle } from "../rng.js";
import { sameGroup } from "./types.js";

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
 * Draw `need` distractors. Prefer the requested band; if the band is short,
 * fill from the remaining legal pool (far). Never include `exclude` ids.
 * For `near`, do not widen — caller decides whether a short near pool is fatal.
 */
export function drawDistractors(
  legal: Item[],
  target: Item,
  need: number,
  band: DistractorBand,
  rand: () => number,
  nearPred?: (cand: Item) => boolean,
  widen = true,
): Item[] | null {
  const preferred = filterBand(legal, target, band, nearPred);
  const chosen: Item[] = [];
  const used = new Set<string>();
  const take = (src: Item[]) => {
    for (const it of shuffle(src, rand)) {
      if (chosen.length >= need) break;
      if (used.has(it.id)) continue;
      used.add(it.id);
      chosen.push(it);
    }
  };
  take(preferred);
  if (chosen.length < need && widen && band !== "far") {
    take(legal);
  }
  if (chosen.length < need && widen && band === "near") {
    take(legal);
  }
  return chosen.length >= need ? chosen.slice(0, need) : chosen.length >= need ? chosen : preferred.length >= need ? pickN(preferred, need, rand) : null;
}

export function drawStrict(
  legal: Item[],
  need: number,
  rand: () => number,
): Item[] | null {
  if (legal.length < need) return null;
  return pickN(legal, need, rand);
}
