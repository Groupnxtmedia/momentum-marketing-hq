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
const recurrenceCadences = new Set(["daily", "weekdays", "weekly", "custom"]);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const recurrenceHorizonDays = 90;

type RecurrenceCadence = "daily" | "weekdays" | "weekly" | "custom";
type KpiLink = { code: string; units: number };
type RecurringTemplate = {
  id: string;
  title: string;
  notes: string;
  cadence: RecurrenceCadence;
  daysOfWeek: number[];
  startsOn: string;
  estimateMinutes: number;
  kpiCode: string | null;
  kpiUnits: number;
  kpis: KpiLink[];
  priority: string;
};

type PartPayload = { id?: string; title?: string; scheduledDate?: string | null; estimateMinutes?: number };
type Payload = {
  action?: string;
  id?: string;
  ids?: string[];
  title?: string;
  notes?: string;
  scheduledDate?: string | null;
  estimateMinutes?: number;
  actualMinutes?: number;
  discrepancyReason?: string;
  kpiCode?: string | null;
  kpiUnits?: number;
  kpis?: Array<{ code?: string; units?: number }>;
  priority?: string;
  date?: string;
  active?: boolean;
  parts?: PartPayload[];
  recurrenceId?: string | null;
  recurrenceCadence?: string;
  recurrenceDays?: number[];
  today?: string;
};
type D1 = ReturnType<typeof getDashboardD1>;

type HistoricalWork = {
  id: string;
  title: string;
  notes: string;
  actualMinutes: number;
  estimateMinutes: number;
  kpis: KpiLink[];
  completedAt: string;
};

const estimateStopWords = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in", "into", "is", "it", "of", "on", "or", "our", "the", "this", "to", "with",
  "add", "create", "do", "get", "make", "new", "task", "update", "work",
]);

function cleanDate(value: unknown) {
  return typeof value === "string" && datePattern.test(value) ? value : null;
}

function cleanMinutes(value: unknown, fallback = 30) {
  return Math.max(1, Math.min(1440, Number(value) || fallback));
}

function cleanIds(value: unknown) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === "string" && id.trim().length > 0).map((id) => id.trim()))].slice(0, 200);
}

function cleanKpis(value: unknown, legacyCode?: unknown, legacyUnits?: unknown): KpiLink[] {
  if (Array.isArray(value)) {
    const unique = new Map<string, KpiLink>();
    for (const item of value.slice(0, kpiCodes.size)) {
      if (!item || typeof item !== "object") continue;
      const code = "code" in item && typeof item.code === "string" ? item.code : "";
      if (!kpiCodes.has(code) || unique.has(code)) continue;
      unique.set(code, { code, units: Math.max(1, Math.min(100, Number("units" in item ? item.units : 1) || 1)) });
    }
    return [...unique.values()];
  }
  return typeof legacyCode === "string" && kpiCodes.has(legacyCode)
    ? [{ code: legacyCode, units: Math.max(1, Math.min(100, Number(legacyUnits) || 1)) }]
    : [];
}

function kpisFromRow(row: Record<string, unknown>) {
  if (typeof row.kpiLinks === "string") {
    try { return cleanKpis(JSON.parse(row.kpiLinks)); } catch { /* fall through to the legacy columns */ }
  }
  return cleanKpis(undefined, row.kpiCode, row.kpiUnits);
}

function addDateDays(value: string, days: number) {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function weekdayForDate(value: string) {
  return new Date(`${value}T12:00:00Z`).getUTCDay();
}

function cleanRecurrenceDays(value: unknown) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b);
}

function resolveRecurrenceDays(cadence: RecurrenceCadence, startsOn: string, requested: unknown) {
  if (cadence === "daily") return [0, 1, 2, 3, 4, 5, 6];
  if (cadence === "weekdays") return [1, 2, 3, 4, 5];
  if (cadence === "weekly") return [weekdayForDate(startsOn)];
  const days = cleanRecurrenceDays(requested);
  if (!days.length) throw new Error("Choose at least one day for the recurring task.");
  return days;
}

