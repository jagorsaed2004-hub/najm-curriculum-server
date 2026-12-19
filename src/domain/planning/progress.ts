import type { Stage } from "../contracts/content.js";

export interface SkillProgress {
  level: number;
  mastered: boolean;
  attempts: number;
  lastPractisedAt?: string;
  firstPractised: boolean;
  /** Optional richer history for expected-light / mastery projection. */
  attemptsWindow?: boolean[];
  practiceDays?: string[];
  firstTryStreak?: number;
}

export interface ChildProgress {
  skills: Record<string, SkillProgress>;
  planetLight: Record<string, number>;
  levelIndex: Record<string, number>;
}

export interface PlannerChild {
  id: string;
  stage: Stage;
}

export function skillState(progress: ChildProgress, code: string): SkillProgress {
  return (
    progress.skills[code] ?? {
      level: 1,
      mastered: false,
      attempts: 0,
      firstPractised: false,
    }
  );
}

export function emptyProgress(): ChildProgress {
  return { skills: {}, planetLight: {}, levelIndex: {} };
}
