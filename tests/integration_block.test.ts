import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/api/app.js";
import { CONTRACT_VERSION } from "../src/api/config.js";
import { missingAssets } from "../src/api/services/packages.js";
import { seedDemos } from "../src/cli/seedLib.js";
import { runSmoke, formatSteps } from "../src/cli/smokeLib.js";
import { PHASE1_CAPABILITIES } from "../src/domain/contracts/wire.js";
import { validatePack } from "../src/domain/planning/packValidator.js";
import { planLevel } from "../src/domain/planning/planner.js";
import { emptyProgress } from "../src/domain/planning/progress.js";
import { createDb } from "../src/infra/db/client.js";
import { acquireDataLock } from "../src/infra/dataLock.js";
import { placeholderPng, placeholderWav } from "../src/infra/devMedia.js";
import { LocalFilesystemStorage } from "../src/infra/storage/local.js";
import { ADMIN, authHeaders, bootServer, createChild, nextPack, registerDevice } from "./api_helpers.js";
import { ROOT, loadDemo } from "./helpers.js";

const plannerConfig = {
  level_length: 24,
  session_policy: { soft_minutes: 10, hard_minutes: 15 },
  now: new Date("2026-12-19T10:00:00Z"),
  planner: {
    max_slots_same_target: 8,
    max_new_skills_per_level: 1,
    max_new_skills_hard: 2,
    max_same_mechanic_run: 3,
    max_mechanic_share: 0.5,
    min_schemas: 2,
    min_mechanics: 3,
    min_new_skill_block: 4,
  },
};

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

async function bootListening() {
  const port = await freePort();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "najm-int-"));
  const { db, client } = await createDb();
  const storage = new LocalFilesystemStorage(root, `http://127.0.0.1:${port}/files`);
  await seedDemos({ db, storage, root: ROOT, devMedia: true });
  const app = await buildApp({ db, storage, adminToken: ADMIN, serveFiles: true });
  await app.listen({ host: "127.0.0.1", port });
  return { app, db, client, storage, port, base: `http://127.0.0.1:${port}` };
}

describe("25 — dev server pieces", () => {
  it("serves stored objects at /files/<content-addressed key> and nothing else", async () => {
    const { app, base } = await bootListening();
    try {
      const child = await (async () => {
        const r = await fetch(`${base}/v1/devices`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ install_id: crypto.randomUUID(), platform: "android", app_version: "1.0.0" }),
        });
        return (await r.json()) as { device_token: string };
      })();
      expect(child.device_token).toBeTruthy();
      const pngKey = `i/${crypto.createHash("sha256").update(placeholderPng("img.ar.word.batta")).digest("hex")}.png`;
      const ok = await fetch(`${base}/files/${pngKey}`);
      expect(ok.status).toBe(200);
      expect(ok.headers.get("content-type")).toBe("image/png");
      expect(ok.headers.get("cache-control")).toContain("immutable");
      const body = new Uint8Array(await ok.arrayBuffer());
      expect(Buffer.from(body).equals(Buffer.from(placeholderPng("img.ar.word.batta")))).toBe(true);
      for (const bad of ["/files/a/zzz.wav", "/files/..%2F..%2Fpackage.json", `/files/x/${"0".repeat(64)}.png`]) {
        expect((await fetch(`${base}${bad}`)).status).toBe(404);
      }
    } finally {
      await app.close();
    }
  });

  it("no /files route unless serveFiles is set", async () => {
    const { app } = await bootServer();
    const r = await app.inject({ method: "GET", url: `/files/i/${"0".repeat(64)}.png` });
    expect(r.statusCode).toBe(404);
    expect(r.json().error?.code).toBeUndefined(); // Fastify default 404, not our files handler
    await app.close();
  });

  it("data lock refuses a second live owner and takes over a stale one", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "najm-lock-"));
    const lockFile = path.join(dir, "najm.lock");
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.ppid, owner: "pnpm dev" }));
    expect(() => acquireDataLock(dir, "pnpm seed")).toThrow(/in use by "pnpm dev"/);
    fs.writeFileSync(lockFile, JSON.stringify({ pid: 2 ** 22 + 12345, owner: "crashed" }));
    const lock = acquireDataLock(dir, "pnpm seed");
    expect(JSON.parse(fs.readFileSync(lockFile, "utf8")).pid).toBe(process.pid);
    lock.release();
    expect(fs.existsSync(lockFile)).toBe(false);
  });

  it("asset upload rejects IDs that are not in the package manifest", async () => {
    const { app, db } = await bootServer();
    const [pkgRow] = await db.query.contentPackages.findMany();
    const boundary = "----najm";
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="aud.not.real.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
      Buffer.from(placeholderWav("x")),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const r = await app.inject({
      method: "POST",
      url: `/v1/admin/packages/${pkgRow!.id}/assets`,
      headers: { authorization: `Bearer ${ADMIN}`, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.message).toContain("aud.not.real");
    await app.close();
  });
});

