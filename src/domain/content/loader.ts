import type {
  AudioRow,
  Exercise,
  ImageRow,
  Item,
  LoadedPackage,
  Manifest,
  PackageFiles,
  Planet,
  Skill,
} from "../contracts/content.js";
import { parseCsv } from "./csv.js";

export const PACKAGE_FILES = [
  "manifest.json",
  "skills.json",
  "planet_map.json",
  "items.json",
  "exercises.json",
  "audio_manifest.csv",
  "image_manifest.csv",
  "report.md",
] as const;

export interface RawPackageInput {
  "manifest.json": string;
  "skills.json": string;
  "planet_map.json": string;
  "items.json": string;
  "exercises.json": string;
  "audio_manifest.csv": string;
  "image_manifest.csv": string;
  "report.md"?: string;
}

function parseJson<T>(name: string, text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`invalid JSON in ${name}`);
  }
}

export function parsePackageFiles(input: RawPackageInput): PackageFiles {
  const manifest = parseJson<Manifest>("manifest.json", input["manifest.json"]);
  const skills = parseJson<{ skills: Skill[] }>("skills.json", input["skills.json"]).skills;
  const planets = parseJson<{ planets: Planet[] }>("planet_map.json", input["planet_map.json"]).planets;
  const items = parseJson<{ items: Item[] }>("items.json", input["items.json"]).items;
  const exercises = parseJson<{ exercises: Exercise[] }>("exercises.json", input["exercises.json"]).exercises;
  const audio = parseCsv(input["audio_manifest.csv"]) as unknown as AudioRow[];
  const images = parseCsv(input["image_manifest.csv"]) as unknown as ImageRow[];
  const files: PackageFiles = { manifest, skills, items, exercises, planets, audio, images };
  if (input["report.md"] !== undefined) files.report = input["report.md"];
  return files;
}

export function indexPackage(files: PackageFiles): LoadedPackage {
  const skills = new Map(files.skills.map((s) => [s.code, s]));
  const items = new Map(files.items.map((i) => [i.id, i]));
  const exercises = new Map(files.exercises.map((e) => [e.id, e]));
  const exercisesBySkill = new Map<string, Exercise[]>();
  for (const ex of files.exercises) {
    const list = exercisesBySkill.get(ex.skill) ?? [];
    list.push(ex);
    exercisesBySkill.set(ex.skill, list);
  }
  return {
    files,
    manifest: files.manifest,
    skills,
    items,
    exercises,
    exercisesBySkill,
    planets: files.planets,
    audio: new Map(files.audio.map((a) => [a.id, a])),
    images: new Map(files.images.map((im) => [im.id, im])),
  };
}

export function loadPackage(input: RawPackageInput): LoadedPackage {
  return indexPackage(parsePackageFiles(input));
}
