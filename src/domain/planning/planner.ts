import { SCREEN, stageIndex, type Exercise, type LoadedPackage, type Skill } from "../contracts/content.js";
import type { Capabilities, LevelPack, LevelSlot, ResolvedTask, SlotPhase } from "../contracts/wire.js";
import { hashSeed, mulberry32 } from "../rng.js";
import { buildTask, maxLevel } from "../tasks/builder.js";
import { taskItemsOnScreen } from "../tasks/screen.js";
import { compatibleMechanics, schemaHasMechanic } from "./mechanics.js";
import { emptyTrace, type PlanTrace, type RejectedCandidate, type RejectReason } from "./planTrace.js";
import { skillState, type ChildProgress, type PlannerChild } from "./progress.js";

export interface PlannerRules {
  max_slots_same_target: number;
  max_new_skills_per_level: number;
  /** Hard ceiling on new skills in one level (N1). Override never exceeds this. */
  max_new_skills_hard: number;
  max_same_mechanic_run: number;
  max_mechanic_share: number;
  min_schemas: number;
  min_mechanics: number;
  min_new_skill_block: number;
}

export interface PlannerConfig {
  level_length: number;
  session_policy: { soft_minutes: number; hard_minutes: number };
  now?: Date;
  planner?: Partial<PlannerRules>;
}

export interface AssetLookup {
  (id: string, kind: "audio" | "image"): { url: string | null; sha256: string | null; bytes: number; text?: string };
}

export interface PlanResult {
  pack: LevelPack;
  trace: PlanTrace;
}

export const DEFAULT_PLANNER_RULES: PlannerRules = {
  max_slots_same_target: 8,
  max_new_skills_per_level: 1,
  max_new_skills_hard: 2,
  max_same_mechanic_run: 3,
  max_mechanic_share: 0.5,
  min_schemas: 2,
  min_mechanics: 3,
  min_new_skill_block: 4,
};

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

function isBrandNew(progress: ChildProgress, code: string): boolean {
  const st = skillState(progress, code);
  return st.attempts === 0 && !st.firstPractised && !st.mastered;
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
    if (available) return pl.id;
  }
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

function targetKey(exerciseId: string, targetId: string): string {
  return `${exerciseId}::${targetId}`;
}

/** Primary select/complete answer item id, if the task has one (N2). */
function primaryAnswerId(task: ResolvedTask): string | null {
  const body = task.task as unknown as Record<string, unknown>;
  const a = body["answer"];
  if (Array.isArray(a) && typeof a[0] === "string") return a[0];
  if (typeof a === "string") return a;
  return null;
}

