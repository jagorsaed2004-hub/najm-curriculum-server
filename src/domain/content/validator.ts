/**
 * Port of tools/validate_reference.py — keep the same messages.
 */
import {
  DIST,
  GEN_SCHEMAS,
  HINT,
  LIMITS,
  PREFIX,
  SCREEN,
  STAGES,
  type Exercise,
  type GeneratorName,
  type Item,
  type PackageFiles,
  type SchemaName,
  type Skill,
  type Stage,
  lettersAtPosition,
  letterGlyph,
  stageIndex,
} from "../contracts/content.js";
import { REFERENCE_MECHANICS } from "../contracts/referenceMechanics.js";
import type { MechanicCapability } from "../contracts/wire.js";
import { indexPackage } from "./loader.js";
import { buildTask } from "../tasks/builder.js";

export interface ValidationResult {
  ok: boolean;
  summary: string;
  errors: string[];
  warnings: string[];
}

function playableSchemasFor(
  mechanics: MechanicCapability[],
  skillStage: Stage,
  schemas: Set<string>,
): Set<string> {
  const out = new Set<string>();
  for (const m of mechanics) {
    if (!schemas.has(m.schema)) continue;
    if (stageIndex(m.min_stage) > stageIndex(skillStage)) continue;
    out.add(m.schema);
  }
  return out;
}

function referenceMechanicsForPlanet(
  mechanics: MechanicCapability[],
  planetSchemas: Set<string>,
  planetStage: Stage,
): Set<string> {
  const out = new Set<string>();
  for (const m of mechanics) {
    if (!planetSchemas.has(m.schema)) continue;
    if (stageIndex(m.min_stage) > stageIndex(planetStage)) continue;
    out.add(m.id);
  }
  return out;
}

function countIds(ids: string[]): Map<string, number> {
  const c = new Map<string, number>();
  for (const id of ids) c.set(id, (c.get(id) ?? 0) + 1);
  return c;
}

