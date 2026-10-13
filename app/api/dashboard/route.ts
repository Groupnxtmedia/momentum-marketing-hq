import { ensureDashboardSchema, getDashboardD1 } from "../../../db/ensure";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const noStoreHeaders = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Cloudflare-CDN-Cache-Control": "no-store",
  Pragma: "no-cache",
};

const kpiCodes = new Set(["CP", "PO", "DA", "OP", "ST", "RG", "UGC", "CW", "BC", "AR"]);
const priorities = new Set(["urgent", "high", "medium", "low"]);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

type PartPayload = { id?: string; title?: string; scheduledDate?: string | null; estimateMinutes?: number };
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
  parts?: PartPayload[];
};
type D1 = ReturnType<typeof getDashboardD1>;

function cleanDate(value: unknown) {
  return typeof value === "string" && datePattern.test(value) ? value : null;
}

function cleanMinutes(value: unknown, fallback = 30) {
  return Math.max(1, Math.min(1440, Number(value) || fallback));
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

function parsePart(row: Record<string, unknown>) {
  return {
    ...row,
    estimateMinutes: Number(row.estimateMinutes),
    actualMinutes: row.actualMinutes === null ? null : Number(row.actualMinutes),
    sortOrder: Number(row.sortOrder),
  };
}

function sanitizeParts(parts: PartPayload[] | undefined) {
  if (!parts?.length) return [];
  if (parts.length !== 2 && parts.length !== 3) throw new Error("A split task needs 2 or 3 parts.");
  return parts.map((part, index) => ({
    id: part.id || crypto.randomUUID(),
    title: part.title?.trim() || `Part ${index + 1}`,
    scheduledDate: cleanDate(part.scheduledDate),
    estimateMinutes: cleanMinutes(part.estimateMinutes),
    sortOrder: index,
  }));
}

async function refreshSplitTask(database: D1, taskId: string) {
  const result = await database.prepare(`
    SELECT scheduled_date AS scheduledDate, status, estimate_minutes AS estimateMinutes,
      actual_minutes AS actualMinutes, completed_at AS completedAt
    FROM task_parts WHERE task_id = ? ORDER BY sort_order
  `).bind(taskId).all<Record<string, unknown>>();
  const parts = result.results || [];
  if (!parts.length) return;

  const complete = parts.filter((part) => part.status === "completed");
  const pending = parts.filter((part) => part.status !== "completed");
  const totalEstimate = parts.reduce((sum, part) => sum + Number(part.estimateMinutes || 0), 0);
  const totalActual = complete.reduce((sum, part) => sum + Number(part.actualMinutes || 0), 0);
  const pendingDates = pending.map((part) => cleanDate(part.scheduledDate)).filter((date): date is string => Boolean(date)).sort();
  const completedDates = complete.map((part) => String(part.completedAt || "")).filter(Boolean).sort();
  const allComplete = complete.length === parts.length;
  const status = allComplete ? "completed" : pendingDates.length ? "planned" : "backlog";
  const parentDate = allComplete
    ? parts.map((part) => cleanDate(part.scheduledDate)).filter((date): date is string => Boolean(date)).sort()[0] || null
    : pendingDates[0] || null;
  const completedAt = allComplete ? completedDates.at(-1) || new Date().toISOString() : null;

  await database.prepare(`
    UPDATE tasks SET scheduled_date = ?, status = ?, estimate_minutes = ?, actual_minutes = ?,
      discrepancy_reason = '', completed_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `).bind(parentDate, status, totalEstimate, totalActual || null, completedAt, taskId).run();
}

export async function GET() {
  try {
    await ensureDashboardSchema();
    const database = getDashboardD1();
    const [taskRows, partRows, logRows, channelRows] = await Promise.all([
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
        SELECT id, task_id AS taskId, title, scheduled_date AS scheduledDate, status,
          estimate_minutes AS estimateMinutes, actual_minutes AS actualMinutes,
          discrepancy_reason AS discrepancyReason, sort_order AS sortOrder,
          completed_at AS completedAt, created_at AS createdAt, updated_at AS updatedAt
        FROM task_parts ORDER BY task_id, sort_order
      `).all<Record<string, unknown>>(),
      database.prepare(`
        SELECT id, log_date AS logDate, total_assigned AS totalAssigned,
          completed_count AS completedCount, planned_minutes AS plannedMinutes,
          actual_minutes AS actualMinutes, snapshot, created_at AS createdAt
        FROM daily_logs ORDER BY log_date DESC LIMIT 120
      `).all<Record<string, unknown>>(),
      database.prepare(`SELECT id, name, short_label AS shortLabel, active, sort_order AS sortOrder FROM channels ORDER BY sort_order`).all<Record<string, unknown>>(),
    ]);

    const partsByTask = new Map<string, ReturnType<typeof parsePart>[]>();
    for (const row of partRows.results || []) {
      const part = parsePart(row);
      const taskId = String(part.taskId);
      partsByTask.set(taskId, [...(partsByTask.get(taskId) || []), part]);
    }

    return Response.json({
      tasks: (taskRows.results || []).map((row) => {
        const task = parseTask(row);
        return { ...task, parts: partsByTask.get(String(task.id)) || [] };
      }),
      logs: (logRows.results || []).map((row) => {
        let snapshot: unknown[] = [];
        try { snapshot = JSON.parse(String(row.snapshot || "[]")); } catch { snapshot = []; }
        return { ...row, snapshot };
      }),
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
      const parts = sanitizeParts(payload.parts);
      const standaloneDate = cleanDate(payload.scheduledDate);
      const scheduledDates = parts.map((part) => part.scheduledDate).filter((date): date is string => Boolean(date)).sort();
      const scheduledDate = parts.length ? scheduledDates[0] || null : standaloneDate;
      const estimate = parts.length ? parts.reduce((sum, part) => sum + part.estimateMinutes, 0) : cleanMinutes(payload.estimateMinutes);
      const kpiCode = payload.kpiCode && kpiCodes.has(payload.kpiCode) ? payload.kpiCode : null;
      const kpiUnits = Math.max(1, Math.min(100, Number(payload.kpiUnits) || 1));
      const priority = payload.priority && priorities.has(payload.priority) ? payload.priority : "medium";
      const taskId = crypto.randomUUID();
      const max = await database.prepare("SELECT COALESCE(MAX(sort_order), 0) AS value FROM tasks WHERE scheduled_date IS ?").bind(scheduledDate).first<{ value: number }>();
      const statements = [database.prepare(`
        INSERT INTO tasks (id, title, notes, scheduled_date, status, estimate_minutes, kpi_code, kpi_units, priority, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(taskId, title, payload.notes?.trim() || "", scheduledDate, scheduledDate ? "planned" : "backlog", estimate, kpiCode, kpiUnits, priority, Number(max?.value || 0) + 1)];
      for (const part of parts) {
        statements.push(database.prepare(`
          INSERT INTO task_parts (id, task_id, title, scheduled_date, status, estimate_minutes, sort_order)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).bind(part.id, taskId, part.title, part.scheduledDate, part.scheduledDate ? "planned" : "backlog", part.estimateMinutes, part.sortOrder));
      }
      await database.batch(statements);
      if (parts.length) await refreshSplitTask(database, taskId);
    } else if (payload.action === "update_task") {
      if (!payload.id) throw new Error("Task id is missing.");
      const title = payload.title?.trim();
      if (!title) return Response.json({ error: "Give the task a title." }, { status: 400 });
      const task = await database.prepare("SELECT status FROM tasks WHERE id = ?").bind(payload.id).first<{ status: string }>();
      if (!task) return Response.json({ error: "Task not found." }, { status: 404 });
      const currentResult = await database.prepare(`SELECT id, status FROM task_parts WHERE task_id = ? ORDER BY sort_order`).bind(payload.id).all<{ id: string; status: string }>();
      const currentParts = currentResult.results || [];
      const parts = sanitizeParts(payload.parts);
      if (!currentParts.length && task.status === "completed" && parts.length) return Response.json({ error: "Reopen this completed task before splitting it." }, { status: 400 });
      const incomingIds = new Set(parts.map((part) => part.id));
      const removed = currentParts.filter((part) => !incomingIds.has(part.id));
      if (removed.some((part) => part.status === "completed")) return Response.json({ error: "Completed parts cannot be removed. Reopen them first." }, { status: 400 });
      const scheduledDate = cleanDate(payload.scheduledDate);
      const estimate = cleanMinutes(payload.estimateMinutes);
      const kpiCode = payload.kpiCode && kpiCodes.has(payload.kpiCode) ? payload.kpiCode : null;
      const kpiUnits = Math.max(1, Math.min(100, Number(payload.kpiUnits) || 1));
      const priority = payload.priority && priorities.has(payload.priority) ? payload.priority : "medium";
      const statements = [database.prepare(`
        UPDATE tasks SET title = ?, notes = ?, kpi_code = ?, kpi_units = ?, priority = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `).bind(title, payload.notes?.trim() || "", kpiCode, kpiUnits, priority, payload.id)];
      for (const part of removed) statements.push(database.prepare("DELETE FROM task_parts WHERE id = ? AND task_id = ?").bind(part.id, payload.id));
      for (const part of parts) {
        const exists = currentParts.some((current) => current.id === part.id);
        statements.push(exists
          ? database.prepare(`UPDATE task_parts SET title = ?, scheduled_date = ?, estimate_minutes = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND task_id = ?`).bind(part.title, part.scheduledDate, part.estimateMinutes, part.sortOrder, part.id, payload.id)
          : database.prepare(`INSERT INTO task_parts (id, task_id, title, scheduled_date, status, estimate_minutes, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(part.id, payload.id, part.title, part.scheduledDate, part.scheduledDate ? "planned" : "backlog", part.estimateMinutes, part.sortOrder));
      }
      await database.batch(statements);
      if (parts.length) {
        await refreshSplitTask(database, payload.id);
      } else {
        await database.prepare(`
          UPDATE tasks SET scheduled_date = ?, estimate_minutes = ?,
            status = CASE WHEN status = 'completed' THEN status WHEN ? IS NULL THEN 'backlog' ELSE 'planned' END,
            actual_minutes = CASE WHEN status = 'completed' THEN actual_minutes ELSE NULL END,
            completed_at = CASE WHEN status = 'completed' THEN completed_at ELSE NULL END,
            updated_at = CURRENT_TIMESTAMP WHERE id = ?
        `).bind(scheduledDate, estimate, scheduledDate, payload.id).run();
      }
    } else if (payload.action === "complete_task") {
      if (!payload.id) throw new Error("Task id is missing.");
      const split = await database.prepare("SELECT COUNT(*) AS count FROM task_parts WHERE task_id = ?").bind(payload.id).first<{ count: number }>();
      if (Number(split?.count || 0) > 0) return Response.json({ error: "Complete this task one part at a time." }, { status: 400 });
      const actual = cleanMinutes(payload.actualMinutes, 0);
      const task = await database.prepare("SELECT estimate_minutes AS estimateMinutes FROM tasks WHERE id = ?").bind(payload.id).first<{ estimateMinutes: number }>();
      if (!task) return Response.json({ error: "Task not found." }, { status: 404 });
      const reason = payload.discrepancyReason?.trim() || "";
      if (actual !== Number(task.estimateMinutes) && !reason) return Response.json({ error: "Add a short note explaining the time difference." }, { status: 400 });
      await database.prepare(`UPDATE tasks SET status = 'completed', actual_minutes = ?, discrepancy_reason = ?, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(actual, reason, payload.id).run();
    } else if (payload.action === "complete_part") {
      if (!payload.id) throw new Error("Part id is missing.");
      const part = await database.prepare("SELECT task_id AS taskId, estimate_minutes AS estimateMinutes FROM task_parts WHERE id = ?").bind(payload.id).first<{ taskId: string; estimateMinutes: number }>();
      if (!part) return Response.json({ error: "Task part not found." }, { status: 404 });
      const actual = cleanMinutes(payload.actualMinutes, 0);
      const reason = payload.discrepancyReason?.trim() || "";
      if (actual !== Number(part.estimateMinutes) && !reason) return Response.json({ error: "Add a short note explaining the time difference." }, { status: 400 });
      await database.prepare(`UPDATE task_parts SET status = 'completed', actual_minutes = ?, discrepancy_reason = ?, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(actual, reason, payload.id).run();
      await refreshSplitTask(database, part.taskId);
    } else if (payload.action === "reopen_task") {
      if (!payload.id) throw new Error("Task id is missing.");
      const split = await database.prepare("SELECT COUNT(*) AS count FROM task_parts WHERE task_id = ?").bind(payload.id).first<{ count: number }>();
      if (Number(split?.count || 0) > 0) return Response.json({ error: "Reopen the individual part from its scheduled day." }, { status: 400 });
      await database.prepare(`UPDATE tasks SET status = CASE WHEN scheduled_date IS NULL THEN 'backlog' ELSE 'planned' END, actual_minutes = NULL, discrepancy_reason = '', completed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(payload.id).run();
    } else if (payload.action === "reopen_part") {
      if (!payload.id) throw new Error("Part id is missing.");
      const part = await database.prepare("SELECT task_id AS taskId FROM task_parts WHERE id = ?").bind(payload.id).first<{ taskId: string }>();
      if (!part) return Response.json({ error: "Task part not found." }, { status: 404 });
      await database.prepare(`UPDATE task_parts SET status = CASE WHEN scheduled_date IS NULL THEN 'backlog' ELSE 'planned' END, actual_minutes = NULL, discrepancy_reason = '', completed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(payload.id).run();
      await refreshSplitTask(database, part.taskId);
    } else if (payload.action === "assign_task") {
      if (!payload.id) throw new Error("Task id is missing.");
      const split = await database.prepare("SELECT COUNT(*) AS count FROM task_parts WHERE task_id = ?").bind(payload.id).first<{ count: number }>();
      if (Number(split?.count || 0) > 0) return Response.json({ error: "Open the task and choose a date for each unfinished part." }, { status: 400 });
      const scheduledDate = cleanDate(payload.scheduledDate);
      if (!scheduledDate) return Response.json({ error: "Choose a valid date." }, { status: 400 });
      await database.prepare("UPDATE tasks SET scheduled_date = ?, status = CASE WHEN status = 'completed' THEN status ELSE 'planned' END, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(scheduledDate, payload.id).run();
    } else if (payload.action === "move_to_brain") {
      if (!payload.id) throw new Error("Task id is missing.");
      await database.prepare("UPDATE tasks SET scheduled_date = NULL, status = 'backlog', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status != 'completed' AND NOT EXISTS (SELECT 1 FROM task_parts WHERE task_id = tasks.id)").bind(payload.id).run();
    } else if (payload.action === "delete_task") {
      if (!payload.id) throw new Error("Task id is missing.");
      const deletion = await database.batch([
        database.prepare("DELETE FROM task_parts WHERE task_id = ?").bind(payload.id),
        database.prepare("DELETE FROM tasks WHERE id = ?").bind(payload.id),
      ]);
      return Response.json({ ok: true, deleted: Number(deletion[1].meta.changes || 0) > 0 }, { headers: noStoreHeaders });
    } else if (payload.action === "toggle_channel") {
      if (!payload.id) throw new Error("Channel id is missing.");
      await database.prepare("UPDATE channels SET active = ? WHERE id = ?").bind(payload.active ? 1 : 0, payload.id).run();
    } else if (payload.action === "generate_log") {
      const date = cleanDate(payload.date);
      if (!date) return Response.json({ error: "Choose a valid log date." }, { status: 400 });
      const [taskResult, partResult] = await Promise.all([
        database.prepare(`
          SELECT id, title, status, estimate_minutes AS estimateMinutes, actual_minutes AS actualMinutes,
            discrepancy_reason AS discrepancyReason, kpi_code AS kpiCode, kpi_units AS kpiUnits, priority
          FROM tasks WHERE scheduled_date = ? AND NOT EXISTS (SELECT 1 FROM task_parts WHERE task_id = tasks.id)
          ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 2 END, sort_order, created_at
        `).bind(date).all<Record<string, unknown>>(),
        database.prepare(`
          SELECT p.id, p.task_id AS parentTaskId, t.title AS parentTitle, p.title AS partTitle,
            p.status, p.estimate_minutes AS estimateMinutes, p.actual_minutes AS actualMinutes,
            p.discrepancy_reason AS discrepancyReason, t.kpi_code AS kpiCode,
            t.kpi_units AS kpiUnits, t.priority, p.sort_order AS partIndex,
            (SELECT COUNT(*) FROM task_parts counted WHERE counted.task_id = p.task_id) AS partCount
          FROM task_parts p JOIN tasks t ON t.id = p.task_id WHERE p.scheduled_date = ?
          ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 2 END, t.sort_order, p.sort_order
        `).bind(date).all<Record<string, unknown>>(),
      ]);
      const taskRows = (taskResult.results || []).map((row) => ({ ...row, kind: "task" }));
      const partRows = (partResult.results || []).map((row) => ({
        ...row,
        kind: "part",
        title: `${row.parentTitle} — ${row.partTitle}`,
        partIndex: Number(row.partIndex) + 1,
        partCount: Number(row.partCount),
      }));
      const rows = [...taskRows, ...partRows];
      const completed = rows.filter((row) => row.status === "completed");
      const plannedMinutes = rows.reduce((sum, row) => sum + Number(row.estimateMinutes || 0), 0);
      const actualMinutes = completed.reduce((sum, row) => sum + Number(row.actualMinutes || 0), 0);
      const affectedTaskIds = [...new Set(partRows.filter((row) => row.status !== "completed").map((row) => String(row.parentTaskId)))];
      await database.batch([
        database.prepare(`
          INSERT INTO daily_logs (id, log_date, total_assigned, completed_count, planned_minutes, actual_minutes, snapshot)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(log_date) DO UPDATE SET total_assigned = excluded.total_assigned,
            completed_count = excluded.completed_count, planned_minutes = excluded.planned_minutes,
            actual_minutes = excluded.actual_minutes, snapshot = excluded.snapshot, updated_at = CURRENT_TIMESTAMP
        `).bind(crypto.randomUUID(), date, rows.length, completed.length, plannedMinutes, actualMinutes, JSON.stringify(rows)),
        database.prepare("UPDATE tasks SET scheduled_date = NULL, status = 'backlog', updated_at = CURRENT_TIMESTAMP WHERE scheduled_date = ? AND status != 'completed' AND NOT EXISTS (SELECT 1 FROM task_parts WHERE task_id = tasks.id)").bind(date),
        database.prepare("UPDATE task_parts SET scheduled_date = NULL, status = 'backlog', updated_at = CURRENT_TIMESTAMP WHERE scheduled_date = ? AND status != 'completed'").bind(date),
      ]);
      for (const taskId of affectedTaskIds) await refreshSplitTask(database, taskId);
    } else {
      return Response.json({ error: "Unknown dashboard action." }, { status: 400 });
    }

    return Response.json({ ok: true }, { headers: noStoreHeaders });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update the dashboard";
    return Response.json({ error: message }, { status: 500 });
  }
}
