import { stageIndex, type SchemaName, type Stage } from "../contracts/content.js";
import type { Capabilities, MechanicCapability } from "../contracts/wire.js";

export function compatibleMechanics(
  caps: Capabilities,
  schema: SchemaName,
  stage: Stage,
  onScreen: number,
): MechanicCapability[] {
  return caps.mechanics.filter(
    (m) => m.schema === schema && stageIndex(m.min_stage) <= stageIndex(stage) && m.max_items >= onScreen,
  );
}

export function pickMechanic(
  caps: Capabilities,
  schema: SchemaName,
  stage: Stage,
  onScreen: number,
  recent: string[],
): { mechanic: string; alt: string[] } | null {
  const ok = compatibleMechanics(caps, schema, stage, onScreen);
  if (ok.length === 0) return null;
  const avoid = new Set(recent.slice(-2));
  const preferred = ok.filter((m) => !avoid.has(m.id));
  const pool = preferred.length > 0 ? preferred : ok;
  const chosen = pool[0]!;
  const alt = ok.filter((m) => m.id !== chosen.id).map((m) => m.id);
  return { mechanic: chosen.id, alt };
}

export function schemaHasMechanic(caps: Capabilities, schema: SchemaName, stage: Stage): boolean {
  return caps.mechanics.some((m) => m.schema === schema && stageIndex(m.min_stage) <= stageIndex(stage));
}
