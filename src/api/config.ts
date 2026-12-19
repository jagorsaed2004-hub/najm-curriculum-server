import { REFERENCE_MECHANICS } from "../domain/contracts/referenceMechanics.js";

export const CONTRACT_VERSION = "1.0";

export const DEFAULT_REMOTE_CONFIG = {
  session_policy: { soft_minutes: 10, hard_minutes: 15 },
  level_length: { min: 20, max: 30, default: 24 },
  season: { id: "none", active: false },
  min_app_version: "1.0.0",
  flags: {},
  practice_timezone: "Africa/Cairo",
  validator: {
    reference_mechanics: REFERENCE_MECHANICS,
  },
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

export const DEFAULT_PARENT_SETTINGS = {
  daily_limit_minutes: 30,
  session_soft_minutes: 10,
  sound: true,
  consents: { detailed_progress: true, improvement_analytics: false },
};

export function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map((x) => parseInt(x, 10) || 0);
  const pb = b.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}
