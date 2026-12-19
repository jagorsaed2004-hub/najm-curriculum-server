import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import type { Capabilities } from "../domain/contracts/wire.js";
import type { Db } from "../infra/db/client.js";
import {
  children,
  devices,
  parentSettings,
  qaFlags,
  remoteConfig,
  tracks,
} from "../infra/db/schema.js";
import type { ObjectStorage } from "../infra/storage/types.js";
import { hashToken, newDeviceToken, newId, timingSafeEqualHex } from "./auth.js";
import {
  compareSemver,
  CONTRACT_VERSION,
  DEFAULT_PARENT_SETTINGS,
  DEFAULT_REMOTE_CONFIG,
} from "./config.js";
import { ApiError, errorBody } from "./errors.js";
import {
  missingAssets,
  publishPackage,
  rollbackCurriculum,
  uploadAsset,
  uploadPackage,
  loadLivePackage,
} from "./services/packages.js";
import { getPack, getProgress, ingestEvents, nextLevelPack } from "./services/play.js";

export interface AppDeps {
  db: Db;
  storage: ObjectStorage;
  adminToken: string;
  /** Serve stored objects at GET /files/<key> (local dev storage; in production a CDN serves them). */
  serveFiles?: boolean;
}

const FILE_KEY = /^(a|i)\/[0-9a-f]{64}\.(wav|ogg|mp3|png)$/;
const FILE_TYPES: Record<string, string> = { wav: "audio/wav", ogg: "audio/ogg", mp3: "audio/mpeg", png: "image/png" };

type Authed = { deviceId: string };

