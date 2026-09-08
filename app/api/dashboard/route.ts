import { ensureDashboardSchema, getDashboardD1 } from "../../../db/ensure";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const noStoreHeaders = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Cloudflare-CDN-Cache-Control": "no-store",
  Pragma: "no-cache",
};

const kpiCodes = new Set(["CP", "PO", "DA", "LA", "OP"]);
const priorities = new Set(["urgent", "high", "medium", "low"]);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

type Payload = {
  action?: string;
  id?: string;
  title?: string;
  notes?: string;
  scheduledDate?: string | null;
  estimateMinutes?: number;
  actualMinutes?: number;
  discrepancyReason?: string;
  kpiCode?: string | null;
  kpiUnits?: number;
  priority?: string;
  date?: string;
  active?: boolean;
};

function cleanDate(value: unknown) {
  return typeof value === "string" && datePattern.test(value) ? value : null;
}

function parseTask(row: Record<string, unknown>) {
  return {
    ...row,
    estimateMinutes: Number(row.estimateMinutes),
    actualMinutes: row.actualMinutes === null ? null : Number(row.actualMinutes),
    kpiUnits: Number(row.kpiUnits),
    sortOrder: Number(row.sortOrder),
  };
}

export async function GET() {
  try {
    await ensureDashboardSchema();
    const database = getDashboardD1();
    const [taskRows, logRows, channelRows] = await Promise.all([
      database.prepare(`
        SELECT id, title, notes, scheduled_date AS scheduledDate, status,
          estimate_minutes AS estimateMinutes, actual_minutes AS actualMinutes,
          discrepancy_reason AS discrepancyReason, kpi_code AS kpiCode,
          kpi_units AS kpiUnits, priority, sort_order AS sortOrder, completed_at AS completedAt,
          created_at AS createdAt, updated_at AS updatedAt
        FROM tasks
        ORDER BY CASE WHEN scheduled_date IS NULL THEN 1 ELSE 0 END, scheduled_date DESC,
          CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 2 END,
          sort_order, created_at
      `).all<Record<string, unknown>>(),
      database.prepare(`
        SELECT id, log_date AS logDate, total_assigned AS totalAssigned,
          completed_count AS completedCount, planned_minutes AS plannedMinutes,
          actual_minutes AS actualMinutes, snapshot, created_at AS createdAt
        FROM daily_logs ORDER BY log_date DESC LIMIT 120
      `).all<Record<string, unknown>>(),
      database.prepare(`SELECT id, name, short_label AS shortLabel, active, sort_order AS sortOrder FROM channels ORDER BY sort_order`).all<Record<string, unknown>>(),
    ]);

    return Response.json({
      tasks: (taskRows.results || []).map(parseTask),
      logs: (logRows.results || []).map((row) => ({ ...row, snapshot: JSON.parse(String(row.snapshot || "[]")) })),
      channels: (channelRows.results || []).map((row) => ({ ...row, active: Boolean(row.active) })),
    }, { headers: noStoreHeaders });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load the dashboard";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as Payload;
    await ensureDashboardSchema();
    const database = getDashboardD1();

    if (payload.action === "create_task") {
      const title = payload.title?.trim();
      if (!title) return Response.json({ error: "Give the task a title." }, { status: 400 });
      const scheduledDate = cleanDate(payload.scheduledDate);
      const estimate = Math.max(1, Math.min(1440, Number(payload.estimateMinutes) || 30));
      const kpiCode = payload.kpiCode && kpiCodes.has(payload.kpiCode) ? payload.kpiCode : null;
      const kpiUnits = Math.max(1, Math.min(100, Number(payload.kpiUnits) || 1));
      const priority = payload.priority && priorities.has(payload.priority) ? payload.priority : "medium";
      const max = await database.prepare("SELECT COALESCE(MAX(sort_order), 0) AS value FROM tasks WHERE scheduled_date IS ?").bind(scheduledDate).first<{ value: number }>();
      await database.prepare(`
        INSERT INTO tasks (id, title, notes, scheduled_date, status, estimate_minutes, kpi_code, kpi_units, priority, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(crypto.randomUUID(), title, payload.notes?.trim() || "", scheduledDate, scheduledDate ? "planned" : "backlog", estimate, kpiCode, kpiUnits, priority, Number(max?.value || 0) + 1).run();
    } else if (payload.action === "update_task") {
      if (!payload.id) throw new Error("Task id is missing.");
      const title = payload.title?.trim();
      if (!title) return Response.json({ error: "Give the task a title." }, { status: 400 });
      const scheduledDate = cleanDate(payload.scheduledDate);
      const estimate = Math.max(1, Math.min(1440, Number(payload.estimateMinutes) || 30));
      const kpiCode = payload.kpiCode && kpiCodes.has(payload.kpiCode) ? payload.kpiCode : null;
      const kpiUnits = Math.max(1, Math.min(100, Number(payload.kpiUnits) || 1));
      const priority = payload.priority && priorities.has(payload.priority) ? payload.priority : "medium";
      await database.prepare(`
        UPDATE tasks SET title = ?, notes = ?, scheduled_date = ?, estimate_minutes = ?,
          kpi_code = ?, kpi_units = ?, priority = ?, status = CASE WHEN status = 'completed' THEN status WHEN ? IS NULL THEN 'backlog' ELSE 'planned' END,
          updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `).bind(title, payload.notes?.trim() || "", scheduledDate, estimate, kpiCode, kpiUnits, priority, scheduledDate, payload.id).run();
    } else if (payload.action === "complete_task") {
      if (!payload.id) throw new Error("Task id is missing.");
      const actual = Math.max(1, Math.min(1440, Number(payload.actualMinutes) || 0));
      const task = await database.prepare("SELECT estimate_minutes AS estimateMinutes FROM tasks WHERE id = ?").bind(payload.id).first<{ estimateMinutes: number }>();
      if (!task) return Response.json({ error: "Task not found." }, { status: 404 });
      const reason = payload.discrepancyReason?.trim() || "";
      if (actual !== Number(task.estimateMinutes) && !reason) {
        return Response.json({ error: "Add a short note explaining the time difference." }, { status: 400 });
      }
      await database.prepare(`
        UPDATE tasks SET status = 'completed', actual_minutes = ?, discrepancy_reason = ?,
          completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `).bind(actual, reason, payload.id).run();
    } else if (payload.action === "reopen_task") {
      if (!payload.id) throw new Error("Task id is missing.");
      await database.prepare(`
        UPDATE tasks SET status = CASE WHEN scheduled_date IS NULL THEN 'backlog' ELSE 'planned' END,
          actual_minutes = NULL, discrepancy_reason = '', completed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `).bind(payload.id).run();
    } else if (payload.action === "assign_task") {
      if (!payload.id) throw new Error("Task id is missing.");
      const scheduledDate = cleanDate(payload.scheduledDate);
      if (!scheduledDate) return Response.json({ error: "Choose a valid date." }, { status: 400 });
      await database.prepare("UPDATE tasks SET scheduled_date = ?, status = CASE WHEN status = 'completed' THEN status ELSE 'planned' END, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(scheduledDate, payload.id).run();
    } else if (payload.action === "move_to_brain") {
      if (!payload.id) throw new Error("Task id is missing.");
      await database.prepare("UPDATE tasks SET scheduled_date = NULL, status = 'backlog', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status != 'completed'").bind(payload.id).run();
    } else if (payload.action === "delete_task") {
      if (!payload.id) throw new Error("Task id is missing.");
      const deletion = await database.prepare("DELETE FROM tasks WHERE id = ?").bind(payload.id).run();
      return Response.json({ ok: true, deleted: Number(deletion.meta.changes || 0) > 0 }, { headers: noStoreHeaders });
    } else if (payload.action === "toggle_channel") {
      if (!payload.id) throw new Error("Channel id is missing.");
      await database.prepare("UPDATE channels SET active = ? WHERE id = ?").bind(payload.active ? 1 : 0, payload.id).run();
    } else if (payload.action === "generate_log") {
      const date = cleanDate(payload.date);
      if (!date) return Response.json({ error: "Choose a valid log date." }, { status: 400 });
      const result = await database.prepare(`
        SELECT id, title, status, estimate_minutes AS estimateMinutes, actual_minutes AS actualMinutes,
          discrepancy_reason AS discrepancyReason, kpi_code AS kpiCode, kpi_units AS kpiUnits, priority
        FROM tasks WHERE scheduled_date = ?
        ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 2 END,
          sort_order, created_at
      `).bind(date).all<Record<string, unknown>>();
      const rows = result.results || [];
      const completed = rows.filter((row) => row.status === "completed");
      const plannedMinutes = rows.reduce((sum, row) => sum + Number(row.estimateMinutes || 0), 0);
      const actualMinutes = completed.reduce((sum, row) => sum + Number(row.actualMinutes || 0), 0);
      await database.batch([
        database.prepare(`
          INSERT INTO daily_logs (id, log_date, total_assigned, completed_count, planned_minutes, actual_minutes, snapshot)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(log_date) DO UPDATE SET total_assigned = excluded.total_assigned,
            completed_count = excluded.completed_count, planned_minutes = excluded.planned_minutes,
            actual_minutes = excluded.actual_minutes, snapshot = excluded.snapshot, updated_at = CURRENT_TIMESTAMP
        `).bind(crypto.randomUUID(), date, rows.length, completed.length, plannedMinutes, actualMinutes, JSON.stringify(rows)),
        database.prepare("UPDATE tasks SET scheduled_date = NULL, status = 'backlog', updated_at = CURRENT_TIMESTAMP WHERE scheduled_date = ? AND status != 'completed'").bind(date),
      ]);
    } else {
      return Response.json({ error: "Unknown dashboard action." }, { status: 400 });
    }

    return Response.json({ ok: true }, { headers: noStoreHeaders });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update the dashboard";
    return Response.json({ error: message }, { status: 500 });
  }
}
