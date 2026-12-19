import type { SchemaName } from "../contracts/content.js";
import type { SlotPhase } from "../contracts/wire.js";

export type RejectReason =
  | "no_installed_mechanic"
  | `generator_error:${string}`
  | "stage_filter"
  | "items_on_screen"
  | "mechanic_repeat"
  | "new_skill_cap"
  | "repetition_cap"
  | "variety_mechanic_run"
  | "variety_mechanic_share"
  | "skill_block"
  | "wrong_phase_pool";

export interface RejectedCandidate {
  skill?: string;
  exercise_id?: string;
  mechanic?: string;
  reason: RejectReason | string;
}

export interface SlotTrace {
  slot: number;
  phase: SlotPhase;
  skill: string;
  exercise_id: string;
  schema: SchemaName | string;
  mechanic: string;
  target: string;
  rejected: RejectedCandidate[];
}

export interface PlanTraceLog {
  code: "variety_unreachable" | "new_skill_cap_overridden";
  reason?: string;
  detail?: unknown;
}

export interface PlanTrace {
  slots: SlotTrace[];
  summary: {
    schema_histogram: Record<string, number>;
    mechanic_histogram: Record<string, number>;
    new_skills: string[];
    beats: Array<{ beat_id: string; expected_light: number; threshold: number }>;
    expected_light: number;
    planet_before: number;
    max_gain: number;
    logs: PlanTraceLog[];
  };
}

export function emptyTrace(): PlanTrace {
  return {
    slots: [],
    summary: {
      schema_histogram: {},
      mechanic_histogram: {},
      new_skills: [],
      beats: [],
      expected_light: 0,
      planet_before: 0,
      max_gain: 0,
      logs: [],
    },
  };
}
