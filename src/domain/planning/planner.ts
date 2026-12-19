import { SCREEN, stageIndex, type Exercise, type LoadedPackage, type Skill } from "../contracts/content.js";
import type { Capabilities, LevelPack, LevelSlot, ResolvedTask, SlotPhase } from "../contracts/wire.js";
import { hashSeed, mulberry32, shuffle } from "../rng.js";
import { buildTask, skillMaxLevel } from "../tasks/builder.js";
import { taskItemsOnScreen } from "../tasks/screen.js";
import { pickMechanic, schemaHasMechanic } from "./mechanics.js";
import { skillState, type ChildProgress, type PlannerChild } from "./progress.js";

export interface PlannerConfig {
  level_length: number;
  session_policy: { soft_minutes: number; hard_minutes: number };
  now?: Date;
}

export interface AssetLookup {
  (id: string, kind: "audio" | "image"): { url: string | null; sha256: string | null; bytes: number; text?: string };
}

const DEFAULT_ASSETS: AssetLookup = (_id, kind) =>
  kind === "audio"
    ? { url: null, sha256: null, bytes: 0, text: "" }
    : { url: null, sha256: null, bytes: 0 };

function clampLevel(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function prereqsMet(skill: Skill, progress: ChildProgress): boolean {
  return (skill.prereqs ?? []).every((p) => skillState(progress, p).mastered);
}

function skillReachable(skill: Skill, child: PlannerChild, progress: ChildProgress): boolean {
  return stageIndex(skill.stage) <= stageIndex(child.stage) && prereqsMet(skill, progress);
}

function currentPlanet(pkg: LoadedPackage, child: PlannerChild, progress: ChildProgress): string | null {
  for (const pl of pkg.planets) {
    const light = progress.planetLight[pl.id] ?? 0;
    if (light >= 100) continue;
    const available = pl.skills.some((code) => {
      const sk = pkg.skills.get(code);
      if (!sk) return false;
      return skillReachable(sk, child, progress) && !skillState(progress, code).mastered;
    });
    const anyReachable = pl.skills.some((code) => {
      const sk = pkg.skills.get(code);
      return !!sk && stageIndex(sk.stage) <= stageIndex(child.stage);
    });
    if (available || (light < 100 && anyReachable && pl.skills.some((c) => !skillState(progress, c).mastered && (() => {
      const sk = pkg.skills.get(c);
      return !!sk && skillReachable(sk, child, progress);
    })()))) {
      return pl.id;
    }
    // Planet still unlit but no playable unfinished skill at this stage → skip.
    if (light < 100 && !available) continue;
  }
  // If every planet is lit or skipped, stay on the last planet that has reachable skills.
  for (const pl of pkg.planets) {
    if (pl.skills.some((c) => {
      const sk = pkg.skills.get(c);
      return !!sk && stageIndex(sk.stage) <= stageIndex(child.stage);
    })) {
      if ((progress.planetLight[pl.id] ?? 0) < 100) return pl.id;
    }
  }
  return pkg.planets[0]?.id ?? null;
}

function playableExercises(
  pkg: LoadedPackage,
  skill: string,
  child: PlannerChild,
  caps: Capabilities,
): Exercise[] {
  const list = pkg.exercisesBySkill.get(skill) ?? [];
  return list.filter((ex) => schemaHasMechanic(caps, ex.schema, child.stage));
}

function onScreenFor(ex: Exercise, level: number): number {
  const lv = ex.levels.find((l) => l.level === level) ?? ex.levels[ex.levels.length - 1];
  if (!lv) return 1;
  if (ex.schema === "select" || ex.schema === "complete") return lv.options ?? 2;
  if (ex.schema === "pair") return 2 * (lv.pairs ?? 2) + (lv.extra_b ?? 0);
  if (ex.schema === "order" || ex.schema === "classify") return lv.count ?? 3;
  if (ex.schema === "quantity") return lv.target_max ?? 5;
  return 1;
}

function uuidFromSeed(seed: number, salt: string): string {
  const h = hashSeed([seed, salt]);
  const hex = (n: number, w: number) => (n >>> 0).toString(16).padStart(w, "0");
  const a = hashSeed([h, "a"]);
  const b = hashSeed([h, "b"]);
  const c = hashSeed([h, "c"]);
  const d = hashSeed([h, "d"]);
  return `${hex(a, 8)}-${hex(b, 4).slice(0, 4)}-4${hex(c, 4).slice(0, 3)}-8${hex(d, 4).slice(0, 3)}-${hex(a ^ b, 8)}${hex(c ^ d, 4)}`.slice(0, 36);
}

interface SlotPlan {
  phase: SlotPhase;
  skill: string;
}

function phasePlan(length: number, hasReview: boolean, hasWarmup: boolean): SlotPhase[] {
  const phases: SlotPhase[] = Array.from({ length }, () => "core");
  phases[length - 1] = "boss";
  const warm = hasWarmup ? Math.min(2, length - 1) : 0;
  for (let i = 0; i < warm; i++) phases[i] = "warmup";
  const bodyStart = warm;
  const bodyEnd = length - 1;
  const body = bodyEnd - bodyStart;
  const nPractice = Math.max(1, Math.round(body * 0.2));
  const nReview = hasReview ? Math.max(1, Math.round(body * 0.15)) : 0;
  let practiceLeft = nPractice;
  let reviewLeft = nReview;
  for (let i = bodyEnd - 1; i >= bodyStart; i--) {
    if (practiceLeft > 0 && (i - bodyStart) % 3 === 2) {
      phases[i] = "practice";
      practiceLeft--;
    }
  }
  for (let i = bodyStart; i < bodyEnd && reviewLeft > 0; i++) {
    if (phases[i] === "core" && (i - bodyStart) % 4 === 3) {
      phases[i] = "review";
      reviewLeft--;
    }
  }
  while (practiceLeft > 0) {
    const idx = phases.findIndex((p, i) => i >= bodyStart && i < bodyEnd && p === "core");
    if (idx < 0) break;
    phases[idx] = "practice";
    practiceLeft--;
  }
  while (reviewLeft > 0) {
    const idx = phases.findIndex((p, i) => i >= bodyStart && i < bodyEnd && p === "core");
    if (idx < 0) break;
    phases[idx] = "review";
    reviewLeft--;
  }
  return phases;
}

export function planLevel(
  child: PlannerChild,
  progress: ChildProgress,
  pkg: LoadedPackage,
  capabilities: Capabilities,
  config: PlannerConfig,
  seed: number,
  assets: AssetLookup = DEFAULT_ASSETS,
): LevelPack | null {
  const length = clampLevel(config.level_length || 24, 20, 30);
  const planetId = currentPlanet(pkg, child, progress);
  if (!planetId) return null;
  const planet = pkg.planets.find((p) => p.id === planetId);
  if (!planet) return null;

  const planetSkills = planet.skills
    .map((c) => pkg.skills.get(c))
    .filter((s): s is Skill => !!s && skillReachable(s, child, progress));

  const unfinished = planetSkills.filter((s) => !skillState(progress, s.code).mastered);
  const inProgress = unfinished.filter((s) => skillState(progress, s.code).attempts > 0 || skillState(progress, s.code).firstPractised);
  const fresh = unfinished.filter((s) => !inProgress.includes(s));
  const masteredHere = planetSkills.filter((s) => skillState(progress, s.code).mastered);
  const masteredAny = [...pkg.skills.values()].filter(
    (s) => skillState(progress, s.code).mastered && stageIndex(s.stage) <= stageIndex(child.stage),
  );

  const candidates = [...inProgress, ...fresh];
  if (candidates.length === 0 && masteredHere.length === 0) return null;

  const warmupPool = [
    ...masteredAny,
    ...planetSkills.filter((s) => {
      const st = skillState(progress, s.code);
      return !st.mastered && (st.attempts > 0 || st.firstPractised);
    }),
  ];
  const hasWarmup = warmupPool.length > 0 || candidates.length > 0;
  const hasReview = masteredAny.length > 0;
  const phases = phasePlan(length, hasReview, hasWarmup);

  const rand = mulberry32(seed >>> 0);
  const usedTargets = new Set<string>();
  const recentMechanics: string[] = [];
  const introduced = new Set<string>();
  const slots: LevelSlot[] = [];
  const referenced = new Set<string>();
  const skillsTouched = new Set<string>();

  const pickSkill = (phase: SlotPhase, slotIdx: number): Skill | null => {
    if (phase === "review" && masteredAny.length > 0) {
      const sorted = [...masteredAny].sort((a, b) => {
        const ta = skillState(progress, a.code).lastPractisedAt ?? "";
        const tb = skillState(progress, b.code).lastPractisedAt ?? "";
        return ta.localeCompare(tb);
      });
      return sorted[slotIdx % sorted.length]!;
    }
    if (phase === "warmup") {
      const pool = warmupPool.length > 0 ? warmupPool : candidates;
      return pool[slotIdx % pool.length] ?? null;
    }
    if (phase === "boss") {
      const pool = unfinished.length > 0 ? unfinished : candidates;
      return pool[0] ?? masteredHere[0] ?? null;
    }
    // core / practice: current skills, at most one brand-new skill this level
    const open = candidates.filter((s) => {
      const st = skillState(progress, s.code);
      const isNew = st.attempts === 0 && !st.firstPractised && !st.mastered;
      if (!isNew) return true;
      if (introduced.has(s.code)) return true;
      return introduced.size < 1;
    });
    const pool = open.length > 0 ? open : candidates;
    if (pool.length === 0) return masteredHere[0] ?? null;
    const sk = pool[slotIdx % pool.length]!;
    const st = skillState(progress, sk.code);
    if (st.attempts === 0 && !st.firstPractised) introduced.add(sk.code);
    return sk;
  };

  const pickExercise = (skill: Skill, phase: SlotPhase, slotIdx: number, avoidSchema?: string): Exercise | null => {
    const exs = playableExercises(pkg, skill.code, child, capabilities);
    if (exs.length === 0) return null;
    const rotated = shuffle(exs, mulberry32(hashSeed([seed, skill.code, slotIdx])));
    const diff = avoidSchema ? rotated.filter((e) => e.schema !== avoidSchema) : rotated;
    const pool = diff.length > 0 ? diff : rotated;
    if (phase === "practice") {
      return pool[slotIdx % pool.length]!;
    }
    if (phase === "boss") {
      return [...pool].sort((a, b) => skillMaxLevel(pkg, skill.code) - 0 || b.levels.length - a.levels.length)[0]!;
    }
    return pool[0]!;
  };

  let lastSchema: string | undefined;
  for (let i = 0; i < length; i++) {
    const phase = phases[i]!;
    let built: LevelSlot | null = null;
    const skillOrder: Skill[] = [];
    const primary = pickSkill(phase, i);
    if (primary) skillOrder.push(primary);
    for (const s of candidates) if (!skillOrder.includes(s)) skillOrder.push(s);
    for (const s of masteredAny) if (!skillOrder.includes(s)) skillOrder.push(s);

    for (const skill of skillOrder) {
      const exs = playableExercises(pkg, skill.code, child, capabilities);
      const ordered = [...exs];
      if (phase === "practice" && lastSchema) {
        ordered.sort((a, b) => Number(a.schema === lastSchema) - Number(b.schema === lastSchema));
      }
      for (const ex of ordered) {
        const base = skillState(progress, skill.code).level || 1;
        const maxL = Math.max(...ex.levels.map((l) => l.level));
        const normalL = phase === "warmup" ? clampLevel(base - 1, 1, maxL) : clampLevel(base, 1, maxL);
        const easierL = clampLevel(normalL - 1, 1, maxL);
        const harderL = phase === "boss" ? maxL : clampLevel(normalL + 1, 1, maxL);
        const screen = Math.max(onScreenFor(ex, easierL), onScreenFor(ex, normalL), onScreenFor(ex, harderL));
        if (screen > SCREEN[child.stage] && child.stage !== "kg2") {
          // still try; pack validator uses child stage. Skip if over stage screen.
        }
        if (screen > SCREEN[skill.stage] && screen > SCREEN[child.stage]) continue;
        const mech = pickMechanic(capabilities, ex.schema, child.stage, screen, recentMechanics);
        if (!mech) continue;

        const variants = {} as LevelSlot["variants"];
        let ok = true;
        const refs: string[] = [];
        const levels: Array<["easier" | "normal" | "harder", number, number]> = [
          ["easier", easierL, hashSeed([seed, i, "easier", ex.id])],
          ["normal", normalL, hashSeed([seed, i, "normal", ex.id])],
          ["harder", harderL, hashSeed([seed, i, "harder", ex.id])],
        ];
        for (const [name, lvl, vseed] of levels) {
          const builtTask = buildTask({
            pkg,
            exercise: ex,
            level: lvl,
            seed: vseed,
            taskId: uuidFromSeed(vseed, `${i}:${name}`),
            mechanic: mech.mechanic,
            altMechanics: mech.alt,
            avoidKeys: usedTargets,
          });
          if (!builtTask.ok) {
            ok = false;
            break;
          }
          const task = builtTask.task as ResolvedTask;
          const n = taskItemsOnScreen(task);
          if (n > SCREEN[child.stage]) {
            ok = false;
            break;
          }
          const mech2 = capabilities.mechanics.find((m) => m.id === mech.mechanic);
          if (mech2 && n > mech2.max_items) {
            ok = false;
            break;
          }
          variants[name] = task;
          refs.push(...builtTask.referenced);
          usedTargets.add(builtTask.targetId);
        }
        if (!ok) continue;
        for (const v of Object.values(variants)) {
          const add = (r?: { item?: string; object?: string } | null) => {
            if (!r?.item) return;
            referenced.add(r.item);
            if (r.object) referenced.add(r.object);
          };
          for (const s of v.prompt.show) add(s);
          const body = v.task as unknown as Record<string, unknown>;
          if (Array.isArray(body["options"])) for (const o of body["options"] as { item: string }[]) add(o);
          if (Array.isArray(body["pairs"])) {
            for (const p of body["pairs"] as { a: { item: string }; b: { item: string; object?: string } }[]) {
              add(p.a);
              add(p.b);
            }
          }
          if (Array.isArray(body["extra_b"])) for (const o of body["extra_b"] as { item: string; object?: string }[]) add(o);
          if (body["object"]) add(body["object"] as { item: string });
          if (body["target"] && typeof body["target"] === "object") add(body["target"] as { item: string });
          if (Array.isArray(body["items"])) {
            for (const o of body["items"] as Array<{ item?: string; ref?: { item: string } }>) add(o.ref ?? o);
          }
          if (Array.isArray(body["bins"])) for (const b of body["bins"] as { label: { item: string } }[]) add(b.label);
          if (Array.isArray(body["sequence"])) for (const s of body["sequence"] as Array<{ item: string } | null>) add(s);
        }
        void refs;
        skillsTouched.add(skill.code);
        recentMechanics.push(mech.mechanic);
        lastSchema = ex.schema;
        built = { slot: i + 1, phase, skill: skill.code, variants };
        break;
      }
      if (built) break;
    }
    if (!built) return null;
    slots.push(built);
  }

  const items: Record<string, unknown> = {};
  for (const id of referenced) {
    const it = pkg.items.get(id);
    if (it) items[id] = it;
  }

  const assetIds = new Map<string, "audio" | "image">();
  for (const slot of slots) {
    for (const v of Object.values(slot.variants)) {
      for (const a of v.prompt.audio) assetIds.set(a, "audio");
    }
  }
  for (const it of Object.values(items)) {
    const item = it as { audio?: { name?: string; sound?: string }; image?: string };
    if (item.audio?.name) assetIds.set(item.audio.name, "audio");
    if (item.audio?.sound) assetIds.set(item.audio.sound, "audio");
    if (item.image) assetIds.set(item.image, "image");
  }
  for (const fb of [
    "aud.fb.correct_1",
    "aud.fb.correct_2",
    "aud.fb.correct_3",
    "aud.fb.try_again_1",
    "aud.fb.try_again_2",
    "aud.fb.hint",
  ]) {
    assetIds.set(fb, "audio");
  }

  const packAssets = [...assetIds.entries()].map(([id, kind]) => {
    const looked = assets(id, kind);
    const row = kind === "audio" ? pkg.audio.get(id) : undefined;
    const entry: LevelPack["assets"][number] = {
      id,
      kind,
      url: looked.url,
      sha256: looked.sha256,
      bytes: looked.bytes,
    };
    if (kind === "audio") entry.text = looked.text || row?.text || "";
    return entry;
  });

  const now = config.now ?? new Date();
  const created = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const exp = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const planetBefore = progress.planetLight[planetId] ?? 0;
  let maxGain = 0;
  for (const code of skillsTouched) {
    const sk = pkg.skills.get(code);
    if (!sk) continue;
    const st = skillState(progress, code);
    if (!st.firstPractised) maxGain += sk.light * 0.2;
    if (!st.mastered) maxGain += sk.light * 0.8;
  }
  maxGain = Math.min(maxGain, Math.max(0, 100 - planetBefore) + 0); // planet cap applied loosely
  // Cap displayed gain by remaining planet light, but never hide skill awards already counted.
  const remaining = Math.max(0, planetTotal(pkg, planetId) - planetBefore);
  maxGain = Math.min(round1(maxGain), remaining || round1(maxGain));

  const rewards: LevelPack["rewards"] = [];
  for (let s = 8; s < length; s += 8) {
    const n = String(Math.floor(s / 8)).padStart(2, "0");
    const short = planetId.replace("_", "");
    rewards.push({ after_slot: s, type: "surprise_box", reward_id: `rw.sticker.${short}.${n}` });
  }

  const story: LevelPack["story_beats"] = [];
  const projected = planetBefore + maxGain;
  for (const th of [25, 50, 75, 100]) {
    if (planetBefore < th && projected >= th) {
      story.push({ after_slot: length, beat_id: `${planetId}.light_${th}` });
    }
  }

  const levelIndex = (progress.levelIndex[planetId] ?? 0) + 1;
  void rand;

  return {
    pack_id: uuidFromSeed(seed, `pack:${child.id}:${planetId}:${levelIndex}`),
    child_id: child.id,
    planet_id: planetId,
    level_index: levelIndex,
    created_at: created,
    expires_at: exp,
    content: { curriculum_id: pkg.manifest.curriculum_id, version: pkg.manifest.version },
    lang: pkg.manifest.lang,
    dir: pkg.manifest.lang === "en" ? "ltr" : "rtl",
    numeral_system: pkg.manifest.numeral_system,
    session_policy: config.session_policy,
    light: { planet_before: planetBefore, max_gain: maxGain },
    items,
    assets: packAssets,
    slots,
    rewards,
    story_beats: story,
  };
}

function planetTotal(pkg: LoadedPackage, planetId: string): number {
  const pl = pkg.planets.find((p) => p.id === planetId);
  if (!pl) return 100;
  return pl.skills.reduce((s, c) => s + (pkg.skills.get(c)?.light ?? 0), 0);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