function refuseCrossSiteWrite(req: FastifyRequest) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return;
  const site = req.headers["sec-fetch-site"];
  if (typeof site === "string" && site !== "same-origin" && site !== "none") {
    throw new ApiError(403, "forbidden", "cross-site write refused");
  }
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } });

  app.addHook("onSend", async (_req, reply, payload) => {
    reply.header("X-Najm-Contract", CONTRACT_VERSION);
    return payload;
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ApiError) {
      return reply.status(err.statusCode).send(errorBody(err.code, err.message));
    }
    const e = err as { statusCode?: number; message?: string };
    const status = e.statusCode ?? 500;
    return reply.status(status).send(errorBody(status === 429 ? "rate_limited" : "server_error", e.message ?? "error"));
  });

  async function requireDevice(req: FastifyRequest): Promise<Authed> {
    refuseCrossSiteWrite(req);
    const auth = req.headers.authorization ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token) throw new ApiError(401, "unauthorized", "missing token");
    const hash = hashToken(token);
    const rows = await deps.db.select().from(devices);
    const device = rows.find((d) => timingSafeEqualHex(d.tokenHash, hash));
    if (!device) throw new ApiError(401, "unauthorized", "bad token");
    const appVersion = String(req.headers["x-app-version"] ?? device.appVersion);
    const [cfg] = await deps.db.select().from(remoteConfig).where(eq(remoteConfig.id, 1));
    const min = ((cfg?.json as typeof DEFAULT_REMOTE_CONFIG) ?? DEFAULT_REMOTE_CONFIG).min_app_version;
    if (compareSemver(appVersion, min) < 0) throw new ApiError(426, "app_too_old", "please update");
    return { deviceId: device.id };
  }

  async function requireAdmin(req: FastifyRequest) {
    refuseCrossSiteWrite(req);
    const auth = req.headers.authorization ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token || token !== deps.adminToken) throw new ApiError(401, "unauthorized", "admin required");
  }

  if (deps.serveFiles) {
    app.get("/files/*", async (req, reply) => {
      const key = (req.params as { "*": string })["*"] ?? "";
      // Content-addressed keys only: no traversal, no listing.
      if (!FILE_KEY.test(key)) throw new ApiError(404, "not_found", "no such file");
      const data = await deps.storage.get(key);
      if (!data) throw new ApiError(404, "not_found", "no such file");
      const ext = key.slice(key.lastIndexOf(".") + 1);
      const sha = key.slice(2, 66);
      return reply
        .header("Content-Type", FILE_TYPES[ext] ?? "application/octet-stream")
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .header("ETag", `"${sha}"`)
        .send(Buffer.from(data));
    });
  }

  app.post("/v1/devices", async (req, reply) => {
    refuseCrossSiteWrite(req);
    const body = req.body as { install_id?: string; platform?: string; app_version?: string };
    if (!body?.install_id || !body.platform || !body.app_version) {
      throw new ApiError(422, "validation_failed", "install_id, platform, app_version required");
    }
    const existing = await deps.db.select().from(devices).where(eq(devices.installId, body.install_id));
    if (existing[0]) {
      const token = newDeviceToken();
      await deps.db.update(devices).set({ tokenHash: hashToken(token), appVersion: body.app_version }).where(eq(devices.id, existing[0].id));
      return reply.status(201).send({ device_id: existing[0].id, device_token: token });
    }
    const id = newId();
    const token = newDeviceToken();
    await deps.db.insert(devices).values({
      id,
      installId: body.install_id,
      platform: body.platform,
      appVersion: body.app_version,
      tokenHash: hashToken(token),
    });
    await deps.db.insert(parentSettings).values({ deviceId: id, json: DEFAULT_PARENT_SETTINGS });
    return reply.status(201).send({ device_id: id, device_token: token });
  });

  app.post("/v1/children", async (req, reply) => {
    const auth = await requireDevice(req);
    const body = req.body as { nickname?: string; stage?: string; avatar_id?: string };
    if (!body?.nickname || !body.stage) throw new ApiError(422, "validation_failed", "nickname and stage required");
    const id = newId();
    const createdAt = new Date();
    await deps.db.insert(children).values({
      id,
      deviceId: auth.deviceId,
      nickname: body.nickname,
      stage: body.stage,
      avatarId: body.avatar_id ?? "",
      createdAt,
    });
    return reply.status(201).send({
      id,
      nickname: body.nickname,
      stage: body.stage,
      avatar_id: body.avatar_id ?? "",
      created_at: createdAt.toISOString(),
    });
  });

  app.get("/v1/children", async (req) => {
    const auth = await requireDevice(req);
    const rows = await deps.db.select().from(children).where(eq(children.deviceId, auth.deviceId));
    return {
      children: rows.map((c) => ({
        id: c.id,
        nickname: c.nickname,
        stage: c.stage,
        avatar_id: c.avatarId,
        created_at: c.createdAt.toISOString(),
      })),
    };
  });

  app.patch("/v1/children/:id", async (req) => {
    const auth = await requireDevice(req);
    const id = (req.params as { id: string }).id;
    const [child] = await deps.db.select().from(children).where(and(eq(children.id, id), eq(children.deviceId, auth.deviceId)));
    if (!child) throw new ApiError(404, "not_found", "child not found");
    const body = req.body as { nickname?: string; stage?: string; avatar_id?: string };
    const patch = {
      nickname: body.nickname ?? child.nickname,
      stage: body.stage ?? child.stage,
      avatarId: body.avatar_id ?? child.avatarId,
    };
    await deps.db.update(children).set(patch).where(eq(children.id, id));
    return {
      id,
      nickname: patch.nickname,
      stage: patch.stage,
      avatar_id: patch.avatarId,
      created_at: child.createdAt.toISOString(),
    };
  });

  app.delete("/v1/children/:id", async (req, reply) => {
    const auth = await requireDevice(req);
    const id = (req.params as { id: string }).id;
    const [child] = await deps.db.select().from(children).where(and(eq(children.id, id), eq(children.deviceId, auth.deviceId)));
    if (!child) throw new ApiError(404, "not_found", "child not found");
    await deps.db.delete(children).where(eq(children.id, id));
    return reply.status(204).send();
  });

  app.post("/v1/children/:id/level-packs/next", async (req, reply) => {
    const auth = await requireDevice(req);
    const id = (req.params as { id: string }).id;
    const [child] = await deps.db.select().from(children).where(and(eq(children.id, id), eq(children.deviceId, auth.deviceId)));
    if (!child) throw new ApiError(404, "not_found", "child not found");
    const body = req.body as { capabilities?: Capabilities; after_pack_id?: string | null };
    if (!body?.capabilities) throw new ApiError(422, "validation_failed", "capabilities required");
    const pack = await nextLevelPack(deps.db, deps.storage, id, body.capabilities, body.after_pack_id ?? null);
    if (!pack) return reply.status(204).send();
    return pack;
  });

  app.get("/v1/children/:id/level-packs/:packId", async (req) => {
    const auth = await requireDevice(req);
    const { id, packId } = req.params as { id: string; packId: string };
    const [child] = await deps.db.select().from(children).where(and(eq(children.id, id), eq(children.deviceId, auth.deviceId)));
    if (!child) throw new ApiError(404, "not_found", "child not found");
    return getPack(deps.db, id, packId);
  });

  app.post("/v1/events", async (req) => {
    const auth = await requireDevice(req);
    const [settings] = await deps.db.select().from(parentSettings).where(eq(parentSettings.deviceId, auth.deviceId));
    const consents = ((settings?.json as typeof DEFAULT_PARENT_SETTINGS) ?? DEFAULT_PARENT_SETTINGS).consents;
    return ingestEvents(deps.db, deps.storage, auth.deviceId, req.body as { events: Array<Record<string, unknown>> }, !consents.detailed_progress);
  });

  app.get("/v1/children/:id/progress", async (req) => {
    const auth = await requireDevice(req);
    const id = (req.params as { id: string }).id;
    const [child] = await deps.db.select().from(children).where(and(eq(children.id, id), eq(children.deviceId, auth.deviceId)));
    if (!child) throw new ApiError(404, "not_found", "child not found");
    const trackRows = await deps.db.select().from(tracks);
    const ids = (trackRows.find((t) => t.stage === child.stage)?.curriculumIds as string[]) ?? [];
    const live = ids[0] ? await loadLivePackage(deps.db, ids[0]) : null;
    return getProgress(deps.db, id, live?.pkg ?? null);
  });

  app.get("/v1/config", async (req) => {
    await requireDevice(req);
    const [cfg] = await deps.db.select().from(remoteConfig).where(eq(remoteConfig.id, 1));
    return (cfg?.json as object) ?? DEFAULT_REMOTE_CONFIG;
  });

  app.get("/v1/parent/children/:id/report", async (req) => {
    const auth = await requireDevice(req);
    const id = (req.params as { id: string }).id;
    const [child] = await deps.db.select().from(children).where(and(eq(children.id, id), eq(children.deviceId, auth.deviceId)));
    if (!child) throw new ApiError(404, "not_found", "child not found");
    const progress = await getProgress(deps.db, id, null);
    return {
      minutes_by_day: [],
      skills_mastered: progress.skills.filter((s) => s.mastered).map((s) => s.code),
      skills_in_progress: progress.skills.filter((s) => !s.mastered).map((s) => s.code),
      struggling: [],
      planets: progress.planets,
    };
  });

  app.get("/v1/parent/settings", async (req) => {
    const auth = await requireDevice(req);
    const [row] = await deps.db.select().from(parentSettings).where(eq(parentSettings.deviceId, auth.deviceId));
    return (row?.json as object) ?? DEFAULT_PARENT_SETTINGS;
  });

  app.put("/v1/parent/settings", async (req) => {
    const auth = await requireDevice(req);
    const body = req.body as object;
    await deps.db
      .insert(parentSettings)
      .values({ deviceId: auth.deviceId, json: body })
      .onConflictDoUpdate({ target: parentSettings.deviceId, set: { json: body } });
    return body;
  });

  app.post("/v1/admin/packages", async (req, reply) => {
    await requireAdmin(req);
    const file = await req.file();
    if (!file) throw new ApiError(422, "validation_failed", "zip required");
    const buf = await file.toBuffer();
    const result = await uploadPackage(deps.db, new Uint8Array(buf));
    return reply.status(201).send(result);
  });

  app.post("/v1/admin/packages/:id/publish", async (req) => {
    await requireAdmin(req);
    return publishPackage(deps.db, (req.params as { id: string }).id);
  });

  app.post("/v1/admin/curricula/:curriculumId/rollback", async (req) => {
    await requireAdmin(req);
    const body = req.body as { version?: string };
    if (!body?.version) throw new ApiError(422, "validation_failed", "version required");
    return rollbackCurriculum(deps.db, (req.params as { curriculumId: string }).curriculumId, body.version);
  });

  app.post("/v1/admin/packages/:id/assets", async (req) => {
    await requireAdmin(req);
    const file = await req.file();
    if (!file) throw new ApiError(422, "validation_failed", "file required");
    const buf = await file.toBuffer();
    return uploadAsset(deps.db, deps.storage, (req.params as { id: string }).id, file.filename, new Uint8Array(buf));
  });

  app.get("/v1/admin/packages/:id/assets/missing", async (req) => {
    await requireAdmin(req);
    return missingAssets(deps.db, (req.params as { id: string }).id);
  });

  app.put("/v1/admin/tracks", async (req) => {
    await requireAdmin(req);
    const body = req.body as { stage: Record<string, string[]> };
    if (!body?.stage || typeof body.stage !== "object") {
      throw new ApiError(422, "validation_failed", "stage map required");
    }
    for (const [stage, curriculumIds] of Object.entries(body.stage)) {
      await deps.db
        .insert(tracks)
        .values({ stage, curriculumIds })
        .onConflictDoUpdate({ target: tracks.stage, set: { curriculumIds } });
    }
    return { ok: true };
  });

  app.patch("/v1/admin/config", async (req) => {
    await requireAdmin(req);
    const body = req.body as object;
    const [cfg] = await deps.db.select().from(remoteConfig).where(eq(remoteConfig.id, 1));
    const next = { ...((cfg?.json as object) ?? DEFAULT_REMOTE_CONFIG), ...body };
    await deps.db
      .insert(remoteConfig)
      .values({ id: 1, json: next })
      .onConflictDoUpdate({ target: remoteConfig.id, set: { json: next } });
    return next;
  });

  app.get("/v1/admin/flags", async (req) => {
    await requireAdmin(req);
    const rows = await deps.db.select().from(qaFlags);
    return { flags: rows };
  });

  return app;
}

export type { FastifyReply };
