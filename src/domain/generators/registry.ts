import {
  isAmbiguous,
  lettersAtPosition,
  numberValue,
  stageAtMost,
  wordLetters,
  type Face,
  type Item,
  type LetterPosition,
} from "../contracts/content.js";
import type { ItemRef } from "../contracts/wire.js";
import { pickN, shuffle } from "../rng.js";
import { drawDistractors, drawStrict, filterBand } from "./distractors.js";
import {
  bandOf,
  collectIds,
  fail,
  pickTarget,
  ref,
  type GenContext,
  type GenResult,
} from "./types.js";

function params(ctx: GenContext): Record<string, unknown> {
  return ctx.exercise.generator.params ?? {};
}

function itemOf(ctx: GenContext, id: string): Item | undefined {
  return ctx.pkg.items.get(id);
}

function wordPool(ctx: GenContext): Item[] {
  const p = params(ctx);
  const raw = p["word_pool"];
  let list: Item[];
  if (raw === "all" || raw === undefined) {
    list = [...ctx.pkg.items.values()].filter((i) => i.type === "word");
  } else if (Array.isArray(raw)) {
    list = raw.map((id) => itemOf(ctx, String(id))).filter((i): i is Item => !!i);
  } else {
    list = [];
  }
  return list.filter(
    (w) =>
      !isAmbiguous(w) &&
      stageAtMost(w.stage_min, ctx.skill.stage) &&
      w.type === "word",
  );
}

function positionFace(position: LetterPosition): Face {
  if (position === "initial") return "glyph.initial";
  if (position === "medial") return "glyph.medial";
  return "glyph.final";
}

function mayContainTarget(ctx: GenContext): boolean {
  return ctx.skill.stage === "kg2" && ctx.level.level >= 3;
}

function letterPoolDistractors(
  ctx: GenContext,
  pool: Item[],
  letterId: string,
  position: LetterPosition,
): Item[] {
  return pool.filter((w) => {
    if (lettersAtPosition(w, position).has(letterId)) return false;
    if (!mayContainTarget(ctx) && wordLetters(w).includes(letterId)) return false;
    return true;
  });
}

function nearLetterWord(letter: Item, position: LetterPosition): (w: Item) => boolean {
  const similar = new Set(letter.similar ?? []);
  return (w) => {
    for (const id of lettersAtPosition(w, position)) if (similar.has(id)) return true;
    return false;
  };
}

function sameTypePool(ctx: GenContext, target: Item, exclude: Set<string>): Item[] {
  return [...ctx.pkg.items.values()].filter(
    (it) =>
      it.type === target.type &&
      it.id !== target.id &&
      !exclude.has(it.id) &&
      !isAmbiguous(it) &&
      stageAtMost(it.stage_min, ctx.skill.stage),
  );
}

function listenIdentify(ctx: GenContext): GenResult {
  const ids = (params(ctx)["items"] as string[]) ?? [];
  const promptFace = String(params(ctx)["prompt_face"] ?? "audio.name") as Face;
  const optionFace = String(params(ctx)["option_face"] ?? "glyph") as Face;
  const candidates = ids.map((id) => itemOf(ctx, id)).filter((i): i is Item => !!i && !isAmbiguous(i));
  const target = pickTarget(candidates, ctx.rand, ctx.avoidKeys);
  if (!target) return fail(`${ctx.exercise.id}: no listen_identify target`);
  const need = (ctx.level.options ?? 2) - 1;
  const legal = sameTypePool(ctx, target, new Set([target.id]));
  const band = bandOf(ctx);
  let drawn = drawDistractors(legal, target, need, band, ctx.rand, undefined, band !== "near");
  if (!drawn || drawn.length < need) {
    drawn = drawStrict(legal, need, ctx.rand);
  }
  if (!drawn || drawn.length < need) return fail(`${ctx.exercise.id}: not enough listen_identify distractors`);
  const options = shuffle([target, ...drawn], ctx.rand).map((it) => ref(it.id, optionFace));
  return {
    ok: true,
    target,
    body: { options, answer: [target.id] },
    show: promptFace.startsWith("audio.") ? [] : [ref(target.id, promptFace)],
    referenced: collectIds(options),
  };
}