function matchesRecurrence(template: RecurringTemplate, date: string) {
  return date >= template.startsOn && template.daysOfWeek.includes(weekdayForDate(date));
}

function recurrenceFromPayload(payload: Payload, values: {
  title: string;
  notes: string;
  scheduledDate: string | null;
  estimateMinutes: number;
  kpiCode: string | null;
  kpiUnits: number;
  kpis: KpiLink[];
  priority: string;
}) {
  if (!payload.recurrenceCadence || payload.recurrenceCadence === "none") return null;
  if (!recurrenceCadences.has(payload.recurrenceCadence)) throw new Error("Choose a valid recurrence cadence.");
  if (!values.scheduledDate) throw new Error("Choose the first day for this recurring task.");
  const cadence = payload.recurrenceCadence as RecurrenceCadence;
  return {
    id: crypto.randomUUID(),
    title: values.title,
    notes: values.notes,
    cadence,
    daysOfWeek: resolveRecurrenceDays(cadence, values.scheduledDate, payload.recurrenceDays),
    startsOn: values.scheduledDate,
    estimateMinutes: values.estimateMinutes,
    kpiCode: values.kpiCode,
    kpiUnits: values.kpiUnits,
    kpis: values.kpis,
    priority: values.priority,
  } satisfies RecurringTemplate;
}

