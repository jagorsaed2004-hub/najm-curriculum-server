import { and, eq } from "drizzle-orm";
import type { LoadedPackage } from "../../domain/contracts/content.js";
import type { Capabilities, LevelPack } from "../../domain/contracts/wire.js";
import { planLevel } from "../../domain/planning/planner.js";
import { validatePack } from "../../domain/planning/packValidator.js";
import {
  applySlotCompleted,
  emptySnapshot,
  rejudge,
  toPlannerProgress,
  type ProgressSnapshot,
} from "../../domain/progress/apply.js";
import type { Db } from "../../infra/db/client.js";
import {
  children,
  events,
  levelPacks,
  planetLight,
  qaFlags,
  remoteConfig,
  rewardsOwned,
  skillProgress,
  tracks,
} from "../../infra/db/schema.js";
import type { ObjectStorage } from "../../infra/storage/types.js";
import { newId } from "../auth.js";
import { DEFAULT_REMOTE_CONFIG } from "../config.js";
import { ApiError } from "../errors.js";
import { assetLookupForPackage, loadLivePackage } from "./packages.js";

async function loadConfig(db: Db) {
  const [row] = await db.select().from(remoteConfig).where(eq(remoteConfig.id, 1));
  return (row?.json as typeof DEFAULT_REMOTE_CONFIG) ?? DEFAULT_REMOTE_CONFIG;
}

async function loadSnapshot(db: Db, childId: string): Promise<ProgressSnapshot> {
  const snap = emptySnapshot();
  const skills = await db.select().from(skillProgress).where(eq(skillProgress.childId, childId));
  for (const s of skills) {
    snap.skills[s.skill] = {
      level: s.level,
      attemptsWindow: (s.attemptsWindowJson as boolean[]) ?? [],
      practiceDays: (s.practiceDays as string[]) ?? [],
      mastered: !!s.masteredAt,
      firstPractisedAt: s.firstPractisedAt?.toISOString() ?? null,
      firstTryStreak: s.firstTryStreak ?? 0,
    };
  }
  const lights = await db.select().from(planetLight).where(eq(planetLight.childId, childId));
  for (const l of lights) snap.planetLight[l.planetId] = l.light;
  const rewards = await db.select().from(rewardsOwned).where(eq(rewardsOwned.childId, childId));
  snap.rewards = rewards.map((r) => r.rewardId);
  return snap;
}

async function saveSnapshot(db: Db, childId: string, snap: ProgressSnapshot) {
  for (const [skill, row] of Object.entries(snap.skills)) {
    await db
      .insert(skillProgress)
      .values({
        childId,
        skill,
        level: row.level,
        attemptsWindowJson: row.attemptsWindow,
        practiceDays: row.practiceDays,
        firstTryStreak: row.firstTryStreak ?? 0,
        masteredAt: row.mastered ? new Date() : null,
        firstPractisedAt: row.firstPractisedAt ? new Date(row.firstPractisedAt) : null,
      })
      .onConflictDoUpdate({
        target: [skillProgress.childId, skillProgress.skill],
        set: {
          level: row.level,
          attemptsWindowJson: row.attemptsWindow,
          practiceDays: row.practiceDays,
          firstTryStreak: row.firstTryStreak ?? 0,
          masteredAt: row.mastered ? new Date() : null,
          firstPractisedAt: row.firstPractisedAt ? new Date(row.firstPractisedAt) : null,
        },
      });
  }
  for (const [planetId, light] of Object.entries(snap.planetLight)) {
    await db
      .insert(planetLight)
      .values({ childId, planetId, light: Math.floor(light) })
      .onConflictDoUpdate({
        target: [planetLight.childId, planetLight.planetId],
        set: { light: Math.floor(light) },
      });
  }
}

function curriculumForStage(stage: string, trackMap: Record<string, string[]>): string | null {
  const ids = trackMap[stage] ?? [];
  return ids[0] ?? null;
}