function letterAtPosition(ctx: GenContext): GenResult {
  const letters = ((params(ctx)["letters"] as string[]) ?? [])
    .map((id) => itemOf(ctx, id))
    .filter((i): i is Item => !!i);
  const position = (params(ctx)["position"] as LetterPosition) ?? "initial";
  const pool = wordPool(ctx);
  if (letters.length === 0) return fail(`${ctx.exercise.id}: no letters`);

  if (ctx.exercise.schema === "select") {
    const letter = pickTarget(letters, ctx.rand, ctx.avoidKeys);
    if (!letter) return fail(`${ctx.exercise.id}: no letter target`);
    const correct = pool.filter((w) => lettersAtPosition(w, position).has(letter.id));
    const answerWord = pickTarget(correct, ctx.rand, ctx.avoidKeys, (w) => `${letter.id}:${w.id}`);
    if (!answerWord) return fail(`${ctx.exercise.id}: no word with ${letter.id} at ${position}`);
    const need = (ctx.level.options ?? 2) - 1;
    const legal = letterPoolDistractors(ctx, pool, letter.id, position).filter((w) => w.id !== answerWord.id);
    const band = bandOf(ctx);
    let drawn: Item[] | null;
    if (band === "near") {
      const near = legal.filter(nearLetterWord(letter, position));
      drawn = drawStrict(near, need, ctx.rand);
      if (!drawn) drawn = drawStrict(legal, need, ctx.rand);
    } else {
      drawn = drawDistractors(legal, answerWord, need, band, ctx.rand, undefined, true);
      if (!drawn || drawn.length < need) drawn = drawStrict(legal, need, ctx.rand);
    }
    if (!drawn || drawn.length < need) return fail(`${ctx.exercise.id}: not enough letter distractors`);
    const optionFace: Face = "image";
    const options = shuffle([answerWord, ...drawn], ctx.rand).map((w) => ref(w.id, optionFace));
    return {
      ok: true,
      target: letter,
      body: { options, answer: [answerWord.id] },
      show: [],
      referenced: [letter.id, ...collectIds(options)],
    };
  }

  // pair
  const nPairs = ctx.level.pairs ?? 2;
  if (letters.length < nPairs) return fail(`${ctx.exercise.id}: pairs > distinct letters`);
  const chosenLetters = pickN(letters, nPairs, ctx.rand);
  const usedWords = new Set<string>();
  const pairs: { a: ItemRef; b: ItemRef }[] = [];
  const aFace = positionFace(position);
  for (const letter of chosenLetters) {
    const correct = pool.filter((w) => lettersAtPosition(w, position).has(letter.id) && !usedWords.has(w.id));
    const word = pickTarget(correct, ctx.rand, ctx.avoidKeys);
    if (!word) return fail(`${ctx.exercise.id}: cannot pair ${letter.id}`);
    usedWords.add(word.id);
    pairs.push({ a: ref(letter.id, aFace), b: ref(word.id, "image") });
  }
  const extraN = ctx.level.extra_b ?? 0;
  const extra_b: ItemRef[] = [];
  if (extraN > 0) {
    const paired = new Set(chosenLetters.map((l) => l.id));
    let legal = pool.filter((w) => {
      if (usedWords.has(w.id)) return false;
      for (const lid of paired) {
        if (lettersAtPosition(w, position).has(lid)) return false;
        if (!mayContainTarget(ctx) && wordLetters(w).includes(lid)) return false;
      }
      return true;
    });
    const band = bandOf(ctx);
    if (band === "near") {
      const near = legal.filter((w) => chosenLetters.some((L) => nearLetterWord(L, position)(w)));
      if (near.length >= extraN) legal = near;
    }
    const drawn = drawStrict(legal, extraN, ctx.rand);
    if (!drawn) return fail(`${ctx.exercise.id}: not enough extra_b`);
    for (const w of drawn) extra_b.push(ref(w.id, "image"));
  }
  const referenced = [
    ...chosenLetters.map((l) => l.id),
    ...pairs.map((p) => p.b.item),
    ...extra_b.map((r) => r.item),
  ];
  return {
    ok: true,
    target: chosenLetters[0]!,
    body: { pairs, extra_b },
    show: [],
    referenced,
  };
}

