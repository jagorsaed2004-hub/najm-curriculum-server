import { OpenAPIRegistry, OpenApiGeneratorV3, extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { stringify } from "yaml";

extendZodWithOpenApi(z);

const ErrorBody = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

const Child = z.object({
  id: z.string().uuid(),
  nickname: z.string(),
  stage: z.enum(["prek", "kg1", "kg2"]),
  avatar_id: z.string(),
  created_at: z.string(),
});

const registry = new OpenAPIRegistry();

// ---- Wire objects (NAJM_CONTRACT.md §4–§10). Unknown fields must be ignored by clients (§3). ----
const Stage = z.enum(["prek", "kg1", "kg2"]);
const Face = z.enum([
  "glyph", "glyph.initial", "glyph.medial", "glyph.final", "upper", "lower",
  "text", "image", "numeral", "quantity", "audio.name", "audio.sound",
]);
const ItemRef = registry.register(
  "ItemRef",
  z.object({ item: z.string(), face: Face, object: z.string().optional() }).openapi({ description: "Contract §4" }),
);
const ResolvedTask = registry.register(
  "ResolvedTask",
  z
    .object({
      task_id: z.string().uuid(),
      exercise_id: z.string(),
      skill: z.string(),
      level: z.number().int(),
      schema: z.enum(["select", "pair", "classify", "order", "quantity", "trace", "complete", "create"]),
      mechanic: z.string(),
      alt_mechanics: z.array(z.string()),
      hint: z.enum(["after_1_error", "after_2_errors", "on_request"]),
      timer_s: z.number().nullable(),
      prompt: z.object({ audio: z.array(z.string()), show: z.array(ItemRef) }),
      task: z.record(z.string(), z.unknown()).openapi({ description: "Schema body, Contract §5 table (select/pair/classify/order/quantity/trace/complete/create)" }),
    })
    .openapi({ description: "Contract §5" }),
);
const PackAsset = registry.register(
  "PackAsset",
  z.object({
    id: z.string(),
    kind: z.enum(["audio", "image"]),
    url: z.string().nullable().openapi({ description: "null = no file yet (dev placeholder, Contract §6)" }),
    sha256: z.string().nullable(),
    bytes: z.number().int(),
    text: z.string().optional().openapi({ description: "audio only: the spoken line" }),
  }),
);
const Light = registry.register(
  "PackLight",
  z.object({
    planet_before: z.number(),
    max_gain: z.number().openapi({ description: "most light this level could award" }),
    expected_gain: z
      .number()
      .int()
      .optional()
      .openapi({ description: "Contract 1.1: light the child will most likely gain; Unity previews with this, never max_gain" }),
  }),
);
const LevelPack = registry.register(
  "LevelPack",
  z
    .object({
      pack_id: z.string().uuid(),
      child_id: z.string().uuid(),
      planet_id: z.string(),
      level_index: z.number().int(),
      created_at: z.string(),
      expires_at: z.string(),
      content: z.object({ curriculum_id: z.string(), version: z.string() }),
      lang: z.enum(["ar", "en"]),
      dir: z.enum(["rtl", "ltr"]),
      numeral_system: z.enum(["ar", "latin"]),
      session_policy: z.object({ soft_minutes: z.number(), hard_minutes: z.number() }),
      light: Light,
      items: z.record(z.string(), z.record(z.string(), z.unknown())),
      assets: z.array(PackAsset),
      slots: z.array(
        z.object({
          slot: z.number().int(),
          phase: z.enum(["warmup", "core", "practice", "review", "boss"]),
          skill: z.string(),
          variants: z.object({ easier: ResolvedTask, normal: ResolvedTask, harder: ResolvedTask }),
        }),
      ),
      rewards: z.array(z.object({ after_slot: z.number().int(), type: z.string(), reward_id: z.string() })),
      story_beats: z.array(z.object({ after_slot: z.number().int(), beat_id: z.string() })),
    })
    .openapi({ description: "Contract §6" }),
);
const Capabilities = registry.register(
  "Capabilities",
  z
    .object({
      app_version: z.string(),
      contract_version: z.string(),
      platform: z.string(),
      mechanics: z.array(
        z.object({
          id: z.string(),
          schema: z.string(),
          version: z.number().int(),
          min_stage: Stage,
          motor: z.enum(["tap", "drag", "trace"]),
          max_items: z.number().int(),
        }),
      ),
      faces: z.array(Face),
    })
    .openapi({ description: "Contract §9" }),
);
const Progress = registry.register(
  "Progress",
  z.object({
    planets: z.array(z.object({ id: z.string(), light: z.number(), lit: z.boolean() })),
    skills: z.array(z.object({ code: z.string(), level: z.number().int(), mastered: z.boolean() })),
    rewards: z.array(z.string()),
    current_planet: z.string().nullable(),
  }),
);
const RemoteConfig = registry.register(
  "RemoteConfig",
  z
    .object({
      session_policy: z.object({ soft_minutes: z.number(), hard_minutes: z.number() }),
      level_length: z.object({ min: z.number(), max: z.number() }),
      season: z.object({ id: z.string(), active: z.boolean() }),
      min_app_version: z.string(),
      flags: z.record(z.string(), z.unknown()),
    })
    .openapi({ description: "Contract §10 (server-only keys may also appear; ignore them)" }),
);
const ParentSettings = registry.register(
  "ParentSettings",
  z.object({
    daily_limit_minutes: z.number(),
    session_soft_minutes: z.number(),
    sound: z.boolean(),
    consents: z.object({ detailed_progress: z.boolean(), improvement_analytics: z.boolean() }),
  }),
);
const json = <T extends z.ZodTypeAny>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});