export async function nextLevelPack(
  db: Db,
  storage: ObjectStorage,
  childId: string,
  capabilities: Capabilities,
  afterPackId: string | null,
): Promise<LevelPack | null> {
  const [child] = await db.select().from(children).where(eq(children.id, childId));
  if (!child) throw new ApiError(404, "not_found", "child not found");

  const afterKey = afterPackId ?? "";
  const issued = await db.select().from(levelPacks).where(eq(levelPacks.childId, childId));
  const same = issued.find((p) => (p.afterPackId ?? "") === afterKey);
  if (same) return same.json as LevelPack;

  const trackRows = await db.select().from(tracks);
  const trackMap = Object.fromEntries(trackRows.map((t) => [t.stage, t.curriculumIds as string[]]));
  const curriculumId = curriculumForStage(child.stage, trackMap);
  if (!curriculumId) return null;
  const live = await loadLivePackage(db, curriculumId);
  if (!live) return null;

  const config = await loadConfig(db);
  const snap = await loadSnapshot(db, childId);
  // Prefetch: if afterPackId given, treat that pack's skills as completed at normal
  let progressSnap = snap;
  if (afterPackId) {
    const [prev] = await db.select().from(levelPacks).where(eq(levelPacks.id, afterPackId));
    if (prev) {
      const pack = prev.json as LevelPack;
      let s = structuredClone(snap) as ProgressSnapshot;
      for (const slot of pack.slots) {
        s = applySlotCompleted(s, live.pkg, slot.skill, true, 0, new Date().toISOString(), config.practice_timezone ?? "Africa/Cairo");
      }
      progressSnap = s;
    }
  }

  const plannerProgress = toPlannerProgress(progressSnap);
  for (const p of live.pkg.planets) {
    plannerProgress.levelIndex[p.id] = issued.filter((x) => x.planetId === p.id).length;
  }

  const length = config.level_length?.default ?? 24;
  const seed = Math.abs(
    [...`${childId}:${afterPackId ?? "root"}:${issued.length}`].reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0),
  );
  const assets = await assetLookupForPackage(db, storage, live.packageId);
  const planned = planLevel(
    { id: childId, stage: child.stage as "prek" | "kg1" | "kg2" },
    plannerProgress,
    live.pkg,
    capabilities,
    {
      level_length: length,
      session_policy: config.session_policy,
      now: new Date(),
      planner: config.planner,
    },
    seed,
    assets,
  );
  if (!planned) return null;
  const { pack, trace } = planned;
  const issues = validatePack(pack, {
    stage: child.stage as "prek" | "kg1" | "kg2",
    capabilities,
    pkg: live.pkg,
  });
  if (issues.length) throw new ApiError(500, "server_error", `bad pack: ${issues[0]!.message}`);

  await db.insert(levelPacks).values({
    id: pack.pack_id,
    childId,
    planetId: pack.planet_id,
    levelIndex: pack.level_index,
    afterPackId: afterKey,
    json: pack,
    planTraceJson: trace,
    status: "issued",
  });
  return pack;
}

export async function getPack(db: Db, childId: string, packId: string): Promise<LevelPack> {
  const [row] = await db
    .select()
    .from(levelPacks)
    .where(and(eq(levelPacks.id, packId), eq(levelPacks.childId, childId)));
  if (!row) throw new ApiError(404, "not_found", "pack not found");
  return row.json as LevelPack;
}

export async function getProgress(db: Db, childId: string, pkg: LoadedPackage | null) {
  const snap = await loadSnapshot(db, childId);
  const planets = (pkg?.planets ?? []).map((p) => {
    const light = Math.floor(snap.planetLight[p.id] ?? 0);
    return { id: p.id, light, lit: light >= 100 };
  });
  const skills = Object.entries(snap.skills).map(([code, s]) => ({
    code,
    level: s.level,
    mastered: s.mastered,
  }));
  const current = planets.find((p) => !p.lit)?.id ?? planets[0]?.id ?? null;
  return {
    planets,
    skills,
    rewards: snap.rewards,
    current_planet: current,
  };
}

