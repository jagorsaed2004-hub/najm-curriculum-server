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
            capabilities: z.record(z.string(), z.unknown()),
            after_pack_id: z.string().uuid().nullable().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: { description: "LevelPack" },
    204: { description: "nothing available" },
  },
});

registry.registerPath({
  method: "get",
  path: "/v1/children/{id}/level-packs/{pack_id}",
  request: { params: z.object({ id: z.string().uuid(), pack_id: z.string().uuid() }) },
  responses: { 200: { description: "LevelPack" } },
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
  responses: { 200: { description: "Progress" } },
});

registry.registerPath({
  method: "get",
  path: "/v1/config",
  responses: { 200: { description: "RemoteConfig" } },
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
  responses: { 200: { description: "ParentSettings" } },
});

registry.registerPath({
  method: "put",
  path: "/v1/parent/settings",
  request: { body: { content: { "application/json": { schema: z.record(z.string(), z.unknown()) } } } },
  responses: { 200: { description: "ParentSettings" } },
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
  responses: { 200: { description: "RemoteConfig" } },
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
      version: "1.0.0",
      description: "Wire contract v1.0 between Unity and the Najm curriculum server",
    },
    servers: [{ url: "/" }],
  });
  return stringify(doc);
}
