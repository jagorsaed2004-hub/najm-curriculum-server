/** Wire types — NAJM_CONTRACT.md v1.0. Unknown fields are ignored by consumers. */

import type { Face, HintPolicy, SchemaName, Stage } from "./content.js";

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
  light: { planet_before: number; max_gain: number };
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

/** Phase-1 installed mechanics from Contract §9. */
export const PHASE1_CAPABILITIES: Capabilities = {
  app_version: "1.0.0",
  contract_version: "1.0",
  platform: "android",
  mechanics: [
    { id: "listen_pick", schema: "select", version: 1, min_stage: "prek", motor: "tap", max_items: 6 },
    { id: "memory_cards", schema: "pair", version: 1, min_stage: "kg1", motor: "tap", max_items: 8 },
    { id: "drag_match", schema: "pair", version: 1, min_stage: "kg1", motor: "drag", max_items: 8 },
    { id: "feed_creature", schema: "quantity", version: 1, min_stage: "prek", motor: "tap", max_items: 6 },
  ],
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
