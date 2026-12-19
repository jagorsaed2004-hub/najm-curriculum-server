import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { zipSync } from "fflate";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/api/app.js";
import { DEFAULT_REMOTE_CONFIG } from "../src/api/config.js";
import { PHASE1_CAPABILITIES, type Capabilities } from "../src/domain/contracts/wire.js";
import { createDb, type Db } from "../src/infra/db/client.js";
import { remoteConfig, tracks } from "../src/infra/db/schema.js";
import { LocalFilesystemStorage } from "../src/infra/storage/local.js";
import { publishPackage, uploadPackage } from "../src/api/services/packages.js";
import { ROOT } from "./helpers.js";

export const ADMIN = "test-admin-token";

export async function bootServer(opts?: { tracks?: Record<string, string[]> }) {
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "najm-assets-"));
  const { db, client } = await createDb();
  await db.insert(remoteConfig).values({ id: 1, json: DEFAULT_REMOTE_CONFIG });
  const storage = new LocalFilesystemStorage(storageRoot, null);
  const app = await buildApp({ db, storage, adminToken: ADMIN });
  await app.ready();

  for (const id of ["ar_kg_demo", "en_case_demo"]) {
    const zip = zipContent(id);
    const up = await uploadPackage(db, zip);
    if (up.status !== "valid") throw new Error(`seed invalid ${id}: ${JSON.stringify(up.report)}`);
    await publishPackage(db, up.package_id);
  }

  const trackMap = opts?.tracks ?? { kg1: ["ar_kg_demo"], kg2: ["ar_kg_demo"] };
  for (const [stage, curriculumIds] of Object.entries(trackMap)) {
    await db.insert(tracks).values({ stage, curriculumIds });
  }

  return { app, db, client, storage, storageRoot };
}

export function zipContent(id: string): Uint8Array {
  const dir = path.join(ROOT, "content", id);
  const files: Record<string, Uint8Array> = {};
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isFile()) files[name] = new Uint8Array(fs.readFileSync(p));
  }
  return zipSync(files);
}

export async function registerDevice(app: FastifyInstance, installId = crypto.randomUUID()) {
  const res = await app.inject({
    method: "POST",
    url: "/v1/devices",
    headers: { "content-type": "application/json", "x-najm-contract": "1.0", "x-app-version": "1.3.0" },
    payload: { install_id: installId, platform: "android", app_version: "1.3.0" },
  });
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json() as { device_id: string; device_token: string };
}

export async function createChild(
  app: FastifyInstance,
  token: string,
  stage: "kg1" | "kg2" = "kg2",
  nickname = "نجم",
) {
  const res = await app.inject({
    method: "POST",
    url: "/v1/children",
    headers: authHeaders(token),
    payload: { nickname, stage, avatar_id: "av1" },
  });
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json() as { id: string; stage: string };
}

export function authHeaders(token: string): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    "x-najm-contract": "1.0",
    "x-app-version": "1.3.0",
  };
}

export function capsWithoutPair(): Capabilities {
  return {
    ...PHASE1_CAPABILITIES,
    mechanics: PHASE1_CAPABILITIES.mechanics.filter((m) => m.schema !== "pair"),
  };
}

export async function nextPack(
  app: FastifyInstance,
  token: string,
  childId: string,
  after: string | null = null,
  capabilities: Capabilities = PHASE1_CAPABILITIES,
) {
  const res = await app.inject({
    method: "POST",
    url: `/v1/children/${childId}/level-packs/next`,
    headers: authHeaders(token),
    payload: { capabilities, after_pack_id: after },
  });
  return res;
}

export { PHASE1_CAPABILITIES, eq, type Db };
