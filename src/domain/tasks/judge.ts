import type { SchemaName } from "../contracts/content.js";
import type {
  ClassifyBody,
  CompleteBody,
  Interaction,
  Judgement,
  OrderBody,
  PairBody,
  QuantityBody,
  ResolvedTask,
  SelectBody,
  TraceBody,
} from "../contracts/wire.js";

export function judge(task: ResolvedTask, interaction: Interaction): Judgement {
  return { correct: judgeSchema(task.schema, task.task, interaction) };
}

function judgeSchema(schema: SchemaName, body: ResolvedTask["task"], interaction: Interaction): boolean {
  switch (schema) {
    case "select": {
      if (interaction.kind !== "choose") return false;
      return (body as SelectBody).answer.includes(interaction.item);
    }
    case "pair": {
      if (interaction.kind !== "match") return false;
      return (body as PairBody).pairs.some((p) => p.a.item === interaction.a && p.b.item === interaction.b);
    }
    case "classify": {
      if (interaction.kind !== "drop") return false;
      return (body as ClassifyBody).items.some((it) => it.ref.item === interaction.item && it.bin === interaction.bin);
    }
    case "order": {
      if (interaction.kind !== "arrange") return false;
      const want = (body as OrderBody).correct_order;
      return want.length === interaction.order.length && want.every((id, i) => id === interaction.order[i]);
    }
    case "quantity": {
      if (interaction.kind !== "count") return false;
      return interaction.n === (body as QuantityBody).target;
    }
    case "trace": {
      if (interaction.kind !== "trace") return false;
      return interaction.score >= 0.6;
    }
    case "complete": {
      if (interaction.kind !== "choose") return false;
      return interaction.item === (body as CompleteBody).answer;
    }
    case "create":
      return interaction.kind === "done";
    default:
      return false;
  }
}

export type { TraceBody };