function pyRepr(s: string): string {
  return `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

export function validatePackage(files: PackageFiles): ValidationResult {
  const errs: string[] = [];
  const warns: string[] = [];
  const E = (m: string) => {
    errs.push(m);
  };
  const W = (m: string) => {
    warns.push(m);
  };

  const man = files.manifest;
  const skills = files.skills;
  const items = files.items;
  const exs = files.exercises;
  const pm = files.planets;
  const aud = files.audio;
  const img = files.images;

  for (const [k, c] of countIds(aud.map((a) => a.id))) {
    if (c > 1) E(`audio id duplicated: ${k}`);
  }
  for (const [k, c] of countIds(img.map((i) => i.id))) {
    if (c > 1) E(`image id duplicated: ${k}`);
  }

  const A = new Map(aud.map((a) => [a.id, a]));
  const IM = new Set(img.map((i) => i.id));
  const I = new Map(items.map((i) => [i.id, i]));
  const S = new Map(skills.map((s) => [s.code, s]));
  const usedAud = new Set<string>();
  const usedImg = new Set<string>();

  for (const it of items) {
    for (const v of Object.values(it.audio ?? {})) {
      if (!v) continue;
      usedAud.add(v);
      if (!A.has(v)) E(`${it.id}: audio ${v} missing from manifest`);
    }
    if ((it.type === "word" || it.type === "object" || it.type === "shape" || it.type === "color") && !it.image) {
      E(`${it.id}: image required`);
    }
    if (it.image) {
      usedImg.add(it.image);
      if (!IM.has(it.image)) E(`${it.id}: image ${it.image} missing`);
    }
    for (const s of it.similar ?? []) {
      if (!I.has(s)) E(`${it.id}: similar ${s} missing`);
    }
    if (it.type === "letter" && it.lang === "ar" && it.audio?.sound && !(it.flags ?? []).includes("tts_risky")) {
      E(`${it.id}: letter sound not flagged tts_risky`);
    }
    if (it.type === "word" && it.lang === "ar") {
      const t = String(it.attrs?.["text"] ?? "");
      if (t.startsWith("ال")) E(`${it.id}: starts with ال`);
      const lets = Array.isArray(it.attrs?.["letters"]) ? (it.attrs["letters"] as string[]) : [];
      for (const l of lets) {
        if (!I.has(l)) E(`${it.id}: letter ${l} missing`);
      }
      const spelled = lets.map((l) => (I.has(l) ? letterGlyph(I.get(l)!) : "")).join("");
      if (spelled !== t) E(`${it.id}: letters spell ${pyRepr(spelled)} not ${pyRepr(t)}`);
    }
  }

  const words = (): Item[] => items.filter((i) => i.type === "word" && !(i.flags ?? []).includes("ambiguous"));

  const bySkill = new Map<string, Set<string>>();

  for (const ex of exs) {
    const sk = S.get(ex.skill);
    if (!sk) {
      E(`${ex.id}: skill missing`);
      continue;
    }
    const st = sk.stage;
    const schemas = bySkill.get(ex.skill) ?? new Set<string>();
    schemas.add(ex.schema);
    bySkill.set(ex.skill, schemas);

    const g = ex.generator;
    const p = (g?.params ?? {}) as Record<string, unknown>;
    const supported = GEN_SCHEMAS[g.name as GeneratorName];
    if (!supported || !supported.includes(ex.schema as SchemaName)) {
      E(`${ex.id}: generator ${g.name} does not support ${ex.schema}`);
    }
    for (const key of ["items", "letters", "object_pool"] as const) {
      const arr = p[key];
      if (Array.isArray(arr)) {
        for (const x of arr) {
          if (typeof x === "string" && !I.has(x)) E(`${ex.id}: ${key} ref ${x} missing`);
        }
      }
    }
    if (Array.isArray(p["word_pool"])) {
      for (const x of p["word_pool"] as unknown[]) {
        if (typeof x === "string" && !I.has(x)) E(`${ex.id}: word_pool ref ${x} missing`);
      }
    }

    const seqs: string[][] = ex.prompt?.sequence
      ? [ex.prompt.sequence]
      : Object.values(ex.prompt?.by_gender ?? {});
    for (const sq of seqs) {
      for (const a of sq) {
        if (a.startsWith("$")) continue;
        usedAud.add(a);
        if (!A.has(a)) E(`${ex.id}: prompt audio ${a} missing`);
      }
      if ((st === "prek" || st === "kg1") && !sq.some((a) => !a.startsWith("$") || a.includes(".audio."))) {
        E(`${ex.id}: prompt not playable as audio`);
      }
    }

    if (seqs.some((sq) => sq.includes("$target.audio.sound"))) {
      const targets = (Array.isArray(p["items"]) ? p["items"] : Array.isArray(p["letters"]) ? p["letters"] : []) as string[];
      for (const t of targets) {
        const item = I.get(t);
        if (!item?.audio?.sound) E(`${ex.id}: ${t} has no audio.sound`);
      }
    }

    for (const lv of ex.levels ?? []) {
      for (const k of ["options", "pairs", "target_max"] as const) {
        if (lv[k] === undefined) continue;
        const [lo, hi] = LIMITS[k][st];
        const val = lv[k]!;
        if (!(lo <= val && val <= hi)) E(`${ex.id} L${lv.level}: ${k}=${val} outside ${lo}-${hi} for ${st}`);
      }
      if (lv.distractors && !DIST[st].includes(lv.distractors)) {
        E(`${ex.id} L${lv.level}: distractors ${lv.distractors} not allowed for ${st}`);
      }
      if (!HINT[st].includes(lv.hint)) E(`${ex.id} L${lv.level}: hint not allowed for ${st}`);
      if (lv.timer_s !== undefined && (st !== "kg2" || lv.timer_s < 15)) E(`${ex.id}: bad timer`);
      const nScreen = (lv.options ?? 0) + 2 * (lv.pairs ?? 0) + (lv.extra_b ?? 0) + (lv.count ?? 0);
      if (nScreen > SCREEN[st]) E(`${ex.id} L${lv.level}: ${nScreen} items on screen > ${SCREEN[st]}`);
    }

    if (g.name === "letter_at_position") {
      const poolAll =
        p["word_pool"] === "all"
          ? words()
          : ((p["word_pool"] as string[]) ?? []).map((w) => I.get(w)).filter((w): w is Item => !!w);
      const pool = poolAll.filter((w) => stageIndex(w.stage_min) <= stageIndex(st));
      const position = p["position"] as "initial" | "medial" | "final";
      const letters = (p["letters"] as string[]) ?? [];
      for (const L of letters) {
        const correct = pool.filter((w) => lettersAtPosition(w, position).has(L));
        if (correct.length === 0) E(`${ex.id}: no word with ${L} at ${position}`);
        for (const lv of ex.levels) {
          const lvl = lv.level;
          const clean = pool.filter((w) => {
            const lets = Array.isArray(w.attrs["letters"]) ? (w.attrs["letters"] as string[]) : [];
            return (
              !lettersAtPosition(w, position).has(L) &&
              (!lets.includes(L) || (st === "kg2" && lvl >= 3))
            );
          });
          if (ex.schema === "select") {
            const need = (lv.options ?? 0) - 1;
            if (clean.length < need) E(`${ex.id} L${lvl}: ${clean.length} distractors < ${need}`);
            if (lv.distractors === "near") {
              const similar = new Set(I.get(L)?.similar ?? []);
              const near = clean.filter((w) => {
                for (const x of lettersAtPosition(w, position)) if (similar.has(x)) return true;
                return false;
              });
              if (near.length === 0) E(`${ex.id} L${lvl}: no near distractor for ${L}`);
            }
          }
        }
      }
      if (ex.schema === "pair") {
        for (const lv of ex.levels) {
          if ((lv.pairs ?? 0) > letters.length) E(`${ex.id}: pairs > distinct letters (a's must be distinct)`);
        }
      }
    }

    if (g.name === "same_item_faces" && ex.schema === "pair") {
      const nItems = Array.isArray(p["items"]) ? (p["items"] as unknown[]).length : 0;
      for (const lv of ex.levels) {
        if ((lv.pairs ?? 0) > nItems) E(`${ex.id}: pairs > items`);
      }
    }

    if (g.name === "missing_letter") {
      const pool = (p["word_pool"] as string[]) ?? [];
      for (const w of pool) {
        if ((I.get(w)?.flags ?? []).includes("ambiguous")) E(`${ex.id}: ambiguous word ${w}`);
      }
    }

    if (g.name === "count_to" || g.name === "numeral_quantity") {
      const objectPool = (p["object_pool"] as string[]) ?? [];
      for (const o of objectPool) {
        if (!I.get(o)?.image) E(`${ex.id}: object ${o} has no image`);
      }
      const range = (p["range"] as [number, number]) ?? [0, -1];
      for (let n = range[0]; n <= range[1]; n++) {
        if (!I.has(`num.${n}`)) E(`${ex.id}: num.${n} missing`);
      }
    }

    if (g.name === "sequence" && p["series"] === "numbers") {
      const range = (p["range"] as [number, number]) ?? [0, -1];
      for (const lv of ex.levels) {
        if ((lv.count ?? 0) > range[1] - range[0] + 1) E(`${ex.id}: count > range`);
      }
    }
  }

  for (const [code, sk] of S) {
    if ((bySkill.get(code)?.size ?? 0) < 2) E(`${code}: needs >=2 exercises with different schemas`);
    if (PREFIX[code.split(".")[0] ?? ""] !== sk.domain) E(`${code}: domain mismatch`);
    for (const pr of sk.prereqs ?? []) {
      if (!S.has(pr)) E(`${code}: prereq ${pr} missing`);
    }
  }

  const planetOf = new Map<string, number>();
  pm.forEach((pl, i) => {
    let tot = 0;
    for (const c of pl.skills) {
      const sk = S.get(c);
      if (!sk) {
        E(`${pl.id}: skill ${c} missing`);
        continue;
      }
      planetOf.set(c, i);
      tot += sk.light;
    }
    if (tot < 100) E(`${pl.id}: light ${tot} < 100`);
  });

  for (const [c, sk] of S) {
    if (!planetOf.has(c)) E(`${c}: not on any planet`);
    for (const pr of sk.prereqs ?? []) {
      if (planetOf.has(pr) && planetOf.has(c) && planetOf.get(pr)! > planetOf.get(c)!) {
        E(`${c}: prereq on later planet`);
      }
    }
  }

  for (const a of A.keys()) {
    if (!usedAud.has(a) && !a.startsWith("aud.fb.")) E(`audio ${a} unused`);
  }
  for (const i of IM) {
    if (!usedImg.has(i)) E(`image ${i} unused`);
  }
  for (const f of ["correct_1", "correct_2", "correct_3", "try_again_1", "try_again_2", "hint"]) {
    if (!A.has(`aud.fb.${f}`)) E(`missing shared line aud.fb.${f}`);
  }

  // v1.1: report any exercise level the package cannot fill, after safety filters.
  if (errs.length === 0) {
    try {
      const pkg = indexPackage(files);
      for (const ex of exs) {
        if (!S.has(ex.skill)) continue;
        for (const lv of ex.levels ?? []) {
          const built = buildTask({
            pkg,
            exercise: ex,
            level: lv.level,
            seed: 1,
            taskId: "validate",
          });
          if (!built.ok) E(`${ex.id} L${lv.level}: cannot fill task`);
        }
      }
    } catch {
      E("cannot fill task");
    }
  }

  // Constitution A.11 — reference mechanics (config default = Unity Phase-1 five).
  const refMechs = REFERENCE_MECHANICS;
  for (const [code, sk] of S) {
    const schemas = bySkill.get(code) ?? new Set<string>();
    const playable = playableSchemasFor(refMechs, sk.stage, schemas);
    // Prefer a playable schema other than select when the subject allows — warning only.
    if (playable.size < 2) {
      W(
        `W_SKILL_ONE_PLAYABLE_SCHEMA: ${code} reaches ${playable.size} playable schema(s) under reference mechanics (${[...playable].join(",") || "none"})`,
      );
    }
  }
  for (const pl of pm) {
    const planetIdx = pm.findIndex((x) => x.id === pl.id);
    const entryCodes = pl.skills.filter((code) => {
      const sk = S.get(code);
      if (!sk) return false;
      const prereqs = sk.prereqs ?? [];
      if (prereqs.length === 0) return true;
      // Entry if every prereq sits only on an earlier planet (A.11).
      return prereqs.every((pr) => {
        const pi = planetOf.get(pr);
        return pi !== undefined && pi < planetIdx;
      });
    });
    const combined = new Set<string>();
    let entryStage: Stage = "prek";
    for (const code of entryCodes) {
      const sk = S.get(code)!;
      if (stageIndex(sk.stage) > stageIndex(entryStage)) entryStage = sk.stage;
      for (const s of playableSchemasFor(refMechs, sk.stage, bySkill.get(code) ?? new Set())) combined.add(s);
    }
    if (entryCodes.length > 0 && combined.size < 2) {
      E(`E_PLANET_ENTRY_VARIETY: ${pl.id} entry skills reach ${combined.size} playable schema(s) under reference mechanics`);
    }

    const planetSchemas = new Set<string>();
    let planetStage: Stage = "prek";
    for (const code of pl.skills) {
      const sk = S.get(code);
      if (!sk) continue;
      if (stageIndex(sk.stage) > stageIndex(planetStage)) planetStage = sk.stage;
      for (const s of bySkill.get(code) ?? []) planetSchemas.add(s);
    }
    const mechReach = referenceMechanicsForPlanet(refMechs, planetSchemas, planetStage);
    if (pl.skills.length > 0 && mechReach.size < 3) {
      W(`W_PLANET_MIX: ${pl.id} reaches ${mechReach.size} distinct reference mechanic(s) (${[...mechReach].join(",") || "none"})`);
    }
  }

  const summary = `${man.curriculum_id}: ${skills.length} skills, ${items.length} items, ${exs.length} exercises, ${aud.length} audio, ${img.length} images`;
  return { ok: errs.length === 0, summary, errors: errs, warnings: warns };
}

export function formatValidation(result: ValidationResult): string {
  const warnBlock = result.warnings.length ? `\nWARNINGS:\n${result.warnings.join("\n")}` : "";
  return result.ok
    ? `${result.summary}\nPASS${warnBlock}`
    : `${result.summary}\n${result.errors.join("\n")}${warnBlock}`;
}

/** Keep Skill/Stage imported for type-only consumers. */
export type { Skill, Stage, Exercise };
