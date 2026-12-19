import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadPackage, type RawPackageInput } from "../domain/content/loader.js";
import type { LoadedPackage } from "../domain/contracts/content.js";
import { PHASE1_CAPABILITIES, type Interaction, type LevelPack, type ResolvedTask } from "../domain/contracts/wire.js";
import { validatePack } from "../domain/planning/packValidator.js";

/**
 * End-to-end smoke over real HTTP (brief §7 test 27). Plays the role Unity will play:
 * device → child → next → download + verify assets → play the whole pack as events → progress → prefetch → cleanup.
 * Stops at the first failed step.
 */

export interface SmokeStep {
  step: string;
  ok: boolean;
  detail: string;
  ms: number;
}

export interface SmokeOptions {
  baseUrl: string; // e.g. http://127.0.0.1:8787
  adminToken?: string; // enables the 426 check (restores the config afterwards)
  requireMedia?: boolean; // fail if any pack asset has url null
  contentRoot?: string; // where content/<curriculum_id> lives, for pack validation
  stage?: "prek" | "kg1" | "kg2";
}

class StepFailed extends Error {}

const APP_VERSION = "1.0.0";
const CONTRACT = "1.1";

function loadContent(root: string, curriculumId: string): LoadedPackage | null {
  const dir = path.join(root, "content", curriculumId);
  if (!fs.existsSync(dir)) return null;
  const read = (n: string) => fs.readFileSync(path.join(dir, n), "utf8");
  const input: RawPackageInput = {
    "manifest.json": read("manifest.json"),
    "skills.json": read("skills.json"),
    "planet_map.json": read("planet_map.json"),
    "items.json": read("items.json"),
    "exercises.json": read("exercises.json"),
    "audio_manifest.csv": read("audio_manifest.csv"),
    "image_manifest.csv": read("image_manifest.csv"),
  };
  return loadPackage(input);
}

/** The interactions a child who answers everything right on the first try would produce. */
export function correctInteractions(task: ResolvedTask): Interaction[] {
  const body = task.task as unknown as Record<string, unknown>;
  switch (task.schema) {
    case "select":
    case "complete": {
      const ans = body["answer"];
      const id = Array.isArray(ans) ? String(ans[0]) : String(ans);
      return [{ kind: "choose", item: id }];
    }
    case "pair":
      return (body["pairs"] as Array<{ a: { item: string }; b: { item: string } }>).map((p) => ({
        kind: "match",
        a: p.a.item,
        b: p.b.item,
      }));
    case "quantity":
      return [{ kind: "count", n: Number(body["target"]) }];
    case "order":
      return [{ kind: "arrange", order: (body["correct_order"] as string[]).slice() }];
    case "classify":
      return (body["items"] as Array<{ ref: { item: string }; bin: string }>).map((it) => ({
        kind: "drop",
        item: it.ref.item,
        bin: it.bin,
      }));
    case "trace":
      return [{ kind: "trace", score: 0.9, strokes: 1 }];
    default:
      return [{ kind: "done" }];
  }
}