function sameItemFaces(ctx: GenContext): GenResult {
  const ids = (params(ctx)["items"] as string[]) ?? [];
  const faceA = String(params(ctx)["face_a"] ?? "upper") as Face;
  const faceB = String(params(ctx)["face_b"] ?? "lower") as Face;
  const items = ids.map((id) => itemOf(ctx, id)).filter((i): i is Item => !!i && !isAmbiguous(i));
  if (items.length === 0) return fail(`${ctx.exercise.id}: no same_item_faces items`);

  if (ctx.exercise.schema === "select") {
    const target = pickTarget(items, ctx.rand, ctx.avoidKeys);
    if (!target) return fail(`${ctx.exercise.id}: no target`);
    const need = (ctx.level.options ?? 2) - 1;
    const legal = items.filter((i) => i.id !== target.id);
    const band = bandOf(ctx);
    let drawn = drawDistractors(legal, target, need, band, ctx.rand, undefined, band !== "near");
    if (!drawn || drawn.length < need) drawn = drawStrict(legal, need, ctx.rand);
    if (!drawn || drawn.length < need) return fail(`${ctx.exercise.id}: not enough face distractors`);
    const options = shuffle([target, ...drawn], ctx.rand).map((it) => ref(it.id, faceB));
    return {
      ok: true,
      target,
      body: { options, answer: [target.id] },
      show: [ref(target.id, faceA)],
      referenced: collectIds([...options, ref(target.id, faceA)]),
    };
  }

  const nPairs = ctx.level.pairs ?? 2;
  if (items.length < nPairs) return fail(`${ctx.exercise.id}: pairs > items`);
  const chosen = pickN(items, nPairs, ctx.rand);
  const pairs = chosen.map((it) => ({ a: ref(it.id, faceA), b: ref(it.id, faceB) }));
  const extraN = ctx.level.extra_b ?? 0;
  const extra_b: ItemRef[] = [];
  if (extraN > 0) {
    const rest = items.filter((it) => !chosen.some((c) => c.id === it.id));
    const band = bandOf(ctx);
    let pool = rest;
    if (band === "near") {
      const nearIds = new Set(chosen.flatMap((c) => c.similar ?? []));
      const near = rest.filter((it) => nearIds.has(it.id) || chosen.some((c) => (it.similar ?? []).includes(c.id)));
      if (near.length >= extraN) pool = near;
    }
    const drawn = drawStrict(pool.length >= extraN ? pool : rest, extraN, ctx.rand);
    if (!drawn) return fail(`${ctx.exercise.id}: not enough extra_b faces`);
    for (const it of drawn) extra_b.push(ref(it.id, faceB));
  }
  return {
    ok: true,
    target: chosen[0]!,
    body: { pairs, extra_b },
    show: [],
    referenced: [...chosen.map((c) => c.id), ...extra_b.map((r) => r.item)],
  };
}

function numbersInRange(ctx: GenContext): Item[] {
  const range = (params(ctx)["range"] as [number, number]) ?? [1, 5];
  const out: Item[] = [];
  for (let n = range[0]; n <= range[1]; n++) {
    const it = itemOf(ctx, `num.${n}`);
    if (it) out.push(it);
  }
  return out;
}

function objectPool(ctx: GenContext): Item[] {
  const ids = (params(ctx)["object_pool"] as string[]) ?? [];
  return ids.map((id) => itemOf(ctx, id)).filter((i): i is Item => !!i && !!i.image);
}

