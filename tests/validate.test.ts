import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parsePackageFiles } from "../src/domain/content/loader.js";
import { validatePackage } from "../src/domain/content/validator.js";
import { normalizeZipEntries } from "../src/domain/content/zip.js";
import { ROOT, filesOf } from "./helpers.js";

function cloneDemo(id: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "najm-val-"));
  fs.cpSync(path.join(ROOT, "content", id), dir, { recursive: true });
  return dir;
}

function validateDir(dir: string) {
  const read = (n: string) => fs.readFileSync(path.join(dir, n), "utf8");
  return validatePackage(
    parsePackageFiles({
      "manifest.json": read("manifest.json"),
      "skills.json": read("skills.json"),
      "planet_map.json": read("planet_map.json"),
      "items.json": read("items.json"),
      "exercises.json": read("exercises.json"),
      "audio_manifest.csv": read("audio_manifest.csv"),
      "image_manifest.csv": read("image_manifest.csv"),
    }),
  );
}

describe("acceptance 1 — content validator", () => {
  it("passes both demo curricula via CLI", () => {
    for (const id of ["ar_kg_demo", "en_case_demo"]) {
      const out = execFileSync("pnpm", ["validate", `content/${id}`], { cwd: ROOT, encoding: "utf8" });
      expect(out).toContain("PASS");
    }
  });

  it("reports a word starting with ال", () => {
    const dir = cloneDemo("ar_kg_demo");
    const items = JSON.parse(fs.readFileSync(path.join(dir, "items.json"), "utf8"));
    const w = items.items.find((i: { id: string }) => i.id === "ar.word.batta");
    w.attrs.text = "البطة";
    fs.writeFileSync(path.join(dir, "items.json"), JSON.stringify(items));
    const r = validateDir(dir);
    expect(r.ok).toBe(false);
    expect(r.errors.some((e) => e.includes("starts with ال"))).toBe(true);
  });

  it("reports a missing audio id", () => {
    const dir = cloneDemo("ar_kg_demo");
    const items = JSON.parse(fs.readFileSync(path.join(dir, "items.json"), "utf8"));
    items.items[0].audio.name = "aud.does.not.exist";
    fs.writeFileSync(path.join(dir, "items.json"), JSON.stringify(items));
    const r = validateDir(dir);
    expect(r.errors.some((e) => e.includes("missing from manifest"))).toBe(true);
  });

  it("reports pairs greater than distinct letters", () => {
    const dir = cloneDemo("ar_kg_demo");
    const ex = JSON.parse(fs.readFileSync(path.join(dir, "exercises.json"), "utf8"));
    const pair = ex.exercises.find((e: { id: string }) => e.id === "ex.ar.review1.initial.pair.01");
    pair.levels[0].pairs = 4;
    fs.writeFileSync(path.join(dir, "exercises.json"), JSON.stringify(ex));
    const r = validateDir(dir);
    expect(r.errors.some((e) => e.includes("pairs > distinct letters"))).toBe(true);
  });

  it("reports planet light below 100", () => {
    const dir = cloneDemo("ar_kg_demo");
    const skills = JSON.parse(fs.readFileSync(path.join(dir, "skills.json"), "utf8"));
    skills.skills.find((s: { code: string }) => s.code === "AR.LETTER.GROUP1.SOUND").light = 1;
    fs.writeFileSync(path.join(dir, "skills.json"), JSON.stringify(skills));
    const r = validateDir(dir);
    expect(r.errors.some((e) => /light \d+ < 100/.test(e))).toBe(true);
  });

  it("marks an invalid zip package as invalid with a report", () => {
    const dir = cloneDemo("ar_kg_demo");
    const items = JSON.parse(fs.readFileSync(path.join(dir, "items.json"), "utf8"));
    items.items.find((i: { id: string; type: string }) => i.type === "word").attrs.text = "البطة";
    fs.writeFileSync(path.join(dir, "items.json"), JSON.stringify(items));
    const zipPath = path.join(os.tmpdir(), `najm-bad-${Date.now()}.zip`);
    execSync(`zip -qr ${zipPath} .`, { cwd: dir });
    const extracted = fs.mkdtempSync(path.join(os.tmpdir(), "najm-unz-"));
    execSync(`unzip -qo ${zipPath} -d ${extracted}`);
    const entries: Record<string, string> = {};
    const walk = (d: string, prefix = "") => {
      for (const name of fs.readdirSync(d)) {
        const p = path.join(d, name);
        if (fs.statSync(p).isDirectory()) walk(p, `${prefix}${name}/`);
        else entries[`${prefix}${name}`] = fs.readFileSync(p, "utf8");
      }
    };
    walk(extracted);
    const files = normalizeZipEntries(entries);
    const parsed = parsePackageFiles({
      "manifest.json": files["manifest.json"]!,
      "skills.json": files["skills.json"]!,
      "planet_map.json": files["planet_map.json"]!,
      "items.json": files["items.json"]!,
      "exercises.json": files["exercises.json"]!,
      "audio_manifest.csv": files["audio_manifest.csv"]!,
      "image_manifest.csv": files["image_manifest.csv"]!,
    });
    const report = validatePackage(parsed);
    const status = report.ok ? "valid" : "invalid";
    expect(status).toBe("invalid");
    expect(report.errors.length).toBeGreaterThan(0);
  });
});

void filesOf;
