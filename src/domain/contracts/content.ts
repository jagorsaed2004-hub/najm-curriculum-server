/** Content model types — NAJM_CONTENT_CONSTITUTION.md v1.0 */

export type Stage = "prek" | "kg1" | "kg2";
export type Lang = "ar" | "en" | "none";
export type ItemType = "letter" | "word" | "number" | "shape" | "color" | "object";
export type Gender = "m" | "f" | "none";
export type Face =
  | "glyph"
  | "glyph.initial"
  | "glyph.medial"
  | "glyph.final"
  | "upper"
  | "lower"
  | "text"
  | "image"
  | "numeral"
  | "quantity"
  | "audio.name"
  | "audio.sound";

export type SchemaName =
  | "select"
  | "pair"
  | "classify"
  | "order"
  | "quantity"
  | "trace"
  | "complete"
  | "create";

export type GeneratorName =
  | "listen_identify"
  | "letter_at_position"
  | "same_item_faces"
  | "numeral_quantity"
  | "count_to"
  | "category_membership"
  | "odd_one_out"
  | "sequence"
  | "pattern"
  | "missing_letter"
  | "trace_glyph"
  | "free_draw";

export type DistractorBand = "far" | "mid" | "near";
export type HintPolicy = "after_1_error" | "after_2_errors" | "on_request";
export type LetterPosition = "initial" | "medial" | "final";

export const STAGES: Stage[] = ["prek", "kg1", "kg2"];

export const GEN_SCHEMAS: Record<GeneratorName, SchemaName[]> = {
  listen_identify: ["select"],
  letter_at_position: ["select", "pair"],
  same_item_faces: ["pair", "select"],
  numeral_quantity: ["pair", "select"],
  count_to: ["quantity"],
  category_membership: ["classify", "select"],
  odd_one_out: ["select"],
  sequence: ["order"],
  pattern: ["complete"],
  missing_letter: ["complete"],
  trace_glyph: ["trace"],
  free_draw: ["create"],
};

export const LIMITS = {
  options: { prek: [2, 3], kg1: [2, 4], kg2: [2, 6] },
  pairs: { prek: [2, 3], kg1: [2, 4], kg2: [2, 6] },
  target_max: { prek: [1, 5], kg1: [1, 10], kg2: [1, 20] },
} as const;

export const SCREEN: Record<Stage, number> = { prek: 4, kg1: 6, kg2: 8 };
export const DIST: Record<Stage, DistractorBand[]> = {
  prek: ["far", "mid"],
  kg1: ["far", "mid", "near"],
  kg2: ["far", "mid", "near"],
};
export const HINT: Record<Stage, HintPolicy[]> = {
  prek: ["after_1_error"],
  kg1: ["after_1_error", "after_2_errors"],
  kg2: ["after_1_error", "after_2_errors", "on_request"],
};
export const PREFIX: Record<string, string> = {
  AR: "arabic",
  EN: "english",
  MATH: "math",
  COG: "cognitive",
  SEL: "sel",
  WORLD: "world",
};

export const SHARED_FEEDBACK = [
  "aud.fb.correct_1",
  "aud.fb.correct_2",
  "aud.fb.correct_3",
  "aud.fb.try_again_1",
  "aud.fb.try_again_2",
  "aud.fb.hint",
] as const;

export interface ItemAudio {
  name: string;
  sound?: string;
}

export interface Item {
  id: string;
  type: ItemType;
  lang: Lang;
  stage_min: Stage;
  audio: ItemAudio;
  image?: string;
  gender: Gender;
  tags?: string[];
  similar?: string[];
  flags?: string[];
  attrs: Record<string, unknown>;
}

export interface Skill {
  code: string;
  title_ar?: string;
  domain: string;
  stage: Stage;
  prereqs: string[];
  mastery: { accuracy: number; distinct_days: number };
  light: number;
}

export interface LevelDef {
  level: number;
  options?: number;
  pairs?: number;
  count?: number;
  distractors?: DistractorBand;
  extra_b?: number;
  hint: HintPolicy;
  timer_s?: number;
  tolerance?: "wide" | "medium" | "tight";
  guides?: "dotted" | "start_dot" | "none";
  target_max?: number;
}

export interface ExercisePrompt {
  sequence?: string[];
  by_gender?: { m: string[]; f: string[] };
}

export interface Exercise {
  id: string;
  skill: string;
  schema: SchemaName;
  generator: { name: GeneratorName; params: Record<string, unknown> };
  prompt: ExercisePrompt;
  levels: LevelDef[];
}

export interface Planet {
  id: string;
  skills: string[];
}

export interface Manifest {
  curriculum_id: string;
  version: string;
  spec_version: string;
  lang: "ar" | "en";
  stages: Stage[];
  numeral_system: "ar" | "latin";
  source?: string;
  produced_by?: string;
}

export interface AudioRow {
  id: string;
  text: string;
  lang: string;
  voice: string;
  style: string;
  purpose: string;
  flags: string;
}

export interface ImageRow {
  id: string;
  prompt: string;
  item: string;
}

export interface PackageFiles {
  manifest: Manifest;
  skills: Skill[];
  items: Item[];
  exercises: Exercise[];
  planets: Planet[];
  audio: AudioRow[];
  images: ImageRow[];
  report?: string;
}

export interface LoadedPackage {
  files: PackageFiles;
  manifest: Manifest;
  skills: Map<string, Skill>;
  items: Map<string, Item>;
  exercises: Map<string, Exercise>;
  exercisesBySkill: Map<string, Exercise[]>;
  planets: Planet[];
  audio: Map<string, AudioRow>;
  images: Map<string, ImageRow>;
}

export function stageIndex(s: Stage): number {
  return STAGES.indexOf(s);
}

export function stageAtMost(itemMin: Stage, skillStage: Stage): boolean {
  return stageIndex(itemMin) <= stageIndex(skillStage);
}

export function isAmbiguous(item: Item): boolean {
  return (item.flags ?? []).includes("ambiguous");
}

export function itemCategory(item: Item): string | undefined {
  const cat = item.attrs["category"];
  return typeof cat === "string" ? cat : undefined;
}

export function itemTags(item: Item): string[] {
  return item.tags ?? [];
}

export function wordLetters(item: Item): string[] {
  const letters = item.attrs["letters"];
  return Array.isArray(letters) ? (letters as string[]) : [];
}

export function lettersAtPosition(item: Item, position: LetterPosition): Set<string> {
  const L = wordLetters(item);
  if (L.length === 0) return new Set();
  if (position === "initial") return new Set([L[0]!]);
  if (position === "final") return new Set([L[L.length - 1]!]);
  return new Set(L.slice(1, -1));
}

export function letterGlyph(item: Item): string {
  const g = item.attrs["glyph"];
  return typeof g === "string" ? g : "";
}

export function numberValue(item: Item): number {
  const v = item.attrs["value"];
  return typeof v === "number" ? v : Number.NaN;
}