/** Cold-start slots 1–2 are labelled warmup but teach the first new skill. */
function phasePlan(length: number, hasReview: boolean, hasWarmupHistory: boolean, coldStart: boolean): SlotPhase[] {
  const phases: SlotPhase[] = Array.from({ length }, () => "core");
  phases[length - 1] = "boss";
  const warm = hasWarmupHistory || coldStart ? Math.min(2, length - 1) : 0;
  for (let i = 0; i < warm; i++) phases[i] = "warmup";
  const bodyStart = warm;
  const bodyEnd = length - 1;
  const body = bodyEnd - bodyStart;
  let practiceLeft = Math.max(1, Math.round(body * 0.2));
  let reviewLeft = hasReview ? Math.max(1, Math.round(body * 0.15)) : 0;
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

function bump(hist: Record<string, number>, key: string) {
  hist[key] = (hist[key] ?? 0) + 1;
}

function wouldMaster(
  progress: ChildProgress,
  skill: Skill,
  slotCount: number,
  newDay: string,
): boolean {
  const st = skillState(progress, skill.code);
  if (st.mastered) return false;
  const window = [...(st.attemptsWindow ?? Array.from({ length: st.attempts }, () => true)), ...Array.from({ length: slotCount }, () => true)].slice(-10);
  const days = new Set(st.practiceDays ?? []);
  days.add(newDay);
  if (st.lastPractisedAt) days.add(st.lastPractisedAt.slice(0, 10));
  const accuracy = window.length ? window.filter(Boolean).length / window.length : 0;
  return window.length >= 10 && accuracy >= skill.mastery.accuracy && days.size >= skill.mastery.distinct_days;
}

export function planLevel(
  child: PlannerChild,
  progress: ChildProgress,
  pkg: LoadedPackage,
  capabilities: Capabilities,
  config: PlannerConfig,
  seed: number,
  assets: AssetLookup = DEFAULT_ASSETS,
): PlanResult | null {
  const rules: PlannerRules = { ...DEFAULT_PLANNER_RULES, ...config.planner };
  const length = clampLevel(config.level_length || 24, 20, 30);
  const planetId = currentPlanet(pkg, child, progress);
  if (!planetId) return null;
  const planet = pkg.planets.find((p) => p.id === planetId);
  if (!planet) return null;

  // Planet-map order only (R4: never another planet).
  const planetSkills = planet.skills
    .map((c) => pkg.skills.get(c))
    .filter((s): s is Skill => !!s && skillReachable(s, child, progress));

  const unfinished = planetSkills.filter((s) => !skillState(progress, s.code).mastered);
  const inProgress = unfinished.filter((s) => {
    const st = skillState(progress, s.code);
    return st.attempts > 0 || st.firstPractised;
  });
  const fresh = unfinished.filter((s) => isBrandNew(progress, s.code));
  const masteredHere = planetSkills.filter((s) => skillState(progress, s.code).mastered);
  const masteredAny = [...pkg.skills.values()].filter(
    (s) => skillState(progress, s.code).mastered && stageIndex(s.stage) <= stageIndex(child.stage),
  );

  if (unfinished.length === 0 && masteredHere.length === 0) return null;

  // B2: warmup pool is mastered / in-progress only — never fresh candidates.
  const warmupPool = [
    ...masteredAny,
    ...inProgress,
  ];
  const coldStart = inProgress.length === 0 && masteredAny.length === 0;
  const hasWarmupHistory = warmupPool.length > 0;
  const hasReview = masteredAny.length > 0;
  const phases = phasePlan(length, hasReview, hasWarmupHistory, coldStart);

  const trace = emptyTrace();
  const introducedNew: string[] = [];
  let blockSkill: string | null = null;
  let blockRemaining = 0;
  let capOverride = false;
  const corePractised = new Set<string>();
  const exerciseUse = new Map<string, number>();
  const targetUse = new Map<string, number>();
  const lastCoreExercise = new Map<string, string>();
  const recentMechanics: string[] = [];
  const mechanicCounts = new Map<string, number>();
  const slots: LevelSlot[] = [];
  const referenced = new Set<string>();
  const skillsTouched = new Set<string>();
  const usedTargets = new Set<string>();
  let consecutiveKey: string | null = null;
  let consecutiveCount = 0;
  /** Per-exercise answer item usage this level (N2). */
  const answerUse = new Map<string, Map<string, number>>();
  const lastAnswerByExercise = new Map<string, string>();

  const markIntroduced = (code: string) => {
    if (!isBrandNew(progress, code)) return;
    if (introducedNew.includes(code)) return;
    introducedNew.push(code);
    blockSkill = code;
    blockRemaining = rules.min_new_skill_block;
  };

  // Soft cap by default; R2 override may raise only up to max_new_skills_hard (N1).
  const allowedNewCount = () => (capOverride ? rules.max_new_skills_hard : rules.max_new_skills_per_level);

  const canIntroduce = (code: string): boolean => {
    if (!isBrandNew(progress, code)) return true;
    if (introducedNew.includes(code)) return true;
    if (blockRemaining > 0 && blockSkill && blockSkill !== code) return false;
    return introducedNew.length < allowedNewCount();
  };

  const forceCapOverride = (reason: string) => {
    if (capOverride) return;
    capOverride = true;
    trace.summary.logs.push({ code: "new_skill_cap_overridden", reason });
  };

  const skillCandidatesForPhase = (phase: SlotPhase, slotIdx: number): Skill[] => {
    if (phase === "review" && masteredAny.length > 0) {
      return [...masteredAny].sort((a, b) => {
        const ta = skillState(progress, a.code).lastPractisedAt ?? "";
        const tb = skillState(progress, b.code).lastPractisedAt ?? "";
        return ta.localeCompare(tb);
      });
    }
    if (phase === "warmup") {
      if (hasWarmupHistory) {
        return [...warmupPool];
      }
      // Cold start: first entry skill in planet_map order.
      return fresh.length > 0 ? [fresh[0]!] : unfinished.slice(0, 1);
    }
    if (phase === "boss") {
      const fromCore = unfinished.filter((s) => corePractised.has(s.code));
      if (fromCore.length > 0) {
        // Prefer the skill practised most in core (stable by planet order on ties).
        const counts = new Map<string, number>();
        for (const sl of slots) {
          if (sl.phase === "core") counts.set(sl.skill, (counts.get(sl.skill) ?? 0) + 1);
        }
        return [...fromCore].sort((a, b) => (counts.get(b.code) ?? 0) - (counts.get(a.code) ?? 0));
      }
      return unfinished.length > 0 ? [unfinished[0]!] : planetSkills.slice(0, 1);
    }
    // core / practice — planet-map order, respecting new-skill cap + blocks.
    const out: Skill[] = [];
    for (const s of unfinished) {
      if (canIntroduce(s.code) || !isBrandNew(progress, s.code) || introducedNew.includes(s.code)) {
        if (isBrandNew(progress, s.code) && !introducedNew.includes(s.code) && !canIntroduce(s.code)) {
          continue;
        }
        out.push(s);
      }
    }
    if (out.length === 0 && unfinished.length > 0) {
      // Need another skill — raise soft cap only up to hard (N1).
      if (introducedNew.length < rules.max_new_skills_hard) {
        forceCapOverride("no_allowed_skill_for_slot");
      }
      out.push(
        ...unfinished.filter(
          (s) => canIntroduce(s.code) || introducedNew.includes(s.code) || !isBrandNew(progress, s.code),
        ),
      );
      if (out.length === 0) {
        // Stay within hard cap: prefer already-introduced / in-progress only.
        out.push(
          ...unfinished.filter((s) => !isBrandNew(progress, s.code) || introducedNew.includes(s.code)),
        );
      }
      if (out.length === 0) out.push(unfinished[slotIdx % unfinished.length]!);
    }
    // Prefer block skill while block is active.
    if (blockRemaining > 0 && blockSkill) {
      out.sort((a, b) => Number(b.code === blockSkill) - Number(a.code === blockSkill));
    } else {
      // Prefer already-introduced / in-progress before brand-new.
      out.sort((a, b) => {
        const aNew = isBrandNew(progress, a.code) && !introducedNew.includes(a.code);
        const bNew = isBrandNew(progress, b.code) && !introducedNew.includes(b.code);
        if (aNew !== bNew) return aNew ? 1 : -1;
        return 0; // keep planet_map order
      });
    }
    return out;
  };

  const rankExercises = (
    skill: Skill,
    phase: SlotPhase,
    avoidExerciseId?: string,
  ): Exercise[] => {
    let exs = playableExercises(pkg, skill.code, child, capabilities);
    if (phase === "boss") {
      exs = [...exs].sort((a, b) => maxLevel(b) - maxLevel(a) || b.id.localeCompare(a.id));
    } else {
      exs = [...exs].sort((a, b) => {
        const ua = exerciseUse.get(a.id) ?? 0;
        const ub = exerciseUse.get(b.id) ?? 0;
        if (ua !== ub) return ua - ub;
        if (avoidExerciseId) {
          if (a.id === avoidExerciseId && b.id !== avoidExerciseId) return 1;
          if (b.id === avoidExerciseId && a.id !== avoidExerciseId) return -1;
        }
        return a.id.localeCompare(b.id);
      });
    }
    return exs;
  };

  const mechanicRunOk = (mechId: string, slotFilled: number): boolean => {
    const run = [...recentMechanics].reverse();
    let n = 0;
    for (const m of run) {
      if (m === mechId) n++;
      else break;
    }
    if (n >= rules.max_same_mechanic_run) return false;
    const nextCount = (mechanicCounts.get(mechId) ?? 0) + 1;
    const share = nextCount / (slotFilled + 1);
    if (share > rules.max_mechanic_share + 1e-9 && slotFilled + 1 >= 4) return false;
    return true;
  };

  for (let i = 0; i < length; i++) {
    const phase = phases[i]!;
    const rejected: RejectedCandidate[] = [];
    let built: LevelSlot | null = null;
    let builtEx: Exercise | null = null;
    let builtTarget = "";
    let builtMech = "";

    const skillUsable = (s: Skill): boolean => {
      if (phase === "review") return true;
      if (!isBrandNew(progress, s.code) || introducedNew.includes(s.code)) return true;
      if (blockRemaining > 0 && blockSkill && blockSkill !== s.code) return false;
      return canIntroduce(s.code);
    };

    const skillHasTargetCapacity = (s: Skill): boolean => {
      const exs = playableExercises(pkg, s.code, child, capabilities);
      if (exs.length === 0) return false;
      return exs.some((ex) => {
        const uses = [...targetUse.entries()].filter(([k]) => k.startsWith(`${ex.id}::`));
        if (uses.length === 0) return true;
        return uses.some(([, c]) => c < rules.max_slots_same_target);
      });
    };

    let relaxRepetition = false;
    const attemptFill = (skillOrder: Skill[]): void => {
      outer: for (const skill of skillOrder) {
        if (!skillUsable(skill)) {
          rejected.push({
            skill: skill.code,
            reason: blockRemaining > 0 && blockSkill && blockSkill !== skill.code ? "skill_block" : "new_skill_cap",
          });
          continue;
        }

        const avoidEx = phase === "practice" ? lastCoreExercise.get(skill.code) : undefined;
        const ordered = rankExercises(skill, phase, avoidEx);
        if (ordered.length === 0) {
          rejected.push({ skill: skill.code, reason: "no_installed_mechanic" });
          continue;
        }

        for (const ex of ordered) {
          if (!schemaHasMechanic(capabilities, ex.schema, child.stage)) {
            rejected.push({ skill: skill.code, exercise_id: ex.id, reason: "no_installed_mechanic" });
            continue;
          }

          const base = skillState(progress, skill.code).level || 1;
          const maxL = maxLevel(ex);
          const normalL =
            phase === "warmup" && hasWarmupHistory
              ? clampLevel(base - 1, 1, maxL)
              : clampLevel(base, 1, maxL);
          const easierL = clampLevel(normalL - 1, 1, maxL);
          // B4: boss harder = normal + 1 (not maxL)
          const harderL = clampLevel(normalL + 1, 1, maxL);
          const screen = Math.max(onScreenFor(ex, easierL), onScreenFor(ex, normalL), onScreenFor(ex, harderL));
          if (screen > SCREEN[skill.stage] && screen > SCREEN[child.stage]) {
            rejected.push({ skill: skill.code, exercise_id: ex.id, reason: "items_on_screen" });
            continue;
          }

          const mechs = compatibleMechanics(capabilities, ex.schema, child.stage, screen);
          if (mechs.length === 0) {
            rejected.push({ skill: skill.code, exercise_id: ex.id, reason: "no_installed_mechanic" });
            continue;
          }

          const rankedMechs = [...mechs].sort((a, b) => {
            const aOk = mechanicRunOk(a.id, i);
            const bOk = mechanicRunOk(b.id, i);
            if (aOk !== bOk) return aOk ? -1 : 1;
            return (mechanicCounts.get(a.id) ?? 0) - (mechanicCounts.get(b.id) ?? 0);
          });

          for (const mechCap of rankedMechs) {
            const varietyHardFail = !mechanicRunOk(mechCap.id, i) && mechs.some((m) => mechanicRunOk(m.id, i));
            if (varietyHardFail) {
              rejected.push({ skill: skill.code, exercise_id: ex.id, mechanic: mechCap.id, reason: "mechanic_repeat" });
              continue;
            }

            const alt = mechs.filter((m) => m.id !== mechCap.id).map((m) => m.id);
            const variants = {} as LevelSlot["variants"];
            let ok = true;
            let failReason: RejectReason | string = "generator_error:cannot_fill";
            let targetId = "";
            const levels: Array<["easier" | "normal" | "harder", number, number]> = [
              ["easier", easierL, hashSeed([seed, i, "easier", ex.id])],
              ["normal", normalL, hashSeed([seed, i, "normal", ex.id])],
              ["harder", harderL, hashSeed([seed, i, "harder", ex.id])],
            ];

            const exAnswers = answerUse.get(ex.id) ?? new Map<string, number>();
            const banAnswers = new Set<string>();
            const lastAns = lastAnswerByExercise.get(ex.id);
            if (lastAns) banAnswers.add(lastAns);

            for (const [name, lvl, vseed] of levels) {
              const builtTask = buildTask({
                pkg,
                exercise: ex,
                level: lvl,
                seed: vseed,
                taskId: uuidFromSeed(vseed, `${i}:${name}`),
                mechanic: mechCap.id,
                altMechanics: alt,
                avoidKeys: usedTargets,
                answerUsage: exAnswers,
                ...(banAnswers.size > 0 ? { banAnswers } : {}),
              });
              if (!builtTask.ok) {
                ok = false;
                failReason = `generator_error:${builtTask.error.code}`;
                break;
              }
              const task = builtTask.task as ResolvedTask;
              const n = taskItemsOnScreen(task);
              if (n > SCREEN[child.stage] || n > mechCap.max_items) {
                ok = false;
                failReason = "items_on_screen";
                break;
              }
              variants[name] = task;
              if (name === "normal") targetId = builtTask.targetId;
            }
            if (!ok) {
              rejected.push({ skill: skill.code, exercise_id: ex.id, mechanic: mechCap.id, reason: failReason });
              continue;
            }

            const tk = targetKey(ex.id, targetId);
            const prior = targetUse.get(tk) ?? 0;
            if (!relaxRepetition && prior >= rules.max_slots_same_target) {
              rejected.push({ skill: skill.code, exercise_id: ex.id, reason: "repetition_cap" });
              continue;
            }
            const wouldConsecutive = consecutiveKey === tk ? consecutiveCount + 1 : 1;
            // During an R2 new-skill block, finish the ≥4 contiguous slots even if consecutive.
            const inForcedBlock = blockRemaining > 0 && blockSkill === skill.code;
            if (!relaxRepetition && wouldConsecutive > 3 && !inForcedBlock) {
              const hasAltExercise = ordered.some((e) => e.id !== ex.id);
              const hasAltSkill = skillOrder.some(
                (s) => s.code !== skill.code && skillUsable(s) && skillHasTargetCapacity(s),
              );
              if (hasAltExercise || hasAltSkill) {
                rejected.push({ skill: skill.code, exercise_id: ex.id, reason: "repetition_cap" });
                continue;
              }
            }

            const answerId = primaryAnswerId(variants.normal);

            // Commit references only after R1 checks pass (avoid leaking rejected candidates into pack items).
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

            usedTargets.add(targetId);
            targetUse.set(tk, prior + 1);
            exerciseUse.set(ex.id, (exerciseUse.get(ex.id) ?? 0) + 1);
            if (answerId) {
              const m = answerUse.get(ex.id) ?? new Map<string, number>();
              m.set(answerId, (m.get(answerId) ?? 0) + 1);
              answerUse.set(ex.id, m);
              lastAnswerByExercise.set(ex.id, answerId);
            }
            if (consecutiveKey === tk) consecutiveCount++;
            else {
              consecutiveKey = tk;
              consecutiveCount = 1;
            }
            recentMechanics.push(mechCap.id);
            mechanicCounts.set(mechCap.id, (mechanicCounts.get(mechCap.id) ?? 0) + 1);
            skillsTouched.add(skill.code);
            if (phase === "core") {
              corePractised.add(skill.code);
              lastCoreExercise.set(skill.code, ex.id);
            }

            // B2: every phase registers new skills toward the cap.
            markIntroduced(skill.code);
            if (blockRemaining > 0 && blockSkill === skill.code) blockRemaining--;

            built = { slot: i + 1, phase, skill: skill.code, variants };
            builtEx = ex;
            builtTarget = targetId;
            builtMech = mechCap.id;
            break outer;
          }
        }
      }
    };

    let skillOrder = skillCandidatesForPhase(phase, i);
    for (const s of unfinished) if (!skillOrder.includes(s)) skillOrder.push(s);
    for (const s of masteredHere) {
      if ((phase === "review" || phase === "warmup") && !skillOrder.includes(s)) skillOrder.push(s);
    }
    // R2: while a new-skill block is active, core/practice/warmup stay on that skill.
    if (blockRemaining > 0 && blockSkill && phase !== "review" && phase !== "boss") {
      const blocked = skillOrder.filter((s) => s.code === blockSkill);
      if (blocked.length > 0) skillOrder = blocked;
    }

    attemptFill(skillOrder);

    // R2 override: if R1 left us stuck, introduce the next planet_map entry skill (≤ hard cap).
    if (!built && phase !== "review") {
      const nextFresh = fresh.find((s) => !introducedNew.includes(s.code));
      const blockExhausted = !blockSkill || !skillHasTargetCapacity(pkg.skills.get(blockSkill)!);
      if (
        nextFresh &&
        (blockRemaining <= 0 || blockExhausted) &&
        introducedNew.length < rules.max_new_skills_hard
      ) {
        forceCapOverride("repetition_cap");
        blockRemaining = 0;
        blockSkill = null;
        skillOrder = [nextFresh, ...skillOrder.filter((s) => s.code !== nextFresh.code)];
        attemptFill(skillOrder);
      }
    }

    // Last resort: never block a child — relax R1; never a 3rd new skill (N1).
    if (!built && phase !== "review") {
      if (introducedNew.length < rules.max_new_skills_hard) {
        forceCapOverride("unfilled_slot");
      }
      blockRemaining = 0;
      blockSkill = null;
      relaxRepetition = true;
      const withinHard = unfinished.filter(
        (s) => !isBrandNew(progress, s.code) || introducedNew.includes(s.code) || introducedNew.length < rules.max_new_skills_hard,
      );
      const withCapacity = withinHard.filter((s) => skillHasTargetCapacity(s));
      attemptFill(
        withCapacity.length > 0
          ? withCapacity
          : withinHard.length > 0
            ? withinHard
            : unfinished.length > 0
              ? unfinished.filter((s) => !isBrandNew(progress, s.code) || introducedNew.includes(s.code))
              : planetSkills,
      );
      relaxRepetition = false;
    }

    if (!built || !builtEx) return null;
    const slotBuilt: LevelSlot = built;
    const slotEx: Exercise = builtEx;
    const slotMech = builtMech;
    const slotTarget = builtTarget;

    slots.push(slotBuilt);
    bump(trace.summary.schema_histogram, slotEx.schema);
    bump(trace.summary.mechanic_histogram, slotMech);
    trace.slots.push({
      slot: i + 1,
      phase,
      skill: slotBuilt.skill,
      exercise_id: slotEx.id,
      schema: slotEx.schema,
      mechanic: slotMech,
      target: slotTarget,
      rejected,
    });
  }

  // Variety soft failures (R3): never block; log when unreachable.
  const schemasUsed = Object.keys(trace.summary.schema_histogram);
  const mechsUsed = Object.keys(trace.summary.mechanic_histogram);
  if (schemasUsed.length < rules.min_schemas) {
    const missing = ["trace", "complete", "pair", "select", "quantity"].filter((s) => !schemasUsed.includes(s));
    const reason = missing.some((s) => !schemaHasMechanic(capabilities, s as never, child.stage))
      ? "no_installed_mechanic"
      : "insufficient_playable_schemas";
    trace.summary.logs.push({ code: "variety_unreachable", reason, detail: { min_schemas: rules.min_schemas, schemas: schemasUsed } });
  }
  if (mechsUsed.length < rules.min_mechanics) {
    trace.summary.logs.push({
      code: "variety_unreachable",
      reason: "no_installed_mechanic",
      detail: { min_mechanics: rules.min_mechanics, mechanics: mechsUsed },
    });
  }
  for (const [mech, count] of mechanicCounts) {
    if (count / length > rules.max_mechanic_share + 1e-9) {
      trace.summary.logs.push({
        code: "variety_unreachable",
        reason: "no_installed_mechanic",
        detail: { mechanic: mech, share: count / length, max_mechanic_share: rules.max_mechanic_share },
      });
      break;
    }
  }
  // Long runs of the same mechanic
  {
    let run = 1;
    let maxRun = 1;
    for (let i = 1; i < recentMechanics.length; i++) {
      if (recentMechanics[i] === recentMechanics[i - 1]) {
        run++;
        maxRun = Math.max(maxRun, run);
      } else run = 1;
    }
    if (maxRun > rules.max_same_mechanic_run) {
      trace.summary.logs.push({
        code: "variety_unreachable",
        reason: "no_installed_mechanic",
        detail: { max_run: maxRun, max_same_mechanic_run: rules.max_same_mechanic_run },
      });
    }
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

  // max_gain (Contract): potential first-practice + mastery awards for touched skills.
  let maxGain = 0;
  for (const code of skillsTouched) {
    const sk = pkg.skills.get(code);
    if (!sk) continue;
    const st = skillState(progress, code);
    if (!st.firstPractised) maxGain += sk.light * 0.2;
    if (!st.mastered) maxGain += sk.light * 0.8;
  }
  const remaining = Math.max(0, planetTotal(pkg, planetId) - planetBefore);
  maxGain = Math.min(round1(maxGain), remaining);

  // B5: expected light for beats — first-practice always; mastery only if reachable this level.
  const newDay = created.slice(0, 10);
  const slotCountBySkill = new Map<string, number>();
  for (const sl of slots) slotCountBySkill.set(sl.skill, (slotCountBySkill.get(sl.skill) ?? 0) + 1);
  let expectedGain = 0;
  for (const code of skillsTouched) {
    const sk = pkg.skills.get(code);
    if (!sk) continue;
    const st = skillState(progress, code);
    if (!st.firstPractised) expectedGain += sk.light * 0.2;
    if (wouldMaster(progress, sk, slotCountBySkill.get(code) ?? 0, newDay)) {
      expectedGain += sk.light * 0.8;
    }
  }
  // Whole units, rounded down: Unity's preview (planet_before + expected_gain) must never exceed the light
  // GET /progress reports after sync (it floors), so the planet never visibly dims (Contract 1.1 §6).
  expectedGain = Math.floor(Math.min(round1(expectedGain), maxGain));
  const expectedLight = planetBefore + expectedGain;

  const rewards: LevelPack["rewards"] = [];
  for (let s = 8; s < length; s += 8) {
    const n = String(Math.floor(s / 8)).padStart(2, "0");
    const short = planetId.replace("_", "");
    rewards.push({ after_slot: s, type: "surprise_box", reward_id: `rw.sticker.${short}.${n}` });
  }

  const story: LevelPack["story_beats"] = [];
  for (const th of [25, 50, 75, 100]) {
    if (planetBefore < th && expectedLight >= th) {
      const beatId = `${planetId}.light_${th}`;
      story.push({ after_slot: length, beat_id: beatId });
      trace.summary.beats.push({ beat_id: beatId, expected_light: expectedLight, threshold: th });
    }
  }

  const levelIndex = (progress.levelIndex[planetId] ?? 0) + 1;
  trace.summary.new_skills = [...introducedNew];
  trace.summary.expected_light = expectedLight;
  trace.summary.planet_before = planetBefore;
  trace.summary.max_gain = maxGain;

  const pack: LevelPack = {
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
    light: { planet_before: planetBefore, max_gain: maxGain, expected_gain: expectedGain },
    items,
    assets: packAssets,
    slots,
    rewards,
    story_beats: story,
  };

  return { pack, trace };
}

function planetTotal(pkg: LoadedPackage, planetId: string): number {
  const pl = pkg.planets.find((p) => p.id === planetId);
  if (!pl) return 100;
  return pl.skills.reduce((s, c) => s + (pkg.skills.get(c)?.light ?? 0), 0);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