describe("26 — seed --dev-media", () => {
  it("placeholder media is deterministic, well-formed and distinct per ID", () => {
    const w1 = placeholderWav("aud.ar.letter.ba.sound");
    expect(Buffer.from(w1).equals(Buffer.from(placeholderWav("aud.ar.letter.ba.sound")))).toBe(true);
    expect(Buffer.from(w1).equals(Buffer.from(placeholderWav("aud.ar.letter.ta.sound")))).toBe(false);
    expect(Buffer.from(w1.slice(0, 4)).toString("ascii")).toBe("RIFF");
    expect(Buffer.from(w1.slice(8, 12)).toString("ascii")).toBe("WAVE");
    expect(w1.byteLength).toBe(44 + 2 * Math.round(0.3 * 16000));
    const p = placeholderPng("img.ar.word.batta");
    expect(Array.from(p.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(Buffer.from(p).readUInt32BE(16)).toBe(256);
  });

  it("every manifest ID of both demos gets a file", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "najm-seed-"));
    const { db, client } = await createDb();
    const storage = new LocalFilesystemStorage(root, "http://example.test/files");
    const res = await seedDemos({ db, storage, root: ROOT, devMedia: true });
    for (const p of res.packages) {
      expect(p.media_uploaded).toBeGreaterThan(0);
      expect((await missingAssets(db, p.package_id)).missing).toEqual([]);
    }
    await client.close();
  });
});

describe("28 — Contract 1.1 light.expected_gain", () => {
  it("planner sets an integer expected_gain within [0, max_gain]; a new ar_kg_demo child expects 6", () => {
    const pkg = loadDemo("ar_kg_demo");
    for (const stage of ["kg1", "kg2"] as const) {
      for (let seed = 1; seed <= 20; seed++) {
        const r = planLevel({ id: crypto.randomUUID(), stage }, emptyProgress(), pkg, PHASE1_CAPABILITIES, plannerConfig, seed);
        const pack = (r as { pack: { light: { planet_before: number; max_gain: number; expected_gain?: number } } }).pack;
        const g = pack.light.expected_gain!;
        expect(Number.isInteger(g)).toBe(true);
        expect(g).toBeGreaterThanOrEqual(0);
        expect(g).toBeLessThanOrEqual(pack.light.max_gain);
        expect(g).toBe(6);
      }
    }
  });

  it("pack validator enforces 0 ≤ expected_gain ≤ max_gain and can require it", () => {
    const pkg = loadDemo("ar_kg_demo");
    const r = planLevel({ id: crypto.randomUUID(), stage: "kg2" }, emptyProgress(), pkg, PHASE1_CAPABILITIES, plannerConfig, 7);
    const pack = structuredClone(r!.pack) as unknown as { light: Record<string, number> };
    const opts = { stage: "kg2" as const, capabilities: PHASE1_CAPABILITIES, pkg, requireExpectedGain: true };
    expect(validatePack(pack, opts)).toEqual([]);
    pack.light["expected_gain"] = pack.light["max_gain"]! + 1;
    expect(validatePack(pack, opts).some((i) => i.path === "light.expected_gain")).toBe(true);
    delete pack.light["expected_gain"];
    expect(validatePack(pack, opts).some((i) => i.message.includes("Contract 1.1"))).toBe(true);
    expect(validatePack(pack, { ...opts, requireExpectedGain: false }).some((i) => i.path === "light.expected_gain")).toBe(false);
  });

  it("responses carry X-Najm-Contract 1.1 and a 1.0 client is still served", async () => {
    expect(CONTRACT_VERSION).toBe("1.1");
    const { app } = await bootServer();
    const { device_token } = await registerDevice(app);
    const child = await createChild(app, device_token, "kg1");
    const res = await app.inject({
      method: "POST",
      url: `/v1/children/${child.id}/level-packs/next`,
      headers: { ...authHeaders(device_token), "x-najm-contract": "1.0" },
      payload: { capabilities: { ...PHASE1_CAPABILITIES, contract_version: "1.0" }, after_pack_id: null },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-najm-contract"]).toBe("1.1");
    expect(typeof res.json().light.expected_gain).toBe("number");
    void nextPack;
    await app.close();
  });
});

describe("27 — smoke over real HTTP", () => {
  it("the full device → play → progress → prefetch → delete loop passes", async () => {
    const { app, base } = await bootListening();
    try {
      for (const stage of ["kg1", "kg2"] as const) {
        const { ok, steps } = await runSmoke({ baseUrl: base, adminToken: ADMIN, requireMedia: true, contentRoot: ROOT, stage });
        expect(ok, formatSteps(steps)).toBe(true);
        expect(steps.length).toBeGreaterThanOrEqual(16);
      }
    } finally {
      await app.close();
    }
  }, 60_000);
});
