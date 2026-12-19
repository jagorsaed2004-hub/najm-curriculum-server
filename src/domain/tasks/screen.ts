import type { SchemaName } from "../contracts/content.js";
import type {
  ClassifyBody,
  CompleteBody,
  OrderBody,
  PairBody,
  QuantityBody,
  ResolvedTask,
  SelectBody,
  TaskBody,
} from "../contracts/wire.js";

export function itemsOnScreen(schema: SchemaName, body: TaskBody): number {
  switch (schema) {
    case "select":
      return (body as SelectBody).options.length;
    case "pair": {
      const p = body as PairBody;
      return 2 * p.pairs.length + p.extra_b.length;
    }
    case "classify":
      return (body as ClassifyBody).items.length + (body as ClassifyBody).bins.length;
    case "order":
      return (body as OrderBody).items.length;
    case "quantity":
      return (body as QuantityBody).max;
    case "complete":
      return (body as CompleteBody).options.length;
    case "trace":
    case "create":
      return 1;
    default:
      return 0;
  }
}

export function taskItemsOnScreen(task: ResolvedTask): number {
  return itemsOnScreen(task.schema, task.task);
}