function numeralQuantity(ctx: GenContext): GenResult {
  const nums = numbersInRange(ctx);
  const objects = objectPool(ctx);
  if (nums.length === 0 || objects.length === 0) return fail(`${ctx.exercise.id}: numeral_quantity pool empty`);
  const obj = pickTarget(objects, ctx.rand, ctx.avoidKeys) ?? objects[0]!;

  if (ctx.exercise.schema === "select") {
    const target = pickTarget(nums, ctx.rand, ctx.avoidKeys);
    if (!target) return fail(`${ctx.exercise.id}: no number`);
    const need = (ctx.level.options ?? 2) - 1;
    const legal = nums.filter((n) => n.id !== target.id);
    const drawn = drawStrict(legal, need, ctx.rand);
    if (!drawn) return fail(`${ctx.exercise.id}: not enough numbers`);
    const options = shuffle([target, ...drawn], ctx.rand).map((n) =>
      ref(n.id, "quantity", obj.id),
    );
    return {
      ok: true,
      target,
      body: { options, answer: [target.id] },
      show: [ref(target.id, "numeral")],
      referenced: collectIds(options),
    };
  }

  const nPairs = ctx.level.pairs ?? 2;
  if (nums.length < nPairs) return fail(`${ctx.exercise.id}: pairs > numbers in range`);
  const chosen = pickN(nums, nPairs, ctx.rand);
  const pairs = chosen.map((n) => ({
    a: ref(n.id, "numeral"),
    b: ref(n.id, "quantity", obj.id),
  }));
  const extraN = ctx.level.extra_b ?? 0;
  const extra_b: ItemRef[] = [];
  if (extraN > 0) {
    const rest = nums.filter((n) => !chosen.some((c) => c.id === n.id));
    const drawn = drawStrict(rest, extraN, ctx.rand);
    if (!drawn) return fail(`${ctx.exercise.id}: not enough extra quantities`);
    for (const n of drawn) extra_b.push(ref(n.id, "quantity", obj.id));
  }
  return {
    ok: true,
    target: chosen[0]!,
    body: { pairs, extra_b },
    show: [],
    referenced: collectIds([
      ...pairs.flatMap((p) => [p.a, p.b]),
      ...extra_b,
    ]),
  };
}

function countTo(ctx: GenContext): GenResult {
  const range = (params(ctx)["range"] as [number, number]) ?? [1, 5];
  const objects = objectPool(ctx);
  if (objects.length === 0) return fail(`${ctx.exercise.id}: object_pool empty`);
  const cap = Math.min(range[1], ctx.level.target_max ?? range[1]);
  const lo = range[0];
  if (cap < lo) return fail(`${ctx.exercise.id}: empty count range`);
  const values: number[] = [];
  for (let n = lo; n <= cap; n++) values.push(n);
  const avoid = ctx.avoidKeys;
  let n = values[Math.floor(ctx.rand() * values.length)]!;
  if (avoid) {
    const fresh = values.filter((v) => !avoid.has(`count:${v}`));
    if (fresh.length > 0) n = fresh[Math.floor(ctx.rand() * fresh.length)]!;
  }
  const countItem = itemOf(ctx, `num.${n}`);
  if (!countItem) return fail(`${ctx.exercise.id}: num.${n} missing`);
  const obj = pickTarget(objects, ctx.rand, ctx.avoidKeys) ?? objects[0]!;
  const max = ctx.level.target_max ?? cap;
  return {
    ok: true,
    target: countItem,
    countItem,
    body: { target: n, object: ref(obj.id, "image"), max },
    show: [],
    referenced: [countItem.id, obj.id],
  };
}

