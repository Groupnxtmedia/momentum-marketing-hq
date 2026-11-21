import { env } from "cloudflare:workers";

type DashboardEnv = { DB?: D1Database };

export function getDashboardD1() {
  const database = (env as unknown as DashboardEnv).DB;
  if (!database) throw new Error("The productivity database is not available yet.");
  return database;
}

function dateKey(offsetDays = 0) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

async function ensureKpiLinksColumn(database: D1Database, table: "tasks" | "recurring_tasks") {
  const tableInfo = await database.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  if (!tableInfo.results?.length) return;
  if (!tableInfo.results.some((column) => column.name === "kpi_links")) {
    await database.prepare(`ALTER TABLE ${table} ADD COLUMN kpi_links TEXT`).run();
  }
  await database.prepare(`
    UPDATE ${table}
    SET kpi_links = CASE
      WHEN kpi_code IS NULL THEN '[]'
      ELSE json_array(json_object('code', kpi_code, 'units', MAX(1, kpi_units)))
    END
    WHERE kpi_links IS NULL OR (kpi_links = '[]' AND kpi_code IS NOT NULL)
  `).run();
}

export async function ensureDashboardSchema() {
  const database = getDashboardD1();
  await database.batch([
    database.prepare(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        scheduled_date TEXT,
        status TEXT NOT NULL DEFAULT 'backlog',
        estimate_minutes INTEGER NOT NULL DEFAULT 30,
        actual_minutes INTEGER,
        discrepancy_reason TEXT NOT NULL DEFAULT '',
        kpi_code TEXT,
        kpi_units INTEGER NOT NULL DEFAULT 1,
        kpi_links TEXT NOT NULL DEFAULT '[]',
        priority TEXT NOT NULL DEFAULT 'medium',
        sort_order INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
    database.prepare(`
      CREATE TABLE IF NOT EXISTS daily_logs (
        id TEXT PRIMARY KEY NOT NULL,
        log_date TEXT NOT NULL,
        total_assigned INTEGER NOT NULL,
        completed_count INTEGER NOT NULL,
        planned_minutes INTEGER NOT NULL,
        actual_minutes INTEGER NOT NULL,
        snapshot TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
    database.prepare(`
      CREATE TABLE IF NOT EXISTS channels (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        short_label TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0
      )
    `),
    database.prepare(`
      CREATE TABLE IF NOT EXISTS app_state (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      )
    `),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_tasks_scheduled_status ON tasks(scheduled_date, status)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_tasks_status_created ON tasks(status, created_at)"),
    database.prepare("CREATE INDEX IF NOT EXISTS idx_tasks_completed_at ON tasks(completed_at)"),
    database.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_logs_date ON daily_logs(log_date)"),
  ]);

  await ensureKpiLinksColumn(database, "tasks");
  await ensureKpiLinksColumn(database, "recurring_tasks");

  const channelSeed = [
    ["instagram", "Instagram", "IG", 1, 1],
    ["facebook", "Facebook", "fb", 1, 2],
    ["linkedin", "LinkedIn", "in", 1, 3],
    ["youtube", "YouTube", "YT", 1, 4],
    ["google", "Google Ads", "G", 1, 5],
    ["email", "Email", "@", 1, 6],
    ["tiktok", "TikTok", "TT", 0, 7],
    ["pinterest", "Pinterest", "P", 0, 8],
  ] as const;
  await database.batch(channelSeed.map((item) => database.prepare(
    "INSERT OR IGNORE INTO channels (id, name, short_label, active, sort_order) VALUES (?, ?, ?, ?, ?)",
  ).bind(...item)));

  const seedClaim = await database.prepare(
    "INSERT OR IGNORE INTO app_state (key, value) VALUES ('starter_seeded', '1')",
  ).run();
  if (Number(seedClaim.meta.changes || 0) > 0) {
    const count = await database.prepare("SELECT COUNT(*) AS count FROM tasks").first<{ count: number }>();
    if (!count?.count) {
    const now = new Date().toISOString();
    const examples = [
      ["Write September campaign brief", "Shape the campaign message and offer hierarchy.", dateKey(), "completed", 45, 52, "Extra stakeholder notes needed to be incorporated.", "CP", 1, now],
      ["Review paid social creative", "Final pass on hierarchy, claims, and CTA.", dateKey(), "planned", 30, null, "", "DA", 1, null],
      ["Launch fall retargeting ad set", "Confirm audience exclusions before launch.", dateKey(), "planned", 75, null, "", "LA", 1, null],
      ["Publish brand story carousel", "Schedule for the afternoon content window.", dateKey(), "planned", 35, null, "", "PO", 1, null],
      ["Develop sales one-pager layout", "", dateKey(-1), "completed", 90, 82, "Reusable layout system sped up production.", "DA", 1, new Date(Date.now() - 86400000).toISOString()],
      ["Improve whole-home lead campaign", "", dateKey(-2), "completed", 60, 68, "Audience QA took longer than expected.", "OP", 1, new Date(Date.now() - 172800000).toISOString()],
      ["Create two customer story posts", "", dateKey(-3), "completed", 70, 74, "One additional revision.", "CP", 2, new Date(Date.now() - 259200000).toISOString()],
      ["Publish customer testimonial", "", dateKey(-3), "completed", 25, 22, "Assets were already approved.", "PO", 1, new Date(Date.now() - 259200000).toISOString()],
      ["Draft Q4 brand workshop agenda", "Needs stakeholder list.", null, "backlog", 45, null, "", null, 1, null],
      ["Explore TikTok content cadence", "Collect three competitor references.", null, "backlog", 40, null, "", null, 1, null],
      ["Refresh landing page screenshots", "", null, "backlog", 30, null, "", "DA", 1, null],
    ] as const;
      await database.batch(examples.map((item, index) => database.prepare(`
        INSERT INTO tasks (id, title, notes, scheduled_date, status, estimate_minutes, actual_minutes, discrepancy_reason, kpi_code, kpi_units, sort_order, completed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(crypto.randomUUID(), item[0], item[1], item[2], item[3], item[4], item[5], item[6], item[7], item[8], index, item[9])));
    }
  }

  await database.prepare("PRAGMA optimize").run();
}
