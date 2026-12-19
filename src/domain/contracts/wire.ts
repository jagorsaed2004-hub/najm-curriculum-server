/** Wire types — NAJM_CONTRACT.md v1.0. Unknown fields are ignored by consumers. */

import type { Face, HintPolicy, SchemaName, Stage } from "./content.js";
import { REFERENCE_MECHANICS } from "./referenceMechanics.js";

export interface ItemRef {
  item: string;
  face: Face;
  object?: string;
}

export interface Prompt {
  audio: string[];
  show: ItemRef[];
}

export type SelectBody = { options: ItemRef[]; answer: string[] };
export type PairBody = { pairs: { a: ItemRef; b: ItemRef }[]; extra_b: ItemRef[] };
export type ClassifyBody = {
  bins: { id: string; label: ItemRef }[];
  items: { ref: ItemRef; bin: string }[];
};
export type OrderBody = { items: ItemRef[]; correct_order: string[]; dir: "rtl" | "ltr" };
export type QuantityBody = { target: number; object: ItemRef; max: number };
export type TraceBody = {
  target: ItemRef;
  tolerance: "wide" | "medium" | "tight";
  guides: "dotted" | "start_dot" | "none";
};
export type CompleteBody = { sequence: (ItemRef | null)[]; options: ItemRef[]; answer: string };
export type CreateBody = { theme: string };

export type TaskBody =
  | SelectBody
  | PairBody
  | ClassifyBody
  | OrderBody
  | QuantityBody
  | TraceBody
  | CompleteBody
  | CreateBody;

export interface ResolvedTask {
  task_id: string;
  exercise_id: string;
  skill: string;
  level: number;
  schema: SchemaName;
  mechanic: string;
  alt_mechanics: string[];
  hint: HintPolicy;
  timer_s: number | null;
  prompt: Prompt;
  task: TaskBody;
}

export type SlotPhase = "warmup" | "core" | "practice" | "review" | "boss";

export interface LevelSlot {
  slot: number;
  phase: SlotPhase;
  skill: string;
  variants: { easier: ResolvedTask; normal: ResolvedTask; harder: ResolvedTask };
}

export interface PackAsset {
  id: string;
  kind: "audio" | "image";
  url: string | null;
  sha256: string | null;
  bytes: number;
  text?: string;
}

export interface LevelPack {
  pack_id: string;
  child_id: string;
  planet_id: string;
  level_index: number;
  created_at: string;
  expires_at: string;
  content: { curriculum_id: string; version: string };
  lang: "ar" | "en";
  dir: "rtl" | "ltr";
  numeral_system: "ar" | "latin";
  session_policy: { soft_minutes: number; hard_minutes: number };
  /** Contract 1.1: expected_gain is optional on the wire (older packs/examples lack it); the planner always sets it. */
  light: { planet_before: number; max_gain: number; expected_gain?: number };
  items: Record<string, unknown>;
  assets: PackAsset[];
  slots: LevelSlot[];
  rewards: { after_slot: number; type: string; reward_id: string }[];
  story_beats: { after_slot: number; beat_id: string }[];
}

export interface MechanicCapability {
  id: string;
  schema: SchemaName;
  version: number;
  min_stage: Stage;
  motor: "tap" | "drag" | "trace";
  max_items: number;
}

export interface Capabilities {
  app_version: string;
  contract_version: string;
  platform: string;
  mechanics: MechanicCapability[];
  faces: Face[];
}

export type Interaction =
  | { kind: "choose"; item: string }
  | { kind: "match"; a: string; b: string }
  | { kind: "drop"; item: string; bin: string }
  | { kind: "arrange"; order: string[] }
  | { kind: "count"; n: number }
  | { kind: "trace"; score: number; strokes: number }
  | { kind: "done" };

export interface Judgement {
  correct: boolean;
}

/** Phase-1 / reference capabilities (Constitution A.11 + Unity §6). */
export const PHASE1_CAPABILITIES: Capabilities = {
  app_version: "1.0.0",
  contract_version: "1.1",
  platform: "android",
  mechanics: REFERENCE_MECHANICS,
  faces: [
    "glyph",
    "glyph.initial",
    "glyph.medial",
    "glyph.final",
    "upper",
    "lower",
    "text",
    "image",
    "numeral",
    "quantity",
    "audio.name",
    "audio.sound",
  ],
};

/** Alias used by validator config and acceptance tests 20–22. */
export const REFERENCE_CAPABILITIES = PHASE1_CAPABILITIES;