function categoryMembership(ctx: GenContext): GenResult {
  const cats = (params(ctx)["categories"] as string[]) ?? [];
  const poolIds = params(ctx)["item_pool"];
  let pool: Item[];
  if (poolIds === "all" || poolIds === undefined) {
    pool = [...ctx.pkg.items.values()].filter((i) => !isAmbiguous(i) && stageAtMost(i.stage_min, ctx.skill.stage));
  } else {
    pool = ((poolIds as string[]) ?? []).map((id) => itemOf(ctx, id)).filter((i): i is Item => !!i && !isAmbiguous(i));
  }
  const tagged = (cat: string) => pool.filter((i) => (i.tags ?? []).includes(cat) || i.attrs["category"] === cat);

  if (ctx.exercise.schema === "select") {
    const cat = cats[Math.floor(ctx.rand() * Math.max(cats.length, 1))] ?? "";
    const members = tagged(cat);
    const target = pickTarget(members, ctx.rand, ctx.avoidKeys);
    if (!target) return fail(`${ctx.exercise.id}: no category member`);
    const need = (ctx.level.options ?? 2) - 1;
    const legal = pool.filter((i) => i.id !== target.id && !(i.tags ?? []).includes(cat) && i.attrs["category"] !== cat);
    const drawn = drawStrict(legal, need, ctx.rand);
    if (!drawn) return fail(`${ctx.exercise.id}: not enough category distractors`);
    const face: Face = target.image ? "image" : "text";
    const options = shuffle([target, ...drawn], ctx.rand).map((it) => ref(it.id, it.image ? "image" : face));
    return {
      ok: true,
      target,
      body: { options, answer: [target.id] },
      show: [],
      referenced: collectIds(options),
    };
  }

  const useCats = cats.slice(0, 3);
  if (useCats.length < 2) return fail(`${ctx.exercise.id}: classify needs 2–3 categories`);
  const bins = useCats.map((c, i) => {
    const labelItem = tagged(c)[0];
    return { id: `b${i + 1}`, label: ref(labelItem?.id ?? tagged(c)[0]?.id ?? "", labelItem?.image ? "image" : "text"), cat: c };
  });
  if (bins.some((b) => !b.label.item)) return fail(`${ctx.exercise.id}: bin label missing`);
  const count = ctx.level.count ?? Math.max(useCats.length, 3);
  const items: { ref: ItemRef; bin: string }[] = [];
  const used = new Set<string>();
  for (const bin of bins) {
    const cand = tagged(bin.cat).filter((i) => !used.has(i.id));
    const it = pickTarget(cand, ctx.rand);
    if (!it) return fail(`${ctx.exercise.id}: bin ${bin.id} empty`);
    used.add(it.id);
    items.push({ ref: ref(it.id, it.image ? "image" : "text"), bin: bin.id });
  }
  while (items.length < count) {
    const bin = bins[items.length % bins.length]!;
    const cand = tagged(bin.cat).filter((i) => !used.has(i.id));
    const it = pickTarget(cand, ctx.rand);
    if (!it) break;
    used.add(it.id);
    items.push({ ref: ref(it.id, it.image ? "image" : "text"), bin: bin.id });
  }
  return {
    ok: true,
    target: itemOf(ctx, items[0]!.ref.item)!,
    body: { bins: bins.map(({ id, label }) => ({ id, label })), items: shuffle(items, ctx.rand) },
    show: [],
    referenced: [...bins.map((b) => b.label.item), ...items.map((i) => i.ref.item)],
  };
}

function oddOneOut(ctx: GenContext): GenResult {
  const cat = String(params(ctx)["category"] ?? "");
  const poolIds = params(ctx)["item_pool"];
  let pool: Item[];
  if (poolIds === "all" || poolIds === undefined) {
    pool = [...ctx.pkg.items.values()].filter((i) => !isAmbiguous(i) && stageAtMost(i.stage_min, ctx.skill.stage) && i.image);
  } else {
    pool = ((poolIds as string[]) ?? []).map((id) => itemOf(ctx, id)).filter((i): i is Item => !!i);
  }
  const inCat = pool.filter((i) => (i.tags ?? []).includes(cat) || i.attrs["category"] === cat);
  const outCat = pool.filter((i) => !((i.tags ?? []).includes(cat) || i.attrs["category"] === cat));
  if (inCat.length < 3 || outCat.length < 1) return fail(`${ctx.exercise.id}: odd_one_out pool short`);
  const three = pickN(inCat, 3, ctx.rand);
  const odd = pickTarget(outCat, ctx.rand, ctx.avoidKeys)!;
  const options = shuffle([...three, odd], ctx.rand).map((it) => ref(it.id, "image"));
  return {
    ok: true,
    target: odd,
    body: { options, answer: [odd.id] },
    show: [],
    referenced: collectIds(options),
  };
}

