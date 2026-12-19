import { SCREEN, type LoadedPackage, type SchemaName, type Stage } from "../contracts/content.js";
import type { Capabilities, ItemRef, LevelPack, ResolvedTask } from "../contracts/wire.js";
import { itemsOnScreen } from "../tasks/screen.js";

export interface PackIssue {
  path: string;
  message: string;
}

export interface PackValidateOptions {
  stage?: Stage;
  capabilities?: Capabilities;
  pkg?: LoadedPackage;
  /** Planner output must carry light.expected_gain (Contract 1.1); hand-built examples may omit it. */
  requireExpectedGain?: boolean;
}

const PHASES = new Set(["warmup", "core", "practice", "review", "boss"]);
const SCHEMAS = new Set<SchemaName>([
  "select",
  "pair",
  "classify",
  "order",
  "quantity",
  "trace",
  "complete",
  "create",
]);

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Collect every ItemRef id (and quantity `object`) reachable from a task. */
export function collectReferencedItemIds(task: ResolvedTask): Set<string> {
  const ids = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const x of node) visit(x);
      return;
    }
    if (!isObj(node)) return;
    if (typeof node["item"] === "string" && typeof node["face"] === "string") {
      ids.add(node["item"]);
      if (typeof node["object"] === "string") ids.add(node["object"]);
    }
    for (const v of Object.values(node)) visit(v);
  };
  visit(task.prompt?.show ?? []);
  visit(task.task);
  return ids;
}

function checkBody(task: ResolvedTask, path: string, issues: PackIssue[]): void {
  const body = task.task as unknown;
  if (!isObj(body)) {
    issues.push({ path, message: "task body missing" });
    return;
  }
  if (!SCHEMAS.has(task.schema)) {
    issues.push({ path, message: `unknown schema ${task.schema}` });
    return;
  }
  if (task.schema === "select") {
    const options = body["options"];
    const answer = body["answer"];
    if (!Array.isArray(options) || options.length < 2) issues.push({ path, message: "select needs options" });
    if (!Array.isArray(answer) || answer.length < 1) issues.push({ path, message: "select needs answer" });
    const ids = new Set((options as ItemRef[] | undefined)?.map((o) => o.item) ?? []);
    const wrong = ((options as ItemRef[]) ?? []).filter((o) => !(answer as string[]).includes(o.item));
    if (wrong.length < 1) issues.push({ path, message: "select needs a wrong option" });
    for (const a of (answer as string[]) ?? []) {
      if (!ids.has(a)) issues.push({ path, message: `answer ${a} not in options` });
    }
  } else if (task.schema === "pair") {
    const pairs = body["pairs"];
    const extra = body["extra_b"];
    if (!Array.isArray(pairs) || pairs.length < 1) issues.push({ path, message: "pair needs pairs" });
    if (!Array.isArray(extra)) issues.push({ path, message: "pair needs extra_b" });
    const aIds = ((pairs as { a: ItemRef }[]) ?? []).map((p) => p.a?.item);
    const bIds = ((pairs as { b: ItemRef }[]) ?? []).map((p) => p.b?.item);
    if (new Set(aIds).size !== aIds.length) issues.push({ path, message: "pair a sides not distinct" });
    if (new Set(bIds).size !== bIds.length) issues.push({ path, message: "pair b sides not distinct" });
    if (aIds.length > 0 && new Set(aIds).size === 1 && aIds.length > 1) {
      issues.push({ path, message: "pair a sides all the same" });
    }
  } else if (task.schema === "classify") {
    const bins = body["bins"];
    const items = body["items"];
    if (!Array.isArray(bins) || bins.length < 2 || bins.length > 3) issues.push({ path, message: "classify needs 2–3 bins" });
    if (!Array.isArray(items)) issues.push({ path, message: "classify needs items" });
    const binIds = new Set(((bins as { id: string }[]) ?? []).map((b) => b.id));
    const used = new Set<string>();
    for (const it of (items as { bin: string }[]) ?? []) {
      if (!binIds.has(it.bin)) issues.push({ path, message: `unknown bin ${it.bin}` });
      used.add(it.bin);
    }
    for (const id of binIds) if (!used.has(id)) issues.push({ path, message: `bin ${id} has no items` });
  } else if (task.schema === "order") {
    if (!Array.isArray(body["items"]) || !Array.isArray(body["correct_order"])) {
      issues.push({ path, message: "order body incomplete" });
    }
    if (body["dir"] !== "rtl" && body["dir"] !== "ltr") issues.push({ path, message: "order dir invalid" });
  } else if (task.schema === "quantity") {
    if (typeof body["target"] !== "number" || typeof body["max"] !== "number" || !isObj(body["object"])) {
      issues.push({ path, message: "quantity body incomplete" });
    }
  } else if (task.schema === "trace") {
    if (!isObj(body["target"])) issues.push({ path, message: "trace target missing" });
  } else if (task.schema === "complete") {
    if (!Array.isArray(body["sequence"]) || !Array.isArray(body["options"]) || typeof body["answer"] !== "string") {
      issues.push({ path, message: "complete body incomplete" });
    } else {
      const ids = new Set((body["options"] as ItemRef[]).map((o) => o.item));
      if (!ids.has(body["answer"] as string)) issues.push({ path, message: "complete answer not in options" });
    }
  } else if (task.schema === "create") {
    if (typeof body["theme"] !== "string") issues.push({ path, message: "create theme missing" });
  }
}