registry.registerPath({
  method: "post",
  path: "/v1/devices",
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            install_id: z.string().uuid(),
            platform: z.string(),
            app_version: z.string(),
          }),
        },
      },
    },
  },
  responses: {
    201: {
      description: "created",
      content: {
        "application/json": {
          schema: z.object({ device_id: z.string().uuid(), device_token: z.string() }),
        },
      },
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/v1/children",
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            nickname: z.string(),
            stage: z.enum(["prek", "kg1", "kg2"]),
            avatar_id: z.string().optional(),
          }),
        },
      },
    },
  },
  responses: { 201: { description: "created", content: { "application/json": { schema: Child } } } },
});

registry.registerPath({
  method: "get",
  path: "/v1/children",
  responses: {
    200: {
      description: "list",
      content: { "application/json": { schema: z.object({ children: z.array(Child) }) } },
    },
  },
});

registry.registerPath({
  method: "patch",
  path: "/v1/children/{id}",
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        "application/json": {
          schema: z.object({
            nickname: z.string().optional(),
            stage: z.enum(["prek", "kg1", "kg2"]).optional(),
            avatar_id: z.string().optional(),
          }),
        },
      },
    },
  },
  responses: { 200: { description: "updated", content: { "application/json": { schema: Child } } } },
});

registry.registerPath({
  method: "delete",
  path: "/v1/children/{id}",
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 204: { description: "deleted" } },
});

registry.registerPath({
  method: "post",
  path: "/v1/children/{id}/level-packs/next",
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        "application/json": {
          schema: z.object({
            capabilities: Capabilities,
            after_pack_id: z.string().uuid().nullable().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: json(LevelPack, "LevelPack"),
    204: { description: "nothing available" },
  },
});

registry.registerPath({
  method: "get",
  path: "/v1/children/{id}/level-packs/{pack_id}",
  request: { params: z.object({ id: z.string().uuid(), pack_id: z.string().uuid() }) },
  responses: { 200: json(LevelPack, "LevelPack") },
});

registry.registerPath({
  method: "post",
  path: "/v1/events",
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            events: z.array(
              z.object({
                event_id: z.string().uuid(),
                type: z.string(),
                ts: z.string(),
                child_id: z.string().uuid(),
                pack_id: z.string().uuid().optional(),
                session_id: z.string().uuid().optional(),
                payload: z.record(z.string(), z.unknown()),
              }),
            ),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "accepted/rejected",
      content: {
        "application/json": {
          schema: z.object({
            accepted: z.array(z.string()),
            rejected: z.array(z.object({ event_id: z.string(), code: z.string() })),
          }),
        },
      },
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/v1/children/{id}/progress",
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 200: json(Progress, "Progress") },
});

registry.registerPath({
  method: "get",
  path: "/v1/config",
  responses: { 200: json(RemoteConfig, "RemoteConfig") },
});

registry.registerPath({
  method: "get",
  path: "/v1/parent/children/{id}/report",
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 200: { description: "parent report" } },
});

registry.registerPath({
  method: "get",
  path: "/v1/parent/settings",
  responses: { 200: json(ParentSettings, "ParentSettings") },
});

registry.registerPath({
  method: "put",
  path: "/v1/parent/settings",
  request: { body: { content: { "application/json": { schema: ParentSettings } } } },
  responses: { 200: json(ParentSettings, "ParentSettings") },
});

registry.registerPath({
  method: "post",
  path: "/v1/admin/packages",
  responses: {
    201: {
      description: "upload result",
      content: {
        "application/json": {
          schema: z.object({
            package_id: z.string().uuid(),
            status: z.enum(["valid", "invalid"]),
            report: z.object({ ok: z.boolean(), summary: z.string(), errors: z.array(z.string()) }),
          }),
        },
      },
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/v1/admin/packages/{package_id}/publish",
  request: { params: z.object({ package_id: z.string().uuid() }) },
  responses: { 200: { description: "published" } },
});

registry.registerPath({
  method: "post",
  path: "/v1/admin/curricula/{curriculum_id}/rollback",
  request: {
    params: z.object({ curriculum_id: z.string() }),
    body: { content: { "application/json": { schema: z.object({ version: z.string() }) } } },
  },
  responses: { 200: { description: "rolled back" } },
});

registry.registerPath({
  method: "post",
  path: "/v1/admin/packages/{package_id}/assets",
  request: { params: z.object({ package_id: z.string().uuid() }) },
  responses: { 200: { description: "uploaded" } },
});

registry.registerPath({
  method: "get",
  path: "/v1/admin/packages/{package_id}/assets/missing",
  request: { params: z.object({ package_id: z.string().uuid() }) },
  responses: { 200: { description: "missing assets" } },
});

registry.registerPath({
  method: "put",
  path: "/v1/admin/tracks",
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({ stage: z.record(z.string(), z.array(z.string())) }),
        },
      },
    },
  },
  responses: { 200: { description: "ok" } },
});

registry.registerPath({
  method: "patch",
  path: "/v1/admin/config",
  request: { body: { content: { "application/json": { schema: z.record(z.string(), z.unknown()) } } } },
  responses: { 200: json(RemoteConfig, "RemoteConfig") },
});

registry.registerPath({
  method: "get",
  path: "/v1/admin/flags",
  responses: { 200: { description: "qa flags" } },
});

void ErrorBody;

export function generateOpenApiYaml(): string {
  const generator = new OpenApiGeneratorV3(registry.definitions);
  const doc = generator.generateDocument({
    openapi: "3.0.3",
    info: {
      title: "Najm Curriculum Server",
      version: "1.1.0",
      description: "Wire contract v1.1 between Unity and the Najm curriculum server",
    },
    servers: [{ url: "/" }],
  });
  return stringify(doc);
}
