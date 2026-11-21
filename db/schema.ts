import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    notes: text("notes").notNull().default(""),
    scheduledDate: text("scheduled_date"),
    status: text("status").notNull().default("backlog"),
    estimateMinutes: integer("estimate_minutes").notNull().default(30),
    actualMinutes: integer("actual_minutes"),
    discrepancyReason: text("discrepancy_reason").notNull().default(""),
    kpiCode: text("kpi_code"),
    kpiUnits: integer("kpi_units").notNull().default(1),
    kpiLinks: text("kpi_links").notNull().default("[]"),
    priority: text("priority").notNull().default("medium"),
    sortOrder: integer("sort_order").notNull().default(0),
    completedAt: text("completed_at"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_tasks_scheduled_status").on(table.scheduledDate, table.status),
    index("idx_tasks_status_created").on(table.status, table.createdAt),
    index("idx_tasks_completed_at").on(table.completedAt),
  ],
);

export const taskParts = sqliteTable(
  "task_parts",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    scheduledDate: text("scheduled_date"),
    status: text("status").notNull().default("backlog"),
    estimateMinutes: integer("estimate_minutes").notNull().default(30),
    actualMinutes: integer("actual_minutes"),
    discrepancyReason: text("discrepancy_reason").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    completedAt: text("completed_at"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_task_parts_task_order").on(table.taskId, table.sortOrder),
    index("idx_task_parts_scheduled_status").on(table.scheduledDate, table.status),
    index("idx_task_parts_completed_at").on(table.completedAt),
  ],
);

export const recurringTasks = sqliteTable(
  "recurring_tasks",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    notes: text("notes").notNull().default(""),
    cadence: text("cadence").notNull(),
    daysOfWeek: text("days_of_week").notNull().default("[]"),
    startsOn: text("starts_on").notNull(),
    estimateMinutes: integer("estimate_minutes").notNull().default(30),
    kpiCode: text("kpi_code"),
    kpiUnits: integer("kpi_units").notNull().default(1),
    kpiLinks: text("kpi_links").notNull().default("[]"),
    priority: text("priority").notNull().default("medium"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_recurring_tasks_active_start").on(table.active, table.startsOn),
  ],
);

export const recurringTaskOccurrences = sqliteTable(
  "recurring_task_occurrences",
  {
    id: text("id").primaryKey(),
    recurringTaskId: text("recurring_task_id").notNull().references(() => recurringTasks.id, { onDelete: "cascade" }),
    taskId: text("task_id").notNull(),
    occurrenceDate: text("occurrence_date").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("idx_recurring_occurrence_date").on(table.recurringTaskId, table.occurrenceDate),
    uniqueIndex("idx_recurring_occurrence_task").on(table.taskId),
  ],
);

export const dailyLogs = sqliteTable(
  "daily_logs",
  {
    id: text("id").primaryKey(),
    logDate: text("log_date").notNull(),
    totalAssigned: integer("total_assigned").notNull(),
    completedCount: integer("completed_count").notNull(),
    plannedMinutes: integer("planned_minutes").notNull(),
    actualMinutes: integer("actual_minutes").notNull(),
    snapshot: text("snapshot").notNull().default("[]"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [uniqueIndex("idx_daily_logs_date").on(table.logDate)],
);

export const channels = sqliteTable("channels", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  shortLabel: text("short_label").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const appState = sqliteTable("app_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