function checkTask(task: ResolvedTask, path: string, opts: PackValidateOptions, issues: PackIssue[]): void {
  if (!task || typeof task !== "object") {
    issues.push({ path, message: "task missing" });
    return;
  }
  for (const k of ["task_id", "exercise_id", "skill", "level", "schema", "mechanic", "hint", "prompt", "task"] as const) {
    if ((task as unknown as Record<string, unknown>)[k] === undefined) {
      issues.push({ path, message: `missing ${k}` });
    }
  }
  if (!Array.isArray(task.alt_mechanics)) issues.push({ path, message: "alt_mechanics missing" });
  if (!task.prompt || !Array.isArray(task.prompt.audio)) issues.push({ path, message: "prompt.audio missing" });
  checkBody(task, path, issues);
  if (opts.capabilities) {
    const mech = opts.capabilities.mechanics.find((m) => m.id === task.mechanic);
    if (!mech) issues.push({ path, message: `mechanic ${task.mechanic} not in capabilities` });
    else {
      if (mech.schema !== task.schema) issues.push({ path, message: `mechanic ${task.mechanic} schema mismatch` });
      const n = itemsOnScreen(task.schema, task.task);
      if (n > mech.max_items) issues.push({ path, message: `${n} items > mechanic max ${mech.max_items}` });
      if (opts.stage) {
        const order = { prek: 0, kg1: 1, kg2: 2 };
        if (order[mech.min_stage] > order[opts.stage]) {
          issues.push({ path, message: `mechanic ${task.mechanic} min_stage ${mech.min_stage} > ${opts.stage}` });
        }
      }
    }
    for (const alt of task.alt_mechanics ?? []) {
      if (!opts.capabilities.mechanics.some((m) => m.id === alt)) {
        issues.push({ path, message: `alt mechanic ${alt} not in capabilities` });
      }
    }
  }
  if (opts.stage) {
    const n = itemsOnScreen(task.schema, task.task);
    if (n > SCREEN[opts.stage]) issues.push({ path, message: `${n} items on screen > ${SCREEN[opts.stage]} for ${opts.stage}` });
  }
}