async function insertRecurringTemplate(database: D1, template: RecurringTemplate) {
  await database.prepare(`
    INSERT INTO recurring_tasks (id, title, notes, cadence, days_of_week, starts_on,
      estimate_minutes, kpi_code, kpi_units, kpi_links, priority, active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).bind(template.id, template.title, template.notes, template.cadence, JSON.stringify(template.daysOfWeek),
    template.startsOn, template.estimateMinutes, template.kpiCode, template.kpiUnits, JSON.stringify(template.kpis), template.priority).run();
}

async function materializeRecurringTemplate(database: D1, template: RecurringTemplate, fromDate: string, throughDate: string) {
  const statements = [];
  for (let occurrenceDate = fromDate; occurrenceDate <= throughDate; occurrenceDate = addDateDays(occurrenceDate, 1)) {
    if (!matchesRecurrence(template, occurrenceDate)) continue;
    const occurrenceId = `${template.id}:${occurrenceDate}`;
    const taskId = `rec:${template.id}:${occurrenceDate}`;
    statements.push(database.prepare(`
      INSERT OR IGNORE INTO tasks (id, title, notes, scheduled_date, status, estimate_minutes,
        kpi_code, kpi_units, kpi_links, priority, sort_order)
      SELECT ?, ?, ?, ?, 'planned', ?, ?, ?, ?, ?, 0
      WHERE NOT EXISTS (
        SELECT 1 FROM recurring_task_occurrences WHERE recurring_task_id = ? AND occurrence_date = ?
      )
    `).bind(taskId, template.title, template.notes, occurrenceDate, template.estimateMinutes,
      template.kpiCode, template.kpiUnits, JSON.stringify(template.kpis), template.priority, template.id, occurrenceDate));
    statements.push(database.prepare(`
      INSERT OR IGNORE INTO recurring_task_occurrences (id, recurring_task_id, task_id, occurrence_date)
      SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ?)
    `).bind(occurrenceId, template.id, taskId, occurrenceDate, taskId));
  }
  for (let index = 0; index < statements.length; index += 80) {
    await database.batch(statements.slice(index, index + 80));
  }
}

async function materializeActiveRecurrences(database: D1, today: string) {
  const result = await database.prepare(`
    SELECT recurring.id, recurring.title, recurring.notes, recurring.cadence,
      recurring.days_of_week AS daysOfWeek, recurring.starts_on AS startsOn,
      recurring.estimate_minutes AS estimateMinutes, recurring.kpi_code AS kpiCode,
      recurring.kpi_units AS kpiUnits, recurring.kpi_links AS kpiLinks, recurring.priority,
      MAX(occurrence.occurrence_date) AS lastOccurrenceDate
    FROM recurring_tasks recurring
    LEFT JOIN recurring_task_occurrences occurrence ON occurrence.recurring_task_id = recurring.id
    WHERE recurring.active = 1
    GROUP BY recurring.id
  `).all<Record<string, unknown>>();
  const throughDate = addDateDays(today, recurrenceHorizonDays);
  for (const row of result.results || []) {
    let daysOfWeek: number[] = [];
    try { daysOfWeek = cleanRecurrenceDays(JSON.parse(String(row.daysOfWeek || "[]"))); } catch { daysOfWeek = []; }
    if (!daysOfWeek.length || !recurrenceCadences.has(String(row.cadence))) continue;
    const template: RecurringTemplate = {
      id: String(row.id),
      title: String(row.title),
      notes: String(row.notes || ""),
      cadence: String(row.cadence) as RecurrenceCadence,
      daysOfWeek,
      startsOn: String(row.startsOn),
      estimateMinutes: Number(row.estimateMinutes),
      kpiCode: row.kpiCode ? String(row.kpiCode) : null,
      kpiUnits: Number(row.kpiUnits),
      kpis: kpisFromRow(row),
      priority: String(row.priority || "medium"),
    };
    const nextUncreatedDate = row.lastOccurrenceDate ? addDateDays(String(row.lastOccurrenceDate), 1) : template.startsOn;
    const fromDate = nextUncreatedDate > today ? nextUncreatedDate : today;
    if (fromDate <= throughDate) await materializeRecurringTemplate(database, template, fromDate, throughDate);
  }
}

function parseTask(row: Record<string, unknown>) {
  let recurrenceDays: number[] = [];
  try { recurrenceDays = cleanRecurrenceDays(JSON.parse(String(row.recurrenceDays || "[]"))); } catch { recurrenceDays = []; }
  return {
    ...row,
    estimateMinutes: Number(row.estimateMinutes),
    actualMinutes: row.actualMinutes === null ? null : Number(row.actualMinutes),
    kpiUnits: Number(row.kpiUnits),
    kpis: kpisFromRow(row),
    sortOrder: Number(row.sortOrder),
    recurrenceDays,
    recurrenceActive: row.recurrenceActive === null || row.recurrenceActive === undefined ? null : Boolean(row.recurrenceActive),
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

function plainText(value: string) {
  return value
    .replace("<!--momentum-rich-note-->", " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function estimateTokens(value: string) {
  const tokens = plainText(value).toLowerCase().match(/[a-z0-9]+/g) || [];
  return new Set(tokens
    .map((token) => token.length > 5 ? token.replace(/(ing|ed|es|s)$/i, "") : token)
    .filter((token) => token.length >= 3 && !estimateStopWords.has(token)));
}

function tokenSimilarity(left: Set<string>, right: Set<string>) {
  if (!left.size || !right.size) return 0;
  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection += 1;
  return intersection / Math.sqrt(left.size * right.size);
}

function kpiSimilarity(left: KpiLink[], right: KpiLink[]) {
  if (!left.length || !right.length) return 0;
  const leftCodes = new Set(left.map((link) => link.code));
  const rightCodes = new Set(right.map((link) => link.code));
  let intersection = 0;
  for (const code of leftCodes) if (rightCodes.has(code)) intersection += 1;
  return intersection / new Set([...leftCodes, ...rightCodes]).size;
}

function roundedPlanningMinutes(value: number) {
  return Math.max(5, Math.min(1440, Math.round(value / 5) * 5));
}

function weightedPercentile(values: Array<{ value: number; weight: number }>, percentile: number) {
  const ordered = [...values].sort((a, b) => a.value - b.value);
  const totalWeight = ordered.reduce((sum, item) => sum + item.weight, 0);
  const target = totalWeight * percentile;
  let running = 0;
  for (const item of ordered) {
    running += item.weight;
    if (running >= target) return item.value;
  }
  return ordered.at(-1)?.value || 30;
}

async function recommendEstimate(database: D1, payload: Payload) {
  const title = payload.title?.trim() || "";
  const notes = payload.notes?.trim() || "";
  const requestedKpis = cleanKpis(payload.kpis, payload.kpiCode, payload.kpiUnits);
  const result = await database.prepare(`
    SELECT t.id, t.title, t.notes, t.actual_minutes AS actualMinutes,
      t.estimate_minutes AS estimateMinutes, t.kpi_code AS kpiCode,
      t.kpi_units AS kpiUnits, t.kpi_links AS kpiLinks,
      COALESCE(t.completed_at, t.updated_at) AS completedAt
    FROM tasks t
    WHERE t.status = 'completed' AND t.actual_minutes IS NOT NULL AND t.actual_minutes > 0
    UNION ALL
    SELECT 'part:' || p.id AS id, t.title || ' — ' || p.title AS title, t.notes,
      p.actual_minutes AS actualMinutes, p.estimate_minutes AS estimateMinutes,
      t.kpi_code AS kpiCode, t.kpi_units AS kpiUnits, t.kpi_links AS kpiLinks,
      COALESCE(p.completed_at, p.updated_at) AS completedAt
    FROM task_parts p
    JOIN tasks t ON t.id = p.task_id
    WHERE p.status = 'completed' AND p.actual_minutes IS NOT NULL AND p.actual_minutes > 0
      AND t.status != 'completed'
    ORDER BY completedAt DESC
    LIMIT 500
  `).all<Record<string, unknown>>();

  const history: HistoricalWork[] = (result.results || [])
    .filter((row) => String(row.id) !== payload.id)
    .map((row) => ({
      id: String(row.id),
      title: String(row.title || ""),
      notes: String(row.notes || ""),
      actualMinutes: Number(row.actualMinutes),
      estimateMinutes: Math.max(1, Number(row.estimateMinutes) || 1),
      kpis: kpisFromRow(row),
      completedAt: String(row.completedAt || ""),
    }));

  if (!history.length) {
    return { recommendation: null, message: "Complete and time a few tasks first so Momentum has actual work history to learn from." };
  }

  const queryTokens = estimateTokens(`${title} ${notes}`);
  const normalizedTitle = plainText(title).toLowerCase();
  const scored = history.map((item, index) => {
    const descriptionScore = tokenSimilarity(queryTokens, estimateTokens(`${item.title} ${item.notes}`));
    const selectedKpiScore = kpiSimilarity(requestedKpis, item.kpis);
    const candidateTitle = plainText(item.title).toLowerCase();
    const titleBonus = normalizedTitle.length >= 6 && candidateTitle.length >= 6 &&
      (normalizedTitle.includes(candidateTitle) || candidateTitle.includes(normalizedTitle)) ? 0.16 : 0;
    const score = Math.min(1, descriptionScore * 0.68 + selectedKpiScore * 0.32 + titleBonus);
    return { item, index, score, descriptionScore, selectedKpiScore };
  });

  let basis: "description-kpi" | "description" | "kpi" | "overall" = "overall";
  let matches = scored.filter((entry) => entry.score >= 0.12);
  if (matches.length) {
    const best = matches.reduce((current, entry) => entry.score > current.score ? entry : current, matches[0]);
    basis = best.descriptionScore > 0 && best.selectedKpiScore > 0 ? "description-kpi" : best.descriptionScore > 0 ? "description" : "kpi";
  }
  if (matches.length < 3 && requestedKpis.length) {
    const kpiMatches = scored.filter((entry) => entry.selectedKpiScore > 0);
    if (kpiMatches.length >= matches.length) {
      matches = kpiMatches;
      basis = matches.some((entry) => entry.descriptionScore > 0) ? "description-kpi" : "kpi";
    }
  }
  if (!matches.length) {
    matches = scored;
    basis = "overall";
  }

  const selected = matches
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 20)
    .map((entry) => ({
      ...entry,
      weight: Math.max(0.08, entry.score) * Math.max(0.55, 1 - entry.index / Math.max(1, history.length) * 0.45),
    }));
  const weightedActuals = selected.map((entry) => ({ value: entry.item.actualMinutes, weight: entry.weight }));
  const recommendedMinutes = roundedPlanningMinutes(weightedPercentile(weightedActuals, 0.6));
  let lowMinutes = roundedPlanningMinutes(weightedPercentile(weightedActuals, 0.25));
  let highMinutes = roundedPlanningMinutes(weightedPercentile(weightedActuals, 0.75));
  if (selected.length === 1) {
    lowMinutes = roundedPlanningMinutes(recommendedMinutes * 0.85);
    highMinutes = roundedPlanningMinutes(recommendedMinutes * 1.15);
  }
  lowMinutes = Math.min(lowMinutes, recommendedMinutes);
  highMinutes = Math.max(highMinutes, recommendedMinutes);

  const totalWeight = selected.reduce((sum, entry) => sum + entry.weight, 0);
  const overrunRatio = selected.reduce((sum, entry) => {
    const ratio = Math.max(-0.8, Math.min(3, (entry.item.actualMinutes - entry.item.estimateMinutes) / entry.item.estimateMinutes));
    return sum + ratio * entry.weight;
  }, 0) / Math.max(totalWeight, 0.01);
  const averageScore = selected.reduce((sum, entry) => sum + entry.score, 0) / selected.length;
  const confidence = selected.length >= 6 && averageScore >= 0.28 ? "high" : selected.length >= 3 && averageScore >= 0.14 ? "medium" : "low";
  const basisLabel = basis === "description-kpi" ? "similar descriptions and KPI history"
    : basis === "description" ? "similar task descriptions"
    : basis === "kpi" ? "your selected KPI history"
    : "your completed-task history";

  return {
    recommendation: {
      recommendedMinutes,
      lowMinutes,
      highMinutes,
      confidence,
      sampleSize: selected.length,
      historySize: history.length,
      averageOverrunPercent: Math.round(overrunRatio * 100),
      basis,
      basisLabel,
    },
  };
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

export async function GET(request: Request) {
  try {
    await ensureDashboardSchema();
    const database = getDashboardD1();
    const requestedToday = cleanDate(new URL(request.url).searchParams.get("today"));
    const today = requestedToday || new Date().toISOString().slice(0, 10);
    await materializeActiveRecurrences(database, today);
    const [taskRows, partRows, logRows, channelRows] = await Promise.all([
      database.prepare(`
        SELECT t.id, t.title, t.notes, t.scheduled_date AS scheduledDate, t.status,
          t.estimate_minutes AS estimateMinutes, t.actual_minutes AS actualMinutes,
          t.discrepancy_reason AS discrepancyReason, t.kpi_code AS kpiCode,
          t.kpi_units AS kpiUnits, t.kpi_links AS kpiLinks, t.priority,
          t.sort_order AS sortOrder, t.completed_at AS completedAt,
          t.created_at AS createdAt, t.updated_at AS updatedAt,
          occurrence.recurring_task_id AS recurrenceId, occurrence.occurrence_date AS recurrenceDate,
          recurring.cadence AS recurrenceCadence, recurring.days_of_week AS recurrenceDays,
          recurring.active AS recurrenceActive
        FROM tasks t
        LEFT JOIN recurring_task_occurrences occurrence ON occurrence.task_id = t.id
        LEFT JOIN recurring_tasks recurring ON recurring.id = occurrence.recurring_task_id
        ORDER BY CASE WHEN t.scheduled_date IS NULL THEN 1 ELSE 0 END, t.scheduled_date DESC,
          CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 2 END,
          t.sort_order, t.created_at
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
        snapshot = snapshot.map((item) => item && typeof item === "object"
          ? { ...item, kpis: kpisFromRow(item as Record<string, unknown>) }
          : item);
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

    if (payload.action === "recommend_estimate") {
      return Response.json(await recommendEstimate(database, payload), { headers: noStoreHeaders });
    } else if (payload.action === "create_task") {
      const title = payload.title?.trim();
      if (!title) return Response.json({ error: "Give the task a title." }, { status: 400 });
      const parts = sanitizeParts(payload.parts);
      const notes = payload.notes?.trim() || "";
      const standaloneDate = cleanDate(payload.scheduledDate);
      const scheduledDates = parts.map((part) => part.scheduledDate).filter((date): date is string => Boolean(date)).sort();
      const scheduledDate = parts.length ? scheduledDates[0] || null : standaloneDate;
      const estimate = parts.length ? parts.reduce((sum, part) => sum + part.estimateMinutes, 0) : cleanMinutes(payload.estimateMinutes);
      const kpis = cleanKpis(payload.kpis, payload.kpiCode, payload.kpiUnits);
      const kpiCode = kpis[0]?.code || null;
      const kpiUnits = kpis[0]?.units || 1;
      const priority = payload.priority && priorities.has(payload.priority) ? payload.priority : "medium";
      const recurrence = recurrenceFromPayload(payload, { title, notes, scheduledDate, estimateMinutes: estimate, kpiCode, kpiUnits, kpis, priority });
      if (recurrence && parts.length) return Response.json({ error: "Recurring tasks must be completed in one session. Remove the task split first." }, { status: 400 });

      if (recurrence) {
        await insertRecurringTemplate(database, recurrence);
        const today = cleanDate(payload.today) || new Date().toISOString().slice(0, 10);
        const fromDate = recurrence.startsOn > today ? recurrence.startsOn : today;
        await materializeRecurringTemplate(database, recurrence, fromDate, addDateDays(fromDate, recurrenceHorizonDays));
      } else {
        const taskId = crypto.randomUUID();
        const max = await database.prepare("SELECT COALESCE(MAX(sort_order), 0) AS value FROM tasks WHERE scheduled_date IS ?").bind(scheduledDate).first<{ value: number }>();
        const statements = [database.prepare(`
          INSERT INTO tasks (id, title, notes, scheduled_date, status, estimate_minutes, kpi_code, kpi_units, kpi_links, priority, sort_order)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(taskId, title, notes, scheduledDate, scheduledDate ? "planned" : "backlog", estimate, kpiCode, kpiUnits, JSON.stringify(kpis), priority, Number(max?.value || 0) + 1)];
        for (const part of parts) {
          statements.push(database.prepare(`
            INSERT INTO task_parts (id, task_id, title, scheduled_date, status, estimate_minutes, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).bind(part.id, taskId, part.title, part.scheduledDate, part.scheduledDate ? "planned" : "backlog", part.estimateMinutes, part.sortOrder));
        }
        await database.batch(statements);
        if (parts.length) await refreshSplitTask(database, taskId);
      }
    } else if (payload.action === "update_task") {
      if (!payload.id) throw new Error("Task id is missing.");
      const title = payload.title?.trim();
      if (!title) return Response.json({ error: "Give the task a title." }, { status: 400 });
      const task = await database.prepare(`
        SELECT tasks.status, occurrence.recurring_task_id AS recurrenceId
        FROM tasks LEFT JOIN recurring_task_occurrences occurrence ON occurrence.task_id = tasks.id
        WHERE tasks.id = ?
      `).bind(payload.id).first<{ status: string; recurrenceId: string | null }>();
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
      const kpis = cleanKpis(payload.kpis, payload.kpiCode, payload.kpiUnits);
      const kpiCode = kpis[0]?.code || null;
      const kpiUnits = kpis[0]?.units || 1;
      const priority = payload.priority && priorities.has(payload.priority) ? payload.priority : "medium";
      const notes = payload.notes?.trim() || "";
      const recurrence = task.recurrenceId ? null : recurrenceFromPayload(payload, {
        title,
        notes,
        scheduledDate,
        estimateMinutes: estimate,
        kpiCode,
        kpiUnits,
        kpis,
        priority,
      });
      if (recurrence && parts.length) return Response.json({ error: "Recurring tasks must be completed in one session. Remove the task split first." }, { status: 400 });
      const statements = [database.prepare(`
        UPDATE tasks SET title = ?, notes = ?, kpi_code = ?, kpi_units = ?, kpi_links = ?, priority = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `).bind(title, notes, kpiCode, kpiUnits, JSON.stringify(kpis), priority, payload.id)];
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
      if (recurrence && scheduledDate) {
        await insertRecurringTemplate(database, recurrence);
        await database.prepare(`
          INSERT INTO recurring_task_occurrences (id, recurring_task_id, task_id, occurrence_date)
          VALUES (?, ?, ?, ?)
        `).bind(`${recurrence.id}:${scheduledDate}`, recurrence.id, payload.id, scheduledDate).run();
        const today = cleanDate(payload.today) || new Date().toISOString().slice(0, 10);
        const fromDate = recurrence.startsOn > today ? recurrence.startsOn : today;
        await materializeRecurringTemplate(database, recurrence, fromDate, addDateDays(fromDate, recurrenceHorizonDays));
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
    } else if (payload.action === "bulk_assign_tasks") {
      const ids = cleanIds(payload.ids);
      if (!ids.length) return Response.json({ error: "Select at least one task." }, { status: 400 });
      const scheduledDate = cleanDate(payload.scheduledDate);
      if (!scheduledDate) return Response.json({ error: "Choose a valid date." }, { status: 400 });
      const statements = ids.flatMap((id) => [
        database.prepare(`
          UPDATE task_parts SET scheduled_date = ?, status = 'planned', updated_at = CURRENT_TIMESTAMP
          WHERE task_id = ? AND status != 'completed' AND scheduled_date IS NULL
        `).bind(scheduledDate, id),
        database.prepare(`
          UPDATE tasks SET scheduled_date = ?, status = 'planned', updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'backlog'
            AND NOT EXISTS (SELECT 1 FROM task_parts WHERE task_id = tasks.id)
        `).bind(scheduledDate, id),
      ]);
      for (let index = 0; index < statements.length; index += 80) {
        await database.batch(statements.slice(index, index + 80));
      }
      for (const id of ids) await refreshSplitTask(database, id);
    } else if (payload.action === "move_to_brain") {
      if (!payload.id) throw new Error("Task id is missing.");
      await database.prepare("UPDATE tasks SET scheduled_date = NULL, status = 'backlog', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status != 'completed' AND NOT EXISTS (SELECT 1 FROM task_parts WHERE task_id = tasks.id)").bind(payload.id).run();
    } else if (payload.action === "stop_recurrence") {
      if (!payload.id) throw new Error("Recurring task id is missing.");
      const today = cleanDate(payload.date) || new Date().toISOString().slice(0, 10);
      await database.batch([
        database.prepare("UPDATE recurring_tasks SET active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(payload.id),
        database.prepare(`
          DELETE FROM tasks WHERE status != 'completed' AND id IN (
            SELECT task_id FROM recurring_task_occurrences
            WHERE recurring_task_id = ? AND occurrence_date > ?
          )
        `).bind(payload.id, today),
        database.prepare(`
          DELETE FROM recurring_task_occurrences
          WHERE recurring_task_id = ? AND occurrence_date > ?
            AND task_id NOT IN (SELECT id FROM tasks)
        `).bind(payload.id, today),
      ]);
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
            discrepancy_reason AS discrepancyReason, kpi_code AS kpiCode, kpi_units AS kpiUnits,
            kpi_links AS kpiLinks, priority
          FROM tasks WHERE scheduled_date = ? AND NOT EXISTS (SELECT 1 FROM task_parts WHERE task_id = tasks.id)
          ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 2 END, sort_order, created_at
        `).bind(date).all<Record<string, unknown>>(),
        database.prepare(`
          SELECT p.id, p.task_id AS parentTaskId, t.title AS parentTitle, p.title AS partTitle,
            p.status, p.estimate_minutes AS estimateMinutes, p.actual_minutes AS actualMinutes,
            p.discrepancy_reason AS discrepancyReason, t.kpi_code AS kpiCode,
            t.kpi_units AS kpiUnits, t.kpi_links AS kpiLinks, t.priority, p.sort_order AS partIndex,
            (SELECT COUNT(*) FROM task_parts counted WHERE counted.task_id = p.task_id) AS partCount
          FROM task_parts p JOIN tasks t ON t.id = p.task_id WHERE p.scheduled_date = ?
          ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 2 END, t.sort_order, p.sort_order
        `).bind(date).all<Record<string, unknown>>(),
      ]);
      const taskRows = (taskResult.results || []).map((row) => ({ ...row, kpis: kpisFromRow(row), kind: "task" }));
      const partRows = (partResult.results || []).map((row) => ({
        ...row,
        kpis: kpisFromRow(row),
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