function sequenceGen(ctx: GenContext): GenResult {
  const series = String(params(ctx)["series"] ?? "numbers");
  const face = String(params(ctx)["face"] ?? "numeral") as Face;
  const count = ctx.level.count ?? 3;
  let ordered: Item[] = [];
  if (series === "numbers") {
    const range = (params(ctx)["range"] as [number, number]) ?? [1, 5];
    const span = range[1] - range[0] + 1;
    if (count > span) return fail(`${ctx.exercise.id}: count > range`);
    const startMax = range[1] - count + 1;
    const start = range[0] + Math.floor(ctx.rand() * (startMax - range[0] + 1));
    for (let n = start; n < start + count; n++) {
      const it = itemOf(ctx, `num.${n}`);
      if (!it) return fail(`${ctx.exercise.id}: num.${n} missing`);
      ordered.push(it);
    }
  } else if (series === "items" || series === "alphabet") {
    const ids = (params(ctx)["items"] as string[]) ?? [];
    const all = ids.map((id) => itemOf(ctx, id)).filter((i): i is Item => !!i);
    if (all.length < count) return fail(`${ctx.exercise.id}: sequence items short`);
    const start = Math.floor(ctx.rand() * (all.length - count + 1));
    ordered = all.slice(start, start + count);
  } else {
    return fail(`${ctx.exercise.id}: unknown series`);
  }
  const dir = ctx.pkg.manifest.lang === "en" ? "ltr" : "rtl";
  const items = shuffle(ordered, ctx.rand).map((it) => ref(it.id, face));
  return {
    ok: true,
    target: ordered[0]!,
    body: { items, correct_order: ordered.map((i) => i.id), dir },
    show: [],
    referenced: ordered.map((i) => i.id),
  };
}

function patternGen(ctx: GenContext): GenResult {
  const units = ((params(ctx)["units"] as string[]) ?? []).map((id) => itemOf(ctx, id)).filter((i): i is Item => !!i);
  const repeats = Number(params(ctx)["repeats"] ?? 2);
  if (units.length < 2) return fail(`${ctx.exercise.id}: pattern units short`);
  const seqItems: Item[] = [];
  for (let r = 0; r < repeats; r++) seqItems.push(...units);
  const answerItem = seqItems[seqItems.length - 1]!;
  const face: Face = answerItem.image ? "image" : answerItem.type === "letter" ? "glyph" : "text";
  const sequence: (ItemRef | null)[] = seqItems.map((it, idx) =>
    idx === seqItems.length - 1 ? null : ref(it.id, it.image ? "image" : face),
  );
  const need = (ctx.level.options ?? 2) - 1;
  const legal = [...ctx.pkg.items.values()].filter(
    (i) => i.type === answerItem.type && i.id !== answerItem.id && !isAmbiguous(i),
  );
  const drawn = drawStrict(legal, need, ctx.rand);
  if (!drawn) return fail(`${ctx.exercise.id}: pattern distractors short`);
  const options = shuffle([answerItem, ...drawn], ctx.rand).map((it) => ref(it.id, it.image ? "image" : face));
  return {
    ok: true,
    target: answerItem,
    body: { sequence, options, answer: answerItem.id },
    show: [],
    referenced: [...seqItems.map((i) => i.id), ...collectIds(options)],
  };
}