export function validatePack(raw: unknown, opts: PackValidateOptions = {}): PackIssue[] {
  const issues: PackIssue[] = [];
  if (!isObj(raw)) return [{ path: "", message: "pack is not an object" }];
  const pack = raw as unknown as LevelPack & { _example?: unknown };
  for (const k of [
    "pack_id",
    "child_id",
    "planet_id",
    "level_index",
    "created_at",
    "expires_at",
    "content",
    "lang",
    "dir",
    "numeral_system",
    "session_policy",
    "light",
    "items",
    "assets",
    "slots",
    "rewards",
    "story_beats",
  ]) {
    if (raw[k] === undefined) issues.push({ path: k, message: `missing ${k}` });
  }
  if (!Array.isArray(pack.slots)) {
    issues.push({ path: "slots", message: "slots must be an array" });
    return issues;
  }
  const light = raw["light"];
  if (isObj(light)) {
    const before = light["planet_before"];
    const max = light["max_gain"];
    const expected = light["expected_gain"];
    if (typeof before !== "number" || before < 0) issues.push({ path: "light.planet_before", message: "planet_before must be a number ≥ 0" });
    if (typeof max !== "number" || max < 0) issues.push({ path: "light.max_gain", message: "max_gain must be a number ≥ 0" });
    // Contract 1.1: optional; when present 0 ≤ expected_gain ≤ max_gain.
    if (expected !== undefined) {
      if (typeof expected !== "number" || expected < 0) {
        issues.push({ path: "light.expected_gain", message: "expected_gain must be a number ≥ 0" });
      } else if (typeof max === "number" && expected > max) {
        issues.push({ path: "light.expected_gain", message: `expected_gain ${expected} > max_gain ${max}` });
      }
    } else if (opts.requireExpectedGain) {
      issues.push({ path: "light.expected_gain", message: "missing expected_gain (Contract 1.1)" });
    }
  }
  const isExample = raw["_example"] !== undefined;
  if (!isExample && (pack.slots.length < 20 || pack.slots.length > 30)) {
    issues.push({ path: "slots", message: `slot count ${pack.slots.length} not in 20–30` });
  }

  const referenced = new Set<string>();
  const promptAudio = new Set<string>();

  pack.slots.forEach((slot, i) => {
    const sp = `slots[${i}]`;
    if (!PHASES.has(slot.phase)) issues.push({ path: sp, message: `bad phase ${slot.phase}` });
    if (!slot.variants) {
      issues.push({ path: sp, message: "variants missing" });
      return;
    }
    for (const name of ["easier", "normal", "harder"] as const) {
      const task = slot.variants[name];
      const tp = `${sp}.${name}`;
      checkTask(task, tp, opts, issues);
      if (!task) continue;
      for (const id of collectReferencedItemIds(task)) referenced.add(id);
      for (const a of task.prompt?.audio ?? []) promptAudio.add(a);
    }
  });

  const items = pack.items ?? {};
  for (const id of referenced) {
    if (!(id in items)) issues.push({ path: "items", message: `referenced item ${id} missing from items` });
  }
  for (const id of Object.keys(items)) {
    if (!referenced.has(id)) issues.push({ path: "items", message: `item ${id} is not referenced` });
  }

  const assetIds = new Set((pack.assets ?? []).map((a) => a.id));
  const need = new Set<string>(promptAudio);
  for (const fb of [
    "aud.fb.correct_1",
    "aud.fb.correct_2",
    "aud.fb.correct_3",
    "aud.fb.try_again_1",
    "aud.fb.try_again_2",
    "aud.fb.hint",
  ]) {
    need.add(fb);
  }
  for (const [id, item] of Object.entries(items)) {
    if (!isObj(item)) continue;
    const audio = item["audio"];
    if (isObj(audio)) {
      if (typeof audio["name"] === "string") need.add(audio["name"]);
      if (typeof audio["sound"] === "string") need.add(audio["sound"]);
    }
    if (typeof item["image"] === "string") need.add(item["image"]);
    void id;
  }
  for (const id of need) {
    if (!assetIds.has(id)) issues.push({ path: "assets", message: `asset ${id} missing` });
  }
  for (const a of pack.assets ?? []) {
    if (a.url === null) {
      if (a.sha256 !== null || a.bytes !== 0) {
        issues.push({ path: "assets", message: `${a.id}: placeholder must have sha256 null and bytes 0` });
      }
    }
    if (a.kind === "audio" && opts.pkg) {
      const row = opts.pkg.audio.get(a.id);
      if (row && a.text !== undefined && a.text !== row.text) {
        issues.push({ path: "assets", message: `${a.id}: text mismatch` });
      }
    }
  }
  return issues;
}

export function packIsValid(raw: unknown, opts?: PackValidateOptions): boolean {
  return validatePack(raw, opts).length === 0;
}
