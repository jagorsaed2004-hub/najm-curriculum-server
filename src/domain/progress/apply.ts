import type { LoadedPackage, Skill } from "../contracts/content.js";
import type { Interaction, LevelPack, ResolvedTask } from "../contracts/wire.js";
import { judge } from "../tasks/judge.js";

export interface ProgressSnapshot {
  skills: Record<
    string,
    {
      level: number;
      attemptsWindow: boolean[];
      practiceDays: string[];
      mastered: boolean;
      firstPractisedAt: string | null;
    }
  >;
  planetLight: Record<string, number>;
  rewards: string[];
}

export function emptySnapshot(): ProgressSnapshot {
  return { skills: {}, planetLight: {}, rewards: [] };
}

export function dayKey(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

function skillRow(snap: ProgressSnapshot, code: string) {
  return (
    snap.skills[code] ?? {
      level: 1,
      attemptsWindow: [],
      practiceDays: [],
      mastered: false,
      firstPractisedAt: null,
    }
  );
}

export function findTaskInPack(pack: LevelPack, taskId: string): ResolvedTask | null {
  for (const slot of pack.slots) {
    for (const v of Object.values(slot.variants)) {
      if (v.task_id === taskId) return v;
    }
  }
  return null;
}

export function rejudge(
  pack: LevelPack,
  taskId: string,
  interaction: Interaction,
  claimedCorrect: boolean,
): { match: boolean; serverCorrect: boolean } {
  const task = findTaskInPack(pack, taskId);
  if (!task) return { match: true, serverCorrect: claimedCorrect };
  const serverCorrect = judge(task, interaction).correct;
  return { match: serverCorrect === claimedCorrect, serverCorrect };
}

export function applySlotCompleted(
  snap: ProgressSnapshot,
  pkg: LoadedPackage,
  skillCode: string,
  firstTry: boolean,
  errors: number,
  ts: string,
  timeZone: string,
): ProgressSnapshot {
  const skill = pkg.skills.get(skillCode);
  if (!skill) return snap;
  const next = structuredClone(snap) as ProgressSnapshot;
  const row = { ...skillRow(next, skillCode) };
  const wasFirst = !row.firstPractisedAt;
  if (wasFirst) row.firstPractisedAt = ts;

  const day = dayKey(ts, timeZone);
  if (!row.practiceDays.includes(day)) row.practiceDays = [...row.practiceDays, day];

  const window = [...row.attemptsWindow, firstTry].slice(-10);
  row.attemptsWindow = window;

  // Adaptive base level
  const last3 = window.slice(-3);
  if (last3.length === 3 && last3.every(Boolean)) row.level = Math.min(row.level + 1, 99);
  if (errors >= 2) row.level = Math.max(1, row.level - 1);

  const accuracy = window.length ? window.filter(Boolean).length / window.length : 0;
  const nowMastered =
    !row.mastered &&
    window.length >= 10 &&
    accuracy >= skill.mastery.accuracy &&
    row.practiceDays.length >= skill.mastery.distinct_days;
  if (nowMastered) row.mastered = true;

  next.skills[skillCode] = row;

  // Light
  const planetId = planetOfSkill(pkg, skillCode);
  if (planetId) {
    const total = planetTotal(pkg, planetId);
    let light = next.planetLight[planetId] ?? 0;
    if (wasFirst) light += skill.light * 0.2;
    if (nowMastered) light += skill.light * 0.8;
    next.planetLight[planetId] = Math.min(total, Math.round(light * 1000) / 1000);
  }
  return next;
}

export function planetOfSkill(pkg: LoadedPackage, skill: string): string | null {
  for (const pl of pkg.planets) if (pl.skills.includes(skill)) return pl.id;
  return null;
}

export function planetTotal(pkg: LoadedPackage, planetId: string): number {
  const pl = pkg.planets.find((p) => p.id === planetId);
  if (!pl) return 100;
  return pl.skills.reduce((s, c) => s + (pkg.skills.get(c)?.light ?? 0), 0);
}

export function toPlannerProgress(snap: ProgressSnapshot) {
  const skills: Record<
    string,
    {
      level: number;
      mastered: boolean;
      attempts: number;
      firstPractised: boolean;
      lastPractisedAt?: string;
      attemptsWindow?: boolean[];
      practiceDays?: string[];
    }
  > = {};
  for (const [code, row] of Object.entries(snap.skills)) {
    const last = row.practiceDays.at(-1);
    skills[code] = {
      level: row.level,
      mastered: row.mastered,
      attempts: row.attemptsWindow.length,
      firstPractised: !!row.firstPractisedAt,
      attemptsWindow: row.attemptsWindow,
      practiceDays: row.practiceDays,
      ...(last ? { lastPractisedAt: last } : {}),
    };
  }
  return {
    skills,
    planetLight: Object.fromEntries(
      Object.entries(snap.planetLight).map(([k, v]) => [k, Math.floor(v)]),
    ),
    levelIndex: {} as Record<string, number>,
  };
}

export type { Skill };
