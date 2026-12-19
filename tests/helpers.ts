import fs from "node:fs";
import path from "node:path";
import { loadPackage } from "../src/domain/content/loader.js";
import { readPackageDir } from "../src/cli/read-package.js";
import type { LoadedPackage } from "../src/domain/contracts/content.js";

export const ROOT = path.resolve(import.meta.dirname, "..");

export function loadDemo(id: "ar_kg_demo" | "en_case_demo"): LoadedPackage {
  return loadPackage(filesOf(id));
}

export function filesOf(id: string) {
  const dir = path.join(ROOT, "content", id);
  const read = (n: string) => fs.readFileSync(path.join(dir, n), "utf8");
  return {
    "manifest.json": read("manifest.json"),
    "skills.json": read("skills.json"),
    "planet_map.json": read("planet_map.json"),
    "items.json": read("items.json"),
    "exercises.json": read("exercises.json"),
    "audio_manifest.csv": read("audio_manifest.csv"),
    "image_manifest.csv": read("image_manifest.csv"),
    "report.md": read("report.md"),
  };
}

export function loadDir(dir: string): LoadedPackage {
  const files = readPackageDir(dir);
  return {
    files,
    manifest: files.manifest,
    skills: new Map(files.skills.map((s) => [s.code, s])),
    items: new Map(files.items.map((i) => [i.id, i])),
    exercises: new Map(files.exercises.map((e) => [e.id, e])),
    exercisesBySkill: new Map(),
    planets: files.planets,
    audio: new Map(files.audio.map((a) => [a.id, a])),
    images: new Map(files.images.map((i) => [i.id, i])),
  };
}