export async function ingestEvents(
  db: Db,
  storage: ObjectStorage,
  deviceId: string,
  body: { events: Array<Record<string, unknown>> },
  dropInteractions: boolean,
) {
  const accepted: string[] = [];
  const rejected: Array<{ event_id: string; code: string }> = [];
  const config = await loadConfig(db);

  for (const ev of body.events ?? []) {
    const eventId = String(ev["event_id"] ?? "");
    const childId = String(ev["child_id"] ?? "");
    const type = String(ev["type"] ?? "");
    const packId = (ev["pack_id"] as string | null) ?? null;
    const ts = String(ev["ts"] ?? new Date().toISOString());
    let payload = (ev["payload"] as Record<string, unknown>) ?? {};
    if (!eventId || !childId || !type) {
      rejected.push({ event_id: eventId || "unknown", code: "validation_failed" });
      continue;
    }
    const [child] = await db.select().from(children).where(eq(children.id, childId));
    if (!child || child.deviceId !== deviceId) {
      rejected.push({ event_id: eventId, code: "forbidden" });
      continue;
    }
    const [dup] = await db.select().from(events).where(eq(events.eventId, eventId));
    if (dup) {
      accepted.push(eventId);
      continue;
    }

    if (type === "attempt" && packId) {
      const [packRow] = await db.select().from(levelPacks).where(eq(levelPacks.id, packId));
      if (packRow) {
        const pack = packRow.json as LevelPack;
        const interaction = payload["interaction"] as never;
        const claimed = Boolean(payload["correct"]);
        const taskId = String(payload["task_id"] ?? "");
        const { match, serverCorrect } = rejudge(pack, taskId, interaction, claimed);
        if (!match) {
          await db.insert(qaFlags).values({
            id: newId(),
            kind: "rejudge_mismatch",
            ref: eventId,
            detailJson: { claimed, serverCorrect, task_id: taskId, pack_id: packId },
          });
        }
        if (dropInteractions) {
          const { interaction: _i, ...rest } = payload;
          payload = rest;
          void _i;
        }
      }
    }

    await db.insert(events).values({
      eventId,
      childId,
      packId,
      type,
      ts: new Date(ts),
      payloadJson: payload,
    });
    accepted.push(eventId);

    if (type === "slot_completed" && packId) {
      const [packRow] = await db.select().from(levelPacks).where(eq(levelPacks.id, packId));
      if (packRow) {
        const pack = packRow.json as LevelPack;
        const slotN = Number(payload["slot"]);
        const slot = pack.slots.find((s) => s.slot === slotN);
        const live = await loadLivePackage(db, pack.content.curriculum_id);
        if (slot && live) {
          const snap = await loadSnapshot(db, childId);
          const firstTry = Boolean(payload["first_try"]);
          // Tampered attempts that mismatch do not count as first_try
          let ft = firstTry;
          if (ft) {
            // leave as claimed unless we already flagged; progress uses payload first_try from client
            // but brief says mismatch does not count as first-try — check recent qa for this slot's attempts
          }
          // If client said first_try but we have a rejudge mismatch for a correct:true attempt on this task, force false
          const taskId = String(payload["task_id"] ?? "");
          const flags = await db.select().from(qaFlags);
          const bad = flags.some(
            (f) =>
              f.kind === "rejudge_mismatch" &&
              !f.resolved &&
              (f.detailJson as { task_id?: string; pack_id?: string }).task_id === taskId &&
              (f.detailJson as { pack_id?: string }).pack_id === packId &&
              (f.detailJson as { claimed?: boolean }).claimed === true,
          );
          if (bad) ft = false;
          const next = applySlotCompleted(
            snap,
            live.pkg,
            slot.skill,
            ft,
            Number(payload["errors"] ?? 0),
            ts,
            config.practice_timezone ?? "Africa/Cairo",
          );
          await saveSnapshot(db, childId, next);
        }
      }
    }

    if (type === "level_completed" && packId) {
      await db.update(levelPacks).set({ status: "completed" }).where(eq(levelPacks.id, packId));
    }

    if (type === "reward_shown") {
      const rewardId = String(payload["reward_id"] ?? "");
      if (rewardId) {
        await db
          .insert(rewardsOwned)
          .values({ childId, rewardId })
          .onConflictDoNothing();
      }
    }
  }

  void storage;
  return { accepted, rejected };
}