function missingLetter(ctx: GenContext): GenResult {
  const pool = wordPool(ctx);
  const position = (params(ctx)["position"] as LetterPosition) ?? "initial";
  const word = pickTarget(pool, ctx.rand, ctx.avoidKeys);
  if (!word) return fail(`${ctx.exercise.id}: no missing_letter word`);
  const lets = wordLetters(word);
  if (lets.length === 0) return fail(`${ctx.exercise.id}: word has no letters`);
  let gap = 0;
  if (position === "final") gap = lets.length - 1;
  else if (position === "medial") gap = Math.min(1, lets.length - 1);
  const answerId = lets[gap]!;
  const answer = itemOf(ctx, answerId);
  if (!answer) return fail(`${ctx.exercise.id}: letter ${answerId} missing`);
  const sequence: (ItemRef | null)[] = lets.map((id, idx) => (idx === gap ? null : ref(id, "glyph")));
  const need = (ctx.level.options ?? 2) - 1;
  const legal = [...ctx.pkg.items.values()].filter(
    (i) => i.type === "letter" && i.id !== answerId && !isAmbiguous(i) && stageAtMost(i.stage_min, ctx.skill.stage),
  );
  const band = bandOf(ctx);
  let drawn: Item[] | null;
  if (band === "near") {
    const similar = new Set(answer.similar ?? []);
    const near = legal.filter((l) => similar.has(l.id));
    drawn = near.length >= need ? drawStrict(near, need, ctx.rand) : drawStrict(legal, need, ctx.rand);
  } else {
    drawn = drawDistractors(legal, answer, need, band, ctx.rand, undefined, true);
    if (!drawn || drawn.length < need) drawn = drawStrict(legal, need, ctx.rand);
  }
  if (!drawn || drawn.length < need) return fail(`${ctx.exercise.id}: missing_letter distractors short`);
  const options = shuffle([answer, ...drawn], ctx.rand).map((it) => ref(it.id, "glyph"));
  return {
    ok: true,
    target: word,
    body: { sequence, options, answer: answerId },
    show: word.image ? [ref(word.id, "image")] : [],
    referenced: [word.id, ...lets, ...collectIds(options)],
  };
}

function traceGlyph(ctx: GenContext): GenResult {
  const ids = (params(ctx)["items"] as string[]) ?? [];
  const face = String(params(ctx)["face"] ?? "glyph") as Face;
  const items = ids.map((id) => itemOf(ctx, id)).filter((i): i is Item => !!i);
  const target = pickTarget(items, ctx.rand, ctx.avoidKeys);
  if (!target) return fail(`${ctx.exercise.id}: no trace target`);
  return {
    ok: true,
    target,
    body: {
      target: ref(target.id, face),
      tolerance: ctx.level.tolerance ?? "wide",
      guides: ctx.level.guides ?? "dotted",
    },
    show: [],
    referenced: [target.id],
  };
}

function freeDraw(ctx: GenContext): GenResult {
  const theme = String(params(ctx)["theme"] ?? "free");
  const any = [...ctx.pkg.items.values()][0];
  if (!any) return fail(`${ctx.exercise.id}: empty package`);
  return {
    ok: true,
    target: any,
    body: { theme },
    show: [],
    referenced: [],
  };
}

const TABLE: Record<string, (ctx: GenContext) => GenResult> = {
  listen_identify: listenIdentify,
  letter_at_position: letterAtPosition,
  same_item_faces: sameItemFaces,
  numeral_quantity: numeralQuantity,
  count_to: countTo,
  category_membership: categoryMembership,
  odd_one_out: oddOneOut,
  sequence: sequenceGen,
  pattern: patternGen,
  missing_letter: missingLetter,
  trace_glyph: traceGlyph,
  free_draw: freeDraw,
};

export function generate(ctx: GenContext): GenResult {
  const fn = TABLE[ctx.exercise.generator.name];
  if (!fn) return fail(`${ctx.exercise.id}: unknown generator ${ctx.exercise.generator.name}`);
  return fn(ctx);
}

export { filterBand, numberValue };
