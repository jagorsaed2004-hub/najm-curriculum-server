import type { MechanicCapability } from "./wire.js";

/** Constitution A.11 / Unity Phase-1 reference mechanics (validator + default test caps). */
export const REFERENCE_MECHANICS: MechanicCapability[] = [
  { id: "listen_pick", schema: "select", version: 1, min_stage: "prek", motor: "tap", max_items: 6 },
  { id: "basket_drop", schema: "select", version: 1, min_stage: "prek", motor: "drag", max_items: 4 },
  { id: "memory_cards", schema: "pair", version: 1, min_stage: "kg1", motor: "tap", max_items: 8 },
  { id: "drag_match", schema: "pair", version: 1, min_stage: "kg1", motor: "drag", max_items: 8 },
  { id: "feed_creature", schema: "quantity", version: 1, min_stage: "prek", motor: "tap", max_items: 6 },
];