export async function runSmoke(opts: SmokeOptions): Promise<{ ok: boolean; steps: SmokeStep[] }> {
  const base = opts.baseUrl.replace(/\/$/, "");
  const steps: SmokeStep[] = [];
  let token = "";

  async function call(method: string, p: string, body?: unknown, extra: Record<string, string> = {}) {
    const headers: Record<string, string> = {
      "X-Najm-Contract": CONTRACT,
      "X-App-Version": APP_VERSION,
      ...extra,
    };
    if (token && !extra["Authorization"]) headers["Authorization"] = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const init: RequestInit = { method, headers };
    if (body !== undefined) init.body = JSON.stringify(body);
    const res = await fetch(`${base}${p}`, init);
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, json: json as Record<string, unknown>, header: (h: string) => res.headers.get(h) };
  }

  async function step(name: string, fn: () => Promise<string>) {
    const t0 = Date.now();
    try {
      const detail = await fn();
      steps.push({ step: name, ok: true, detail, ms: Date.now() - t0 });
    } catch (e) {
      steps.push({ step: name, ok: false, detail: e instanceof Error ? e.message : String(e), ms: Date.now() - t0 });
      throw new StepFailed(name);
    }
  }

  function expect(cond: unknown, msg: string): asserts cond {
    if (!cond) throw new Error(msg);
  }

  const stage = opts.stage ?? "kg1";
  let childId = "";
  let pack!: LevelPack;
  let progressBefore = 0;

  try {
    await step("POST /devices", async () => {
      const r = await call("POST", "/v1/devices", {
        install_id: crypto.randomUUID(),
        platform: "android",
        app_version: APP_VERSION,
      });
      expect(r.status === 201, `status ${r.status}`);
      expect(r.header("x-najm-contract") === CONTRACT, `X-Najm-Contract = ${r.header("x-najm-contract")}`);
      token = String(r.json["device_token"] ?? "");
      expect(token.length >= 32, "no device_token");
      return `device ${String(r.json["device_id"]).slice(0, 8)}…, contract ${CONTRACT}`;
    });

    await step("auth required", async () => {
      const r = await call("GET", "/v1/children", undefined, { Authorization: "Bearer not-a-token" });
      expect(r.status === 401, `bad token gave ${r.status}`);
      return "401 for a bad token";
    });

    await step("GET /config", async () => {
      const r = await call("GET", "/v1/config");
      expect(r.status === 200, `status ${r.status}`);
      const sp = r.json["session_policy"] as { soft_minutes?: number } | undefined;
      expect(typeof sp?.soft_minutes === "number", "no session_policy");
      return `soft ${sp!.soft_minutes} min, min_app_version ${String(r.json["min_app_version"])}`;
    });

    await step("POST /children", async () => {
      const r = await call("POST", "/v1/children", { nickname: "smoke", stage, avatar_id: "av_01" });
      expect(r.status === 201, `status ${r.status}`);
      childId = String(r.json["id"]);
      return `child ${childId.slice(0, 8)}… (${stage})`;
    });

    await step("next level pack", async () => {
      const r = await call("POST", `/v1/children/${childId}/level-packs/next`, {
        capabilities: PHASE1_CAPABILITIES,
        after_pack_id: null,
      });
      expect(r.status === 200, `status ${r.status} — did you run pnpm seed?`);
      pack = r.json as unknown as LevelPack;
      expect(typeof pack.light?.expected_gain === "number", "pack.light.expected_gain missing (Contract 1.1)");
      const mechs = new Set(pack.slots.map((s) => s.variants.normal.mechanic));
      return `${pack.slots.length} slots, planet ${pack.planet_id}, mechanics ${[...mechs].join("/")}, light +${pack.light.expected_gain} expected (max ${pack.light.max_gain})`;
    });

    await step("pack validator", async () => {
      const pkg = loadContent(opts.contentRoot ?? process.cwd(), pack.content.curriculum_id);
      const sameVersion = pkg?.manifest.version === pack.content.version;
      const issues = validatePack(pack, {
        stage,
        capabilities: PHASE1_CAPABILITIES,
        ...(sameVersion && pkg ? { pkg } : {}),
        requireExpectedGain: true,
      });
      expect(issues.length === 0, issues.slice(0, 5).map((i) => `${i.path}: ${i.message}`).join("; "));
      return sameVersion ? "0 issues (with content)" : "0 issues (shape only: local content version differs)";
    });

    await step("download + verify assets", async () => {
      let ok = 0;
      let bytes = 0;
      const missing: string[] = [];
      for (const a of pack.assets) {
        if (!a.url) {
          missing.push(a.id);
          continue;
        }
        const res = await fetch(a.url);
        expect(res.status === 200, `${a.id}: HTTP ${res.status} for ${a.url}`);
        const buf = new Uint8Array(await res.arrayBuffer());
        const sha = crypto.createHash("sha256").update(buf).digest("hex");
        expect(sha === a.sha256, `${a.id}: sha256 mismatch`);
        expect(buf.byteLength === a.bytes, `${a.id}: ${buf.byteLength} bytes, pack says ${a.bytes}`);
        ok++;
        bytes += buf.byteLength;
      }
      if (opts.requireMedia) expect(missing.length === 0, `${missing.length} assets have no file (run pnpm seed --dev-media)`);
      return `${ok}/${pack.assets.length} verified (${(bytes / 1024).toFixed(0)} KB)${missing.length ? `, ${missing.length} placeholders without file` : ""}`;
    });

    await step("progress before play", async () => {
      const r = await call("GET", `/v1/children/${childId}/progress`);
      expect(r.status === 200, `status ${r.status}`);
      const planets = r.json["planets"] as Array<{ id: string; light: number }>;
      progressBefore = planets.find((p) => p.id === pack.planet_id)?.light ?? 0;
      expect(progressBefore === pack.light.planet_before, `progress ${progressBefore} ≠ pack.planet_before ${pack.light.planet_before}`);
      return `${pack.planet_id} light ${progressBefore}`;
    });

    // Build the whole level as events: a child who gets everything right first try.
    const sessionId = crypto.randomUUID();
    const t0 = Date.now();
    let tick = 0;
    const ts = () => new Date(t0 + 1000 * tick++).toISOString().replace(/\.\d{3}Z$/, "Z");
    const evs: Array<Record<string, unknown>> = [];
    const ev = (type: string, payload: Record<string, unknown>) =>
      evs.push({ event_id: crypto.randomUUID(), type, ts: ts(), child_id: childId, pack_id: pack.pack_id, session_id: sessionId, payload });
    ev("session_started", { app_version: APP_VERSION, slot: 1 });
    for (const slot of pack.slots) {
      const task = slot.variants.normal;
      ev("slot_started", { slot: slot.slot, variant: "normal", task_id: task.task_id, mechanic: task.mechanic });
      for (const interaction of correctInteractions(task)) {
        ev("attempt", { slot: slot.slot, task_id: task.task_id, interaction, correct: true, ms: 1500, hint_shown: false });
      }
      ev("slot_completed", { slot: slot.slot, task_id: task.task_id, errors: 0, first_try: true, hints: 0, ms: 9000 });
      for (const rw of pack.rewards.filter((r) => r.after_slot === slot.slot)) ev("reward_shown", { reward_id: rw.reward_id });
      for (const b of pack.story_beats.filter((x) => x.after_slot === slot.slot)) ev("story_beat_shown", { beat_id: b.beat_id });
    }
    ev("level_completed", { slots: pack.slots.length, minutes: 12 });
    ev("session_ended", { reason: "level_done", slot: pack.slots.length, minutes: 12 });

    await step("POST /events (whole level)", async () => {
      let accepted = 0;
      for (let i = 0; i < evs.length; i += 200) {
        const r = await call("POST", "/v1/events", { events: evs.slice(i, i + 200) });
        expect(r.status === 200, `status ${r.status}`);
        const rej = r.json["rejected"] as unknown[];
        expect(rej.length === 0, `rejected: ${JSON.stringify(rej.slice(0, 3))}`);
        accepted += (r.json["accepted"] as unknown[]).length;
      }
      expect(accepted === evs.length, `accepted ${accepted}/${evs.length}`);
      return `${evs.length} accepted, 0 rejected`;
    });

    let lightAfter = 0;
    await step("progress = before + expected_gain", async () => {
      const r = await call("GET", `/v1/children/${childId}/progress`);
      const planets = r.json["planets"] as Array<{ id: string; light: number }>;
      lightAfter = planets.find((p) => p.id === pack.planet_id)?.light ?? 0;
      const preview = pack.light.planet_before + (pack.light.expected_gain ?? 0);
      expect(lightAfter >= preview, `server light ${lightAfter} < Unity preview ${preview}: the planet would dim after sync`);
      expect(lightAfter <= pack.light.planet_before + pack.light.max_gain, `server light ${lightAfter} > before + max_gain`);
      const rewards = r.json["rewards"] as string[];
      expect(pack.rewards.every((rw) => rewards.includes(rw.reward_id)), "shown rewards not owned");
      return `light ${pack.light.planet_before} → ${lightAfter} (preview ${preview}), rewards ${rewards.length}`;
    });

    await step("re-post events (idempotent)", async () => {
      const r = await call("POST", "/v1/events", { events: evs.slice(0, 200) });
      expect(r.status === 200 && (r.json["rejected"] as unknown[]).length === 0, "duplicate batch rejected");
      const p = await call("GET", `/v1/children/${childId}/progress`);
      const light = (p.json["planets"] as Array<{ id: string; light: number }>).find((x) => x.id === pack.planet_id)?.light;
      expect(light === lightAfter, `light changed on duplicates: ${lightAfter} → ${light}`);
      return "no change";
    });

    let prefetchId = "";
    await step("prefetch next (after_pack_id)", async () => {
      const r = await call("POST", `/v1/children/${childId}/level-packs/next`, {
        capabilities: PHASE1_CAPABILITIES,
        after_pack_id: pack.pack_id,
      });
      expect(r.status === 200, `status ${r.status}`);
      const p2 = r.json as unknown as LevelPack;
      expect(p2.pack_id !== pack.pack_id, "prefetch returned the same pack");
      const issues = validatePack(p2, { stage, capabilities: PHASE1_CAPABILITIES, requireExpectedGain: true });
      expect(issues.length === 0, issues.slice(0, 3).map((i) => i.message).join("; "));
      prefetchId = p2.pack_id;
      return `level ${p2.level_index}, ${p2.slots.length} slots`;
    });

    await step("next is idempotent", async () => {
      const r = await call("POST", `/v1/children/${childId}/level-packs/next`, {
        capabilities: PHASE1_CAPABILITIES,
        after_pack_id: pack.pack_id,
      });
      expect((r.json as unknown as LevelPack).pack_id === prefetchId, "same after_pack_id gave a different pack");
      const g = await call("GET", `/v1/children/${childId}/level-packs/${pack.pack_id}`);
      expect(g.status === 200 && (g.json as unknown as LevelPack).pack_id === pack.pack_id, "re-download failed");
      return "same pack twice; re-download OK";
    });

    await step("parent report", async () => {
      const r = await call("GET", `/v1/parent/children/${childId}/report?range=7d`);
      expect(r.status === 200, `status ${r.status}`);
      return `keys: ${Object.keys(r.json).join(", ")}`;
    });

    if (opts.adminToken) {
      await step("426 below min_app_version", async () => {
        const admin = { Authorization: `Bearer ${opts.adminToken}` };
        const cfg = await call("GET", "/v1/config");
        const prev = String(cfg.json["min_app_version"] ?? "1.0.0");
        const set = await call("PATCH", "/v1/admin/config", { min_app_version: "99.0.0" }, admin);
        expect(set.status === 200, `admin PATCH status ${set.status} (wrong ADMIN_TOKEN?)`);
        try {
          const r = await call("GET", `/v1/children`);
          expect(r.status === 426, `expected 426, got ${r.status}`);
          expect((r.json["error"] as { code?: string })?.code === "app_too_old", "error code is not app_too_old");
        } finally {
          await call("PATCH", "/v1/admin/config", { min_app_version: prev }, admin);
        }
        return `426 app_too_old; restored ${prev}`;
      });
    }

    await step("DELETE child (cleanup)", async () => {
      const r = await call("DELETE", `/v1/children/${childId}`);
      expect(r.status === 204, `status ${r.status}`);
      const p = await call("GET", `/v1/children/${childId}/progress`);
      expect(p.status === 404, `progress after delete: ${p.status}`);
      childId = "";
      return "child, events and progress erased";
    });
  } catch (e) {
    if (!(e instanceof StepFailed)) throw e;
    if (childId) await call("DELETE", `/v1/children/${childId}`).catch(() => undefined);
  }
  return { ok: steps.every((s) => s.ok), steps };
}

export function formatSteps(steps: SmokeStep[]): string {
  const w = Math.max(...steps.map((s) => s.step.length));
  return steps
    .map((s) => `${s.ok ? "PASS" : "FAIL"}  ${s.step.padEnd(w)}  ${String(s.ms).padStart(5)}ms  ${s.detail}`)
    .join("\n");
}
