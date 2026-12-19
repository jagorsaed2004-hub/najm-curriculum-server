import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "./schema.js";

export type Db = ReturnType<typeof drizzle<typeof schema>>;

const DDL = `
CREATE TABLE IF NOT EXISTS devices (
  id text PRIMARY KEY,
  install_id text NOT NULL UNIQUE,
  platform text NOT NULL,
  app_version text NOT NULL,
  token_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS children (
  id text PRIMARY KEY,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  nickname text NOT NULL,
  stage text NOT NULL,
  avatar_id text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS parent_settings (
  device_id text PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  json jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS content_packages (
  id text PRIMARY KEY,
  curriculum_id text NOT NULL,
  version text NOT NULL,
  status text NOT NULL,
  report_json jsonb NOT NULL,
  files_json jsonb NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS curriculum_live (
  curriculum_id text PRIMARY KEY,
  package_id text NOT NULL REFERENCES content_packages(id)
);
CREATE TABLE IF NOT EXISTS assets (
  asset_id text NOT NULL,
  package_id text NOT NULL REFERENCES content_packages(id) ON DELETE CASCADE,
  kind text NOT NULL,
  storage_key text,
  sha256 text,
  bytes integer NOT NULL DEFAULT 0,
  text text,
  PRIMARY KEY (asset_id, package_id)
);
CREATE TABLE IF NOT EXISTS tracks (
  stage text PRIMARY KEY,
  curriculum_ids jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS level_packs (
  id text PRIMARY KEY,
  child_id text NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  planet_id text NOT NULL,
  level_index integer NOT NULL,
  after_pack_id text,
  json jsonb NOT NULL,
  plan_trace_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'issued'
);
CREATE UNIQUE INDEX IF NOT EXISTS level_packs_child_after_uidx
  ON level_packs (child_id, COALESCE(after_pack_id, ''));
CREATE TABLE IF NOT EXISTS events (
  event_id text PRIMARY KEY,
  child_id text NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  pack_id text,
  type text NOT NULL,
  ts timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  payload_json jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS skill_progress (
  child_id text NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  skill text NOT NULL,
  level integer NOT NULL DEFAULT 1,
  attempts_window_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  practice_days jsonb NOT NULL DEFAULT '[]'::jsonb,
  first_try_streak integer NOT NULL DEFAULT 0,
  mastered_at timestamptz,
  first_practised_at timestamptz,
  PRIMARY KEY (child_id, skill)
);
CREATE TABLE IF NOT EXISTS planet_light (
  child_id text NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  planet_id text NOT NULL,
  light integer NOT NULL DEFAULT 0,
  PRIMARY KEY (child_id, planet_id)
);
CREATE TABLE IF NOT EXISTS rewards_owned (
  child_id text NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  reward_id text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, reward_id)
);
CREATE TABLE IF NOT EXISTS remote_config (
  id integer PRIMARY KEY DEFAULT 1,
  json jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS qa_flags (
  id text PRIMARY KEY,
  kind text NOT NULL,
  ref text NOT NULL,
  detail_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved boolean NOT NULL DEFAULT false
);
`;

export async function createDb(dataDir?: string): Promise<{ db: Db; client: PGlite }> {
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  await client.exec(DDL);
  // Idempotent migrations.
  await client.exec(`ALTER TABLE level_packs ADD COLUMN IF NOT EXISTS plan_trace_json jsonb;`);
  await client.exec(`ALTER TABLE skill_progress ADD COLUMN IF NOT EXISTS first_try_streak integer NOT NULL DEFAULT 0;`);
  const db = drizzle(client, { schema });
  return { db, client };
}

export { schema };
