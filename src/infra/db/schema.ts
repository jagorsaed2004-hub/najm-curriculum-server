import {
  boolean,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const devices = pgTable("devices", {
  id: text("id").primaryKey(),
  installId: text("install_id").notNull().unique(),
  platform: text("platform").notNull(),
  appVersion: text("app_version").notNull(),
  tokenHash: text("token_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const children = pgTable("children", {
  id: text("id").primaryKey(),
  deviceId: text("device_id")
    .notNull()
    .references(() => devices.id, { onDelete: "cascade" }),
  nickname: text("nickname").notNull(),
  stage: text("stage").notNull(),
  avatarId: text("avatar_id").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const parentSettings = pgTable("parent_settings", {
  deviceId: text("device_id")
    .primaryKey()
    .references(() => devices.id, { onDelete: "cascade" }),
  json: jsonb("json").notNull(),
});

export const contentPackages = pgTable("content_packages", {
  id: text("id").primaryKey(),
  curriculumId: text("curriculum_id").notNull(),
  version: text("version").notNull(),
  status: text("status").notNull(),
  reportJson: jsonb("report_json").notNull(),
  filesJson: jsonb("files_json").notNull(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
});

export const curriculumLive = pgTable("curriculum_live", {
  curriculumId: text("curriculum_id").primaryKey(),
  packageId: text("package_id")
    .notNull()
    .references(() => contentPackages.id),
});

export const assets = pgTable(
  "assets",
  {
    assetId: text("asset_id").notNull(),
    packageId: text("package_id")
      .notNull()
      .references(() => contentPackages.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    storageKey: text("storage_key"),
    sha256: text("sha256"),
    bytes: integer("bytes").notNull().default(0),
    text: text("text"),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.packageId] })],
);

export const tracks = pgTable("tracks", {
  stage: text("stage").primaryKey(),
  curriculumIds: jsonb("curriculum_ids").notNull().$type<string[]>(),
});

export const levelPacks = pgTable("level_packs", {
  id: text("id").primaryKey(),
  childId: text("child_id")
    .notNull()
    .references(() => children.id, { onDelete: "cascade" }),
  planetId: text("planet_id").notNull(),
  levelIndex: integer("level_index").notNull(),
  afterPackId: text("after_pack_id"),
  json: jsonb("json").notNull(),
  planTraceJson: jsonb("plan_trace_json"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  status: text("status").notNull().default("issued"),
}, (t) => [
  uniqueIndex("level_packs_child_after_uidx").on(t.childId, t.afterPackId),
]);

export const events = pgTable("events", {
  eventId: text("event_id").primaryKey(),
  childId: text("child_id")
    .notNull()
    .references(() => children.id, { onDelete: "cascade" }),
  packId: text("pack_id"),
  type: text("type").notNull(),
  ts: timestamp("ts", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  payloadJson: jsonb("payload_json").notNull(),
});

export const skillProgress = pgTable(
  "skill_progress",
  {
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    skill: text("skill").notNull(),
    level: integer("level").notNull().default(1),
    attemptsWindowJson: jsonb("attempts_window_json").notNull().$type<boolean[]>().default([]),
    practiceDays: jsonb("practice_days").notNull().$type<string[]>().default([]),
    firstTryStreak: integer("first_try_streak").notNull().default(0),
    masteredAt: timestamp("mastered_at", { withTimezone: true }),
    firstPractisedAt: timestamp("first_practised_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.childId, t.skill] })],
);

export const planetLight = pgTable(
  "planet_light",
  {
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    planetId: text("planet_id").notNull(),
    light: integer("light").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.childId, t.planetId] })],
);

export const rewardsOwned = pgTable(
  "rewards_owned",
  {
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    rewardId: text("reward_id").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.childId, t.rewardId] })],
);

export const remoteConfig = pgTable("remote_config", {
  id: integer("id").primaryKey().default(1),
  json: jsonb("json").notNull(),
});

export const qaFlags = pgTable("qa_flags", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  ref: text("ref").notNull(),
  detailJson: jsonb("detail_json").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  resolved: boolean("resolved").notNull().default(false),
});
