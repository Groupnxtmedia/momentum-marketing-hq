"use client";

import { ClipboardEvent as ReactClipboardEvent, FormEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

type View = "today" | "calendar" | "brain" | "reports" | "logs";
type Range = "7D" | "4W" | "12W";
type ThemeMode = "light" | "dark";
type Priority = "urgent" | "high" | "medium" | "low";
type RecurrenceCadence = "none" | "daily" | "weekdays" | "weekly" | "custom";
type KpiLink = { code: string; units: number };

type TaskPart = {
  id: string;
  taskId: string;
  title: string;
  scheduledDate: string | null;
  status: "planned" | "completed" | "backlog";
  estimateMinutes: number;
  actualMinutes: number | null;
  discrepancyReason: string;
  sortOrder: number;
  completedAt: string | null;
  createdAt: string;
};

type Task = {
  id: string;
  title: string;
  notes: string;
  scheduledDate: string | null;
  status: "planned" | "completed" | "backlog";
  estimateMinutes: number;
  actualMinutes: number | null;
  discrepancyReason: string;
  kpiCode: string | null;
  kpiUnits: number;
  kpis: KpiLink[];
  priority: Priority;
  sortOrder: number;
  completedAt: string | null;
  createdAt: string;
  recurrenceId: string | null;
  recurrenceDate: string | null;
  recurrenceCadence: Exclude<RecurrenceCadence, "none"> | null;
  recurrenceDays: number[];
  recurrenceActive: boolean | null;
  parts: TaskPart[];
};

type WorkItem = {
  key: string;
  task: Task;
  part: TaskPart | null;
  status: "planned" | "completed" | "backlog";
  estimateMinutes: number;
  actualMinutes: number | null;
  discrepancyReason: string;
  completedAt: string | null;
};

type DayLog = {
  id: string;
  logDate: string;
  totalAssigned: number;
  completedCount: number;
  plannedMinutes: number;
  actualMinutes: number;
  snapshot: Array<Pick<Task, "id" | "title" | "status" | "estimateMinutes" | "actualMinutes" | "discrepancyReason" | "kpiCode" | "kpiUnits"> & { kpis?: KpiLink[]; priority?: Priority; kind?: "task" | "part"; partIndex?: number; partCount?: number }>;
  createdAt: string;
};

type Channel = { id: string; name: string; shortLabel: string; active: boolean; sortOrder: number };

type TaskDraft = {
  id?: string;
  title: string;
  notes: string;
  scheduledDate: string;
  estimateMinutes: number;
  kpis: KpiLink[];
  priority: Priority;
  recurrenceId?: string;
  recurrenceCadence: RecurrenceCadence;
  recurrenceDays: number[];
  recurrenceActive?: boolean | null;
  parts: Array<{
    id?: string;
    title: string;
    scheduledDate: string;
    estimateMinutes: number;
    status?: TaskPart["status"];
    actualMinutes?: number | null;
  }>;
};

type EstimateRecommendation = {
  recommendedMinutes: number;
  lowMinutes: number;
  highMinutes: number;
  confidence: "low" | "medium" | "high";
  sampleSize: number;
  historySize: number;
  averageOverrunPercent: number;
  basis: "description-kpi" | "description" | "kpi" | "overall";
  basisLabel: string;
};

const KPI_DEFS = [
  { code: "CP", label: "Content Produced", short: "Produced", target: 13, tone: "coral" },
  { code: "PO", label: "Content Published", short: "Published", target: 4, tone: "violet" },
  { code: "DA", label: "Designs / Assets Developed", short: "Assets", target: 5, tone: "blue" },
  { code: "OP", label: "Campaigns Improved", short: "Improved", target: 2, tone: "green" },
  { code: "ST", label: "Split Tests Launched", short: "Split Tests", target: 2, tone: "amber" },
  { code: "RG", label: "Reports Generated", short: "Reports", target: 2, tone: "blue" },
  { code: "UGC", label: "UGC Briefs Created", short: "UGC Briefs", target: 3, tone: "violet" },
  { code: "CW", label: "Copy Written", short: "Copy", target: 1, tone: "coral" },
  { code: "BC", label: "Blogs Created", short: "Blogs", target: 3, tone: "green" },
  { code: "AR", label: "Ads Reviewed", short: "Reviewed", target: 7, tone: "amber" },
] as const;

function normalizedKpis(item: { kpis?: KpiLink[]; kpiCode?: string | null; kpiUnits?: number }) {
  if (Array.isArray(item.kpis)) {
    return item.kpis.filter((link) => KPI_DEFS.some((definition) => definition.code === link.code));
  }
  return item.kpiCode && KPI_DEFS.some((definition) => definition.code === item.kpiCode)
    ? [{ code: item.kpiCode, units: Math.max(1, Number(item.kpiUnits) || 1) }]
    : [];
}

function kpiUnitsFor(item: { kpis?: KpiLink[]; kpiCode?: string | null; kpiUnits?: number }, code: string) {
  return normalizedKpis(item).find((link) => link.code === code)?.units || 0;
}

const PRIORITY_DEFS: ReadonlyArray<{ value: Priority; label: string; short: string }> = [
  { value: "urgent", label: "Urgent", short: "Urgent" },
  { value: "high", label: "High-Priority", short: "High-Priority" },
  { value: "medium", label: "Medium Priority", short: "Medium Priority" },
  { value: "low", label: "Low Priority", short: "Low Priority" },
];

const PRIORITY_ORDER: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

const WEEKDAY_DEFS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 0, label: "Sun" },
] as const;

const RECURRENCE_OPTIONS: ReadonlyArray<{ value: RecurrenceCadence; label: string }> = [
  { value: "none", label: "Does not repeat" },
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Every weekday" },
  { value: "weekly", label: "Weekly" },
  { value: "custom", label: "Selected weekdays" },
];

const NAV: Array<{ id: View; label: string; icon: string }> = [
  { id: "today", label: "Today", icon: "⌂" },
  { id: "calendar", label: "Calendar", icon: "□" },
  { id: "brain", label: "Brain dump", icon: "◇" },
  { id: "reports", label: "Reports", icon: "↗" },
  { id: "logs", label: "Daily logs", icon: "≡" },
];

const emptyDraft: TaskDraft = {
  title: "",
  notes: "",
  scheduledDate: "",
  estimateMinutes: 30,
  kpis: [],
  priority: "medium",
  recurrenceCadence: "none",
  recurrenceDays: [],
  parts: [],
};

const RICH_NOTE_PREFIX = "<!--momentum-rich-note-->";

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function notesToEditorHtml(value: string) {
  if (!value) return "";
  if (value.startsWith(RICH_NOTE_PREFIX)) return value.slice(RICH_NOTE_PREFIX.length);
  return escapeHtml(value).replace(/\r?\n/g, "<br>");
}

function notesToPlainText(value: string) {
  if (!value) return "";
  if (!value.startsWith(RICH_NOTE_PREFIX)) return value.replace(/\s+/g, " ").trim();
  return value.slice(RICH_NOTE_PREFIX.length)
    .replace(/<div[^>]*class=["'][^"']*note-check-item[^"']*["'][^>]*data-checked=["']true["'][^>]*>/gi, " ✓ ")
    .replace(/<div[^>]*class=["'][^"']*note-check-item[^"']*["'][^>]*>/gi, " ☐ ")
    .replace(/<li[^>]*>/gi, " • ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/div>|<\/p>|<\/li>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeRichNotesHtml(value: string) {
  const template = document.createElement("template");
  template.innerHTML = value;
  const allowedTags = new Set(["B", "STRONG", "I", "EM", "U", "S", "STRIKE", "UL", "OL", "LI", "DIV", "P", "BR", "SPAN"]);
  const blockedTags = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "IMG", "SVG", "MATH"]);
  Array.from(template.content.querySelectorAll("*")).forEach((element) => {
    if (blockedTags.has(element.tagName)) {
      element.remove();
      return;
    }
    if (!allowedTags.has(element.tagName)) {
      element.replaceWith(...Array.from(element.childNodes));
      return;
    }
    const isChecklistItem = element.classList.contains("note-check-item");
    const isChecklistToggle = element.classList.contains("note-check-toggle");
    const isChecklistText = element.classList.contains("note-check-text");
    const checked = isChecklistItem && element.getAttribute("data-checked") === "true";
    Array.from(element.attributes).forEach((attribute) => element.removeAttribute(attribute.name));
    if (isChecklistItem) {
      element.className = checked ? "note-check-item is-checked" : "note-check-item";
      element.setAttribute("data-checked", String(checked));
    } else if (isChecklistToggle) {
      element.className = "note-check-toggle";
      element.setAttribute("contenteditable", "false");
      element.setAttribute("role", "checkbox");
      element.setAttribute("aria-checked", element.textContent === "☑" ? "true" : "false");
      element.setAttribute("tabindex", "0");
    } else if (isChecklistText) {
      element.className = "note-check-text";
    }
  });
  return template.innerHTML;
}

function RichNotesEditor({ value, title, onChange }: { value: string; title: string; onChange: (value: string) => void }) {
  const editorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const rawHtml = notesToEditorHtml(value);
    const nextHtml = value.startsWith(RICH_NOTE_PREFIX) ? sanitizeRichNotesHtml(rawHtml) : rawHtml;
    if (editor.innerHTML !== nextHtml) editor.innerHTML = nextHtml;
  }, [value]);

  const syncValue = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const hasChecklist = Boolean(editor.querySelector(".note-check-item"));
    const isEmpty = !editor.textContent?.replace(/\u00a0/g, " ").trim() && !hasChecklist;
    onChange(isEmpty ? "" : `${RICH_NOTE_PREFIX}${editor.innerHTML}`);
  }, [onChange]);

  function runFormat(command: string) {
    editorRef.current?.focus();
    document.execCommand(command, false);
    syncValue();
  }

  function createChecklistItem(label = "Checklist item") {
    const item = document.createElement("div");
    item.className = "note-check-item";
    item.dataset.checked = "false";
    item.innerHTML = `<span class="note-check-toggle" contenteditable="false" role="checkbox" aria-checked="false" tabindex="0">☐</span> <span class="note-check-text">${escapeHtml(label)}</span>`;
    return item;
  }

  function insertChecklist() {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const selectedText = window.getSelection()?.toString().trim() || "Checklist item";
    document.execCommand("insertHTML", false, createChecklistItem(selectedText).outerHTML);
    syncValue();
  }

  function toggleChecklist(target: HTMLElement) {
    const item = target.closest<HTMLElement>(".note-check-item");
    if (!item) return;
    const checked = item.dataset.checked !== "true";
    item.dataset.checked = String(checked);
    item.classList.toggle("is-checked", checked);
    const toggle = item.querySelector<HTMLElement>(".note-check-toggle");
    if (toggle) {
      toggle.textContent = checked ? "☑" : "☐";
      toggle.setAttribute("aria-checked", String(checked));
    }
    syncValue();
  }

  function handleEditorClick(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.closest(".note-check-toggle")) toggleChecklist(target);
  }

  function handleEditorKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.closest(".note-check-toggle") && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      toggleChecklist(target);
      return;
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    const selection = window.getSelection();
    const anchor = selection?.anchorNode;
    const anchorElement = anchor instanceof HTMLElement ? anchor : anchor?.parentElement;
    const currentItem = anchorElement?.closest<HTMLElement>(".note-check-item");
    if (!currentItem) return;
    event.preventDefault();
    const nextItem = createChecklistItem();
    currentItem.after(nextItem);
    const nextText = nextItem.querySelector(".note-check-text");
    if (nextText && selection) {
      const range = document.createRange();
      range.selectNodeContents(nextText);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    syncValue();
  }

  function handlePaste(event: ReactClipboardEvent<HTMLDivElement>) {
    event.preventDefault();
    document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
    syncValue();
  }

  function exportNote() {
    const editor = editorRef.current;
    if (!editor) return;
    const clone = editor.cloneNode(true) as HTMLElement;
    clone.querySelectorAll<HTMLElement>(".note-check-item").forEach((item) => {
      const checked = item.dataset.checked === "true";
      const label = item.querySelector<HTMLElement>(".note-check-text")?.innerText.trim() || "Checklist item";
      item.replaceWith(document.createTextNode(`[${checked ? "x" : " "}] ${label}\n`));
    });
    clone.querySelectorAll("li").forEach((item) => item.prepend(document.createTextNode("• ")));
    clone.querySelectorAll("br").forEach((breakNode) => breakNode.replaceWith(document.createTextNode("\n")));
    clone.querySelectorAll("div,p,li").forEach((block) => block.append(document.createTextNode("\n")));
    const text = (clone.textContent || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const download = document.createElement("a");
    const safeTitle = (title || "task").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "task";
    download.href = url;
    download.download = `${safeTitle}-notes.txt`;
    document.body.append(download);
    download.click();
    download.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  const keepSelection = (event: ReactMouseEvent<HTMLButtonElement>) => event.preventDefault();

  return (
    <div className="rich-notes">
      <div className="notes-toolbar" role="toolbar" aria-label="Notes formatting">
        <button type="button" className="format-bold" onMouseDown={keepSelection} onClick={() => runFormat("bold")} title="Bold" aria-label="Bold">B</button>
        <button type="button" className="format-italic" onMouseDown={keepSelection} onClick={() => runFormat("italic")} title="Italic" aria-label="Italic">I</button>
        <button type="button" className="format-underline" onMouseDown={keepSelection} onClick={() => runFormat("underline")} title="Underline" aria-label="Underline">U</button>
        <button type="button" className="format-strike" onMouseDown={keepSelection} onClick={() => runFormat("strikeThrough")} title="Strikethrough" aria-label="Strikethrough">S</button>
        <span className="toolbar-divider" aria-hidden="true" />
        <button type="button" className="format-list" onMouseDown={keepSelection} onClick={() => runFormat("insertUnorderedList")} title="Bulleted list" aria-label="Bulleted list"><b>•</b> List</button>
        <button type="button" className="format-list" onMouseDown={keepSelection} onClick={insertChecklist} title="Checklist" aria-label="Insert checklist item"><b>☑</b> Checklist</button>
        <button type="button" className="notes-export" onClick={exportNote} title="Export note as a text file" aria-label="Export note as a text file">↓ TXT</button>
      </div>
      <div
        ref={editorRef}
        className="rich-notes-editor"
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label="Task notes"
        data-placeholder="Context, links, checklists, or a clear definition of done"
        suppressContentEditableWarning
        onInput={syncValue}
        onBlur={syncValue}
        onClick={handleEditorClick}
        onKeyDown={handleEditorKeyDown}
        onPaste={handlePaste}
      />
    </div>
  );
}

function normalizedPriority(value?: string): Priority {
  return PRIORITY_DEFS.some((priority) => priority.value === value) ? value as Priority : "medium";
}

function priorityShortLabel(value?: string) {
  const normalized = normalizedPriority(value);
  return PRIORITY_DEFS.find((priority) => priority.value === normalized)?.short || "Medium";
}

function sortTasksByPriority(a: Task, b: Task) {
  return PRIORITY_ORDER[normalizedPriority(a.priority)] - PRIORITY_ORDER[normalizedPriority(b.priority)]
    || a.sortOrder - b.sortOrder
    || a.createdAt.localeCompare(b.createdAt);
}

function sortWorkItems(a: WorkItem, b: WorkItem) {
  return sortTasksByPriority(a.task, b.task) || (a.part?.sortOrder || 0) - (b.part?.sortOrder || 0);
}

function taskWorkItem(task: Task): WorkItem {
  return {
    key: `task-${task.id}`,
    task,
    part: null,
    status: task.status,
    estimateMinutes: task.estimateMinutes,
    actualMinutes: task.actualMinutes,
    discrepancyReason: task.discrepancyReason,
    completedAt: task.completedAt,
  };
}

function partWorkItem(task: Task, part: TaskPart): WorkItem {
  return {
    key: `part-${part.id}`,
    task,
    part,
    status: part.status,
    estimateMinutes: part.estimateMinutes,
    actualMinutes: part.actualMinutes,
    discrepancyReason: part.discrepancyReason,
    completedAt: part.completedAt,
  };
}

function workItemsForDate(tasks: Task[], date: string) {
  return tasks.flatMap((task) => task.parts.length
    ? task.parts.filter((part) => part.scheduledDate === date).map((part) => partWorkItem(task, part))
    : task.scheduledDate === date ? [taskWorkItem(task)] : []).sort(sortWorkItems);
}

function toDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function fromDateKey(value: string) {
  return new Date(`${value}T12:00:00`);
}

function addDays(date: Date, count: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + count);
  return next;
}

function startOfWeek(date: Date) {
  const start = new Date(date);
  const day = start.getDay();
  start.setDate(start.getDate() - (day === 0 ? 6 : day - 1));
  start.setHours(0, 0, 0, 0);
  return start;
}

function formatMinutes(minutes: number | null) {
  if (minutes === null || Number.isNaN(minutes)) return "—";
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (!hours) return `${mins}m`;
  return mins ? `${hours}h ${mins}m` : `${hours}h`;
}

function formatDay(value: string, withYear = false) {
  return new Intl.DateTimeFormat("en-CA", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: withYear ? "numeric" : undefined,
  }).format(fromDateKey(value));
}

function scheduledTheme(date = new Date()): ThemeMode {
  const hour = date.getHours();
  return hour >= 19 || hour < 6 ? "dark" : "light";
}

function recurrenceLabel(cadence: Task["recurrenceCadence"] | RecurrenceCadence, days: number[], active: boolean | null = true) {
  if (!cadence || cadence === "none") return "";
  if (active === false) return "Repeat ended";
  if (cadence === "daily") return "Daily";
  if (cadence === "weekdays") return "Weekdays";
  if (cadence === "weekly") {
    const day = WEEKDAY_DEFS.find((item) => item.value === days[0])?.label;
    return day ? `Weekly · ${day}` : "Weekly";
  }
  const labels = WEEKDAY_DEFS.filter((item) => days.includes(item.value)).map((item) => item.label);
  return labels.length ? labels.join(" · ") : "Selected days";
}

function TaskRow({ item, onComplete, onEdit, onReopen, onMove, compact = false, selectable = false, selected = false, onSelect }: {
  item: WorkItem;
  onComplete: (item: WorkItem) => void;
  onEdit: (task: Task) => void;
  onReopen: (item: WorkItem) => void;
  onMove?: (task: Task) => void;
  compact?: boolean;
  selectable?: boolean;
  selected?: boolean;
  onSelect?: (task: Task) => void;
}) {
  const { task, part } = item;
  const isContainer = task.parts.length > 0 && !part;
  const completedParts = task.parts.filter((taskPart) => taskPart.status === "completed").length;
  const taskKpis = normalizedKpis(task);
  const partNumber = part ? task.parts.findIndex((taskPart) => taskPart.id === part.id) + 1 : 0;
  const timing = item.status === "completed" ? `${formatMinutes(item.actualMinutes)} actual` : `${formatMinutes(item.estimateMinutes)} estimated`;
  const plainNotes = notesToPlainText(task.notes);
  const notePreview = plainNotes.length > 100 ? `${plainNotes.slice(0, 97)}…` : plainNotes;
  const detail = isContainer
    ? `${completedParts} of ${task.parts.length} parts complete · ${formatMinutes(task.estimateMinutes)} total`
    : part ? `Part ${partNumber} of ${task.parts.length}: ${part.title} · ${timing}` : `${timing}${notePreview ? ` · ${notePreview}` : ""}`;
  return (
    <div className={`live-task-pill ${item.status === "completed" ? "is-done" : ""} ${isContainer ? "is-split-container" : ""} ${compact ? "compact" : ""} ${selectable ? "is-selectable" : ""} ${selected ? "is-selected" : ""}`}>
      {selectable ? <button
        type="button"
        className="bulk-select-check"
        aria-label={`${selected ? "Remove" : "Select"} ${task.title}`}
        aria-pressed={selected}
        onClick={() => onSelect?.(task)}
      >{selected ? "✓" : ""}</button> : <button
        className={`task-check ${isContainer ? "part-progress-check" : ""}`}
        aria-label={isContainer ? `View ${task.title} parts` : item.status === "completed" ? `Reopen ${part?.title || task.title}` : `Complete ${part?.title || task.title}`}
        onClick={() => isContainer ? onEdit(task) : item.status === "completed" ? onReopen(item) : onComplete(item)}
      >{isContainer ? `${completedParts}/${task.parts.length}` : item.status === "completed" ? "✓" : ""}</button>}
      <button className="task-main" onClick={() => selectable ? onSelect?.(task) : onEdit(task)}>
        <strong>{task.title}</strong>
        <small>{detail}</small>
      </button>
      <div className="task-labels">
        <span className={`priority-badge priority-${normalizedPriority(task.priority)}`} title={`${PRIORITY_DEFS.find((item) => item.value === normalizedPriority(task.priority))?.label || "Medium Priority"} task`}>{priorityShortLabel(task.priority)}</span>
        {task.recurrenceCadence && <span className={`recurrence-badge ${task.recurrenceActive === false ? "is-ended" : ""}`} title="Recurring task">↻ {recurrenceLabel(task.recurrenceCadence, task.recurrenceDays, task.recurrenceActive)}</span>}
        {task.parts.length > 0 && <span className="parts-badge">{completedParts}/{task.parts.length} parts</span>}
        {!!taskKpis.length && <span className="task-kpi-list">{taskKpis.map((link) => { const definition = KPI_DEFS.find((item) => item.code === link.code); return definition ? <span className={`task-kpi ${definition.tone}`} key={link.code}>{link.code}{link.units > 1 ? ` ×${link.units}` : ""}</span> : null; })}</span>}
      </div>
      {!selectable && onMove && item.status !== "completed" && <button className="pill-action" onClick={() => onMove(task)}>{task.parts.length ? "Plan parts" : "Schedule"}</button>}
      {!selectable && <button className="edit-dot" onClick={() => onEdit(task)} aria-label={`Edit ${task.title}`}>•••</button>}
    </div>
  );
}

export default function Dashboard() {
  const today = useMemo(() => toDateKey(new Date()), []);
  const [view, setView] = useState<View>("today");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [logs, setLogs] = useState<DayLog[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState("");
  const [mobileNav, setMobileNav] = useState(false);
  const [taskDraft, setTaskDraft] = useState<TaskDraft | null>(null);
  const [completing, setCompleting] = useState<WorkItem | null>(null);
  const [completionActual, setCompletionActual] = useState(30);
  const [completionReason, setCompletionReason] = useState("");
  const [assigning, setAssigning] = useState<Task | null>(null);
  const [assignDate, setAssignDate] = useState(today);
  const [bulkSelecting, setBulkSelecting] = useState(false);
  const [selectedBacklogIds, setSelectedBacklogIds] = useState<string[]>([]);
  const [bulkDate, setBulkDate] = useState(today);
  const [calendarCursor, setCalendarCursor] = useState(() => fromDateKey(today));
  const [selectedDate, setSelectedDate] = useState(today);
  const [reportRange, setReportRange] = useState<Range>("7D");
  const [channelEditor, setChannelEditor] = useState(false);
  const [selectedKpi, setSelectedKpi] = useState<(typeof KPI_DEFS)[number] | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>("light");
  const [themeOverride, setThemeOverride] = useState<ThemeMode | null>(null);
  const [greeting, setGreeting] = useState("Welcome back");
  const [estimateRecommendation, setEstimateRecommendation] = useState<EstimateRecommendation | null>(null);
  const [estimateRecommendationMessage, setEstimateRecommendationMessage] = useState("");
  const [recommendationLoading, setRecommendationLoading] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      const response = await fetch(`/api/dashboard?today=${today}&fresh=${Date.now()}`, { cache: "no-store" });
      const data = await response.json() as { tasks?: Task[]; logs?: DayLog[]; channels?: Channel[]; error?: string };
      if (!response.ok) throw new Error(data.error || "Unable to load your workspace");
      setTasks(data.tasks || []);
      setLogs(data.logs || []);
      setChannels(data.channels || []);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Unable to load your workspace");
    } finally {
      setLoading(false);
    }
  }, [today]);

  useEffect(() => { void loadDashboard(); }, [loadDashboard]);
  useEffect(() => {
    const hour = new Date().getHours();
    setGreeting(hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");
  }, []);
  useEffect(() => {
    let lastScheduledTheme = scheduledTheme();
    const syncTheme = () => {
      const nextScheduledTheme = scheduledTheme();
      if (nextScheduledTheme !== lastScheduledTheme) {
        lastScheduledTheme = nextScheduledTheme;
        setThemeOverride(null);
      }
      const nextTheme = themeOverride || nextScheduledTheme;
      setThemeMode(nextTheme);
      document.documentElement.dataset.momentumTheme = nextTheme;
    };

    syncTheme();
    const timer = window.setInterval(syncTheme, 60_000);
    document.addEventListener("visibilitychange", syncTheme);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", syncTheme);
      delete document.documentElement.dataset.momentumTheme;
    };
  }, [themeOverride]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!taskDraft || taskDraft.title.trim().length < 3) {
      setEstimateRecommendation(null);
      setEstimateRecommendationMessage("");
      setRecommendationLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setRecommendationLoading(true);
      try {
        const response = await fetch("/api/dashboard", {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            action: "recommend_estimate",
            id: taskDraft.id,
            title: taskDraft.title,
            notes: taskDraft.notes,
            kpis: taskDraft.kpis,
          }),
        });
        const data = await response.json() as { recommendation?: EstimateRecommendation | null; message?: string; error?: string };
        if (!response.ok) throw new Error(data.error || "Unable to calculate a recommendation");
        setEstimateRecommendation(data.recommendation || null);
        setEstimateRecommendationMessage(data.message || "");
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setEstimateRecommendation(null);
        setEstimateRecommendationMessage(error instanceof Error ? error.message : "Unable to calculate a recommendation");
      } finally {
        if (!controller.signal.aborted) setRecommendationLoading(false);
      }
    }, 650);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [taskDraft?.id, taskDraft?.title, taskDraft?.notes, taskDraft?.kpis]);

  const request = useCallback(async (payload: Record<string, unknown>, success: string, refresh = true) => {
    setSaving(true);
    try {
      const response = await fetch("/api/dashboard", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || "Unable to save your change");
      if (refresh) await loadDashboard();
      setToast(success);
      return true;
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Unable to save your change");
      return false;
    } finally {
      setSaving(false);
    }
  }, [loadDashboard]);

  const todayTasks = useMemo(() => workItemsForDate(tasks, today), [tasks, today]);
  const backlog = useMemo(() => tasks.filter((task) => task.parts.length
    ? task.parts.some((part) => part.status !== "completed" && !part.scheduledDate)
    : task.status === "backlog").sort(sortTasksByPriority), [tasks]);
  const selectedBacklogSet = useMemo(() => new Set(selectedBacklogIds), [selectedBacklogIds]);
  const completedToday = todayTasks.filter((item) => item.status === "completed").length;
  const plannedToday = todayTasks.reduce((sum, item) => sum + item.estimateMinutes, 0);
  const remainingTodayTasks = useMemo(() => todayTasks.filter((item) => item.status !== "completed"), [todayTasks]);
  const remainingTodayMinutes = remainingTodayTasks.reduce((sum, item) => sum + item.estimateMinutes, 0);
  const weekStart = useMemo(() => startOfWeek(fromDateKey(today)), [today]);
  const weeklyCompleted = useMemo(() => tasks.filter((task) => task.status === "completed" && task.completedAt && new Date(task.completedAt) >= weekStart), [tasks, weekStart]);
  const weeklyTotals = useMemo(() => Object.fromEntries(KPI_DEFS.map((kpi) => [kpi.code, weeklyCompleted.reduce((sum, task) => sum + kpiUnitsFor(task, kpi.code), 0)])), [weeklyCompleted]);
  const selectedKpiTasks = selectedKpi ? weeklyCompleted.filter((task) => kpiUnitsFor(task, selectedKpi.code) > 0) : [];
  const activeChannels = channels.filter((channel) => channel.active);

  useEffect(() => {
    const backlogIds = new Set(backlog.map((task) => task.id));
    setSelectedBacklogIds((current) => current.filter((id) => backlogIds.has(id)));
  }, [backlog]);

  const calendarDays = useMemo(() => {
    const first = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth(), 1, 12);
    const gridStart = addDays(first, -first.getDay());
    return Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
  }, [calendarCursor]);
  const selectedTasks = workItemsForDate(tasks, selectedDate);

  const completedWorkItems = useMemo(() => tasks.flatMap((task) => task.parts.length
    ? task.parts.filter((part) => part.status === "completed").map((part) => partWorkItem(task, part))
    : task.status === "completed" ? [taskWorkItem(task)] : []), [tasks]);

  const reportConfig = reportRange === "7D" ? { days: 7, bucket: 1 } : reportRange === "4W" ? { days: 28, bucket: 7 } : { days: 84, bucket: 7 };
  const reportStart = useMemo(() => addDays(fromDateKey(today), -(reportConfig.days - 1)), [today, reportConfig.days]);
  const rangeTasks = completedWorkItems.filter((item) => item.completedAt && new Date(item.completedAt) >= reportStart);
  const chartBars = useMemo(() => {
    const bars = [];
    for (let offset = 0; offset < reportConfig.days; offset += reportConfig.bucket) {
      const start = addDays(reportStart, offset);
      const end = addDays(start, reportConfig.bucket);
      const value = completedWorkItems.filter((item) => item.completedAt && new Date(item.completedAt) >= start && new Date(item.completedAt) < end).length;
      bars.push({ label: reportConfig.bucket === 1 ? start.toLocaleDateString("en-CA", { weekday: "short" }).slice(0, 2) : start.toLocaleDateString("en-CA", { month: "short", day: "numeric" }), value });
    }
    return bars;
  }, [completedWorkItems, reportConfig.bucket, reportConfig.days, reportStart]);
  const chartMax = Math.max(1, ...chartBars.map((bar) => bar.value));
  const rangePlanned = rangeTasks.reduce((sum, item) => sum + item.estimateMinutes, 0);
  const rangeActual = rangeTasks.reduce((sum, item) => sum + (item.actualMinutes || 0), 0);
  const estimateAccuracy = rangeTasks.length ? Math.max(0, Math.round(rangeTasks.reduce((sum, item) => {
    const actual = item.actualMinutes || item.estimateMinutes;
    return sum + Math.max(0, 1 - Math.abs(actual - item.estimateMinutes) / item.estimateMinutes);
  }, 0) / rangeTasks.length * 100)) : 0;

  function navigate(next: View) {
    setView(next);
    setMobileNav(false);
  }

  function openNewTask(date: string | null = today) {
    setEstimateRecommendation(null);
    setEstimateRecommendationMessage("");
    setTaskDraft({ ...emptyDraft, scheduledDate: date || "", recurrenceDays: [], parts: [] });
  }

  function openEditTask(task: Task) {
    setEstimateRecommendation(null);
    setEstimateRecommendationMessage("");
    setTaskDraft({
      id: task.id,
      title: task.title,
      notes: task.notes,
      scheduledDate: task.scheduledDate || "",
      estimateMinutes: task.estimateMinutes,
      kpis: normalizedKpis(task),
      priority: normalizedPriority(task.priority),
      recurrenceId: task.recurrenceId || undefined,
      recurrenceCadence: task.recurrenceCadence || "none",
      recurrenceDays: task.recurrenceDays || [],
      recurrenceActive: task.recurrenceActive,
      parts: task.parts.map((part) => ({
        id: part.id,
        title: part.title,
        scheduledDate: part.scheduledDate || "",
        estimateMinutes: part.estimateMinutes,
        status: part.status,
        actualMinutes: part.actualMinutes,
      })),
    });
  }

  function setPartCount(count: number) {
    if (!taskDraft) return;
    if (count && taskDraft.recurrenceCadence !== "none") {
      setToast("Recurring tasks stay as single-session tasks. Turn off the cadence before splitting it.");
      return;
    }
    if (!count) {
      if (taskDraft.parts.some((part) => part.status === "completed")) {
        setToast("Reopen completed parts before returning this to a single-session task.");
        return;
      }
      setTaskDraft({ ...taskDraft, parts: [] });
      return;
    }
    const next = Array.from({ length: count }, (_, index) => taskDraft.parts[index] || {
      title: `Part ${index + 1}`,
      scheduledDate: index === 0 ? taskDraft.scheduledDate : "",
      estimateMinutes: Math.max(1, Math.round(taskDraft.estimateMinutes / count)),
    });
    if (taskDraft.parts.slice(count).some((part) => part.status === "completed")) {
      setToast("Reopen the completed part before removing it from this plan.");
      return;
    }
    setTaskDraft({ ...taskDraft, parts: next });
  }

  function updateDraftPart(index: number, changes: Partial<TaskDraft["parts"][number]>) {
    if (!taskDraft) return;
    setTaskDraft({ ...taskDraft, parts: taskDraft.parts.map((part, partIndex) => partIndex === index ? { ...part, ...changes } : part) });
  }

  function setRecurrenceCadence(cadence: RecurrenceCadence) {
    if (!taskDraft || taskDraft.recurrenceId) return;
    if (cadence !== "none" && taskDraft.parts.length) {
      setToast("Return this to a single-session task before adding a cadence.");
      return;
    }
    setTaskDraft({
      ...taskDraft,
      recurrenceCadence: cadence,
      recurrenceDays: cadence === "custom" ? taskDraft.recurrenceDays : [],
    });
  }

  function toggleRecurrenceDay(day: number) {
    if (!taskDraft || taskDraft.recurrenceId) return;
    const selected = taskDraft.recurrenceDays.includes(day);
    setTaskDraft({
      ...taskDraft,
      recurrenceDays: selected ? taskDraft.recurrenceDays.filter((item) => item !== day) : [...taskDraft.recurrenceDays, day],
    });
  }

  function toggleDraftKpi(code: string) {
    if (!taskDraft) return;
    const selected = taskDraft.kpis.some((link) => link.code === code);
    setTaskDraft({
      ...taskDraft,
      kpis: selected ? taskDraft.kpis.filter((link) => link.code !== code) : [...taskDraft.kpis, { code, units: 1 }],
    });
  }

  function updateDraftKpiUnits(code: string, units: number) {
    if (!taskDraft) return;
    setTaskDraft({
      ...taskDraft,
      kpis: taskDraft.kpis.map((link) => link.code === code ? { ...link, units: Math.max(1, Math.min(100, units || 1)) } : link),
    });
  }

  function useEstimateRecommendation() {
    if (!taskDraft || !estimateRecommendation) return;
    const target = estimateRecommendation.recommendedMinutes;
    if (!taskDraft.parts.length) {
      setTaskDraft({ ...taskDraft, estimateMinutes: target });
      setToast(`Estimate updated to ${formatMinutes(target)} from your actual work history.`);
      return;
    }

    const completedMinutes = taskDraft.parts.reduce((sum, part) => part.status === "completed" ? sum + (part.actualMinutes || part.estimateMinutes) : sum, 0);
    const unfinished = taskDraft.parts.map((part, index) => ({ part, index })).filter(({ part }) => part.status !== "completed");
    if (!unfinished.length) return;
    const currentUnfinishedMinutes = unfinished.reduce((sum, { part }) => sum + Math.max(1, part.estimateMinutes), 0);
    let remainingTarget = Math.max(unfinished.length * 5, target - completedMinutes);
    const allocations = new Map<number, number>();
    unfinished.forEach(({ part, index }, unfinishedIndex) => {
      const isLast = unfinishedIndex === unfinished.length - 1;
      const allocation = isLast
        ? remainingTarget
        : Math.max(5, Math.round((target - completedMinutes) * Math.max(1, part.estimateMinutes) / currentUnfinishedMinutes / 5) * 5);
      const safeAllocation = Math.max(1, Math.min(1440, allocation));
      allocations.set(index, safeAllocation);
      remainingTarget = Math.max(1, remainingTarget - safeAllocation);
    });
    setTaskDraft({
      ...taskDraft,
      estimateMinutes: target,
      parts: taskDraft.parts.map((part, index) => allocations.has(index) ? { ...part, estimateMinutes: allocations.get(index)! } : part),
    });
    setToast(`Recommended total distributed across the unfinished parts.`);
  }

  async function saveTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!taskDraft) return;
    const ok = await request({
      action: taskDraft.id ? "update_task" : "create_task",
      ...taskDraft,
      scheduledDate: taskDraft.scheduledDate || null,
      today,
      parts: taskDraft.parts.map((part) => ({ ...part, scheduledDate: part.scheduledDate || null })),
    }, taskDraft.id ? "Task updated." : taskDraft.recurrenceCadence !== "none" ? "Recurring task added to your calendar." : taskDraft.scheduledDate ? "Task added to your plan." : "Task captured in your brain dump.");
    if (ok) setTaskDraft(null);
  }

  async function stopRecurrence() {
    if (!taskDraft?.recurrenceId || !window.confirm("Stop this recurrence? Future unfinished occurrences will be removed, while completed history and today's task stay intact.")) return;
    const ok = await request({ action: "stop_recurrence", id: taskDraft.recurrenceId, date: today }, "Recurrence stopped. Completed history was preserved.");
    if (ok) setTaskDraft(null);
  }

  function openCompletion(item: WorkItem) {
    setCompleting(item);
    setCompletionActual(item.estimateMinutes);
    setCompletionReason("");
  }

  async function completeTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!completing) return;
    const ok = await request({
      action: completing.part ? "complete_part" : "complete_task",
      id: completing.part?.id || completing.task.id,
      actualMinutes: completionActual,
      discrepancyReason: completionReason,
    }, completing.part ? "Task part completed and counted as a successful submission." : "Task completed and logged.");
    if (ok) setCompleting(null);
  }

  async function generateLog(date = today) {
    const label = date === today ? "today" : formatDay(date);
    if (!window.confirm(`Generate the log for ${label}? Unfinished tasks will return to the brain dump.`)) return;
    const ok = await request({ action: "generate_log", date }, "Daily log created. Unfinished tasks are back in your brain dump.");
    if (ok) setView("logs");
  }

  async function deleteTask() {
    if (!taskDraft?.id || !window.confirm(taskDraft.recurrenceId ? "Delete this occurrence? The rest of the recurring schedule will stay in place." : "Delete this task permanently?")) return;
    const deletedId = taskDraft.id;
    setTaskDraft(null);
    setTasks((current) => current.filter((task) => task.id !== deletedId));
    const ok = await request({ action: "delete_task", id: deletedId }, "Task deleted.", false);
    if (!ok) await loadDashboard();
  }

  function toggleBacklogSelection(task: Task) {
    setSelectedBacklogIds((current) => current.includes(task.id) ? current.filter((id) => id !== task.id) : [...current, task.id]);
  }

  function stopBulkSelecting() {
    setBulkSelecting(false);
    setSelectedBacklogIds([]);
  }

  async function bulkScheduleTasks() {
    if (!selectedBacklogIds.length) {
      setToast("Select at least one task to schedule.");
      return;
    }
    const count = selectedBacklogIds.length;
    const ok = await request({ action: "bulk_assign_tasks", ids: selectedBacklogIds, scheduledDate: bulkDate }, `${count} ${count === 1 ? "task" : "tasks"} scheduled for ${formatDay(bulkDate)}.`);
    if (ok) stopBulkSelecting();
  }

  const taskCallbacks = {
    onComplete: openCompletion,
    onEdit: openEditTask,
    onReopen: (item: WorkItem) => { void request({ action: item.part ? "reopen_part" : "reopen_task", id: item.part?.id || item.task.id }, item.part ? "Task part reopened." : "Task reopened."); },
  };

  return (
    <main className="app-shell live-shell">
      <button className={`mobile-scrim ${mobileNav ? "show" : ""}`} aria-label="Close navigation" onClick={() => setMobileNav(false)} />
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand"><span className="brand-mark"><img src="/momentum-mark.png" alt="" /></span><span>Momentum</span><button className="nav-close" onClick={() => setMobileNav(false)} aria-label="Close navigation">×</button></div>
        <nav aria-label="Main navigation">
          {NAV.map((item) => <button key={item.id} className={`nav-item ${view === item.id ? "active" : ""}`} onClick={() => navigate(item.id)}><span>{item.icon}</span>{item.label}{item.id === "brain" && <b>{backlog.length}</b>}</button>)}
        </nav>
        <div className="team-card">
          <span className="eyebrow">DEPARTMENT</span>
          <strong>Marketing, Branding<br />&amp; Advertising</strong>
          <div className="profile"><span>DR</span><div><b>Dean Rekkas</b><small>Workspace owner</small></div></div>
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <button className="mobile-menu" aria-label="Open navigation" onClick={() => setMobileNav(true)}>☰</button>
          <div><p className="eyebrow">{formatDay(today).toUpperCase()}</p><h1>{greeting}, Dean.</h1></div>
          <div className="header-actions"><button type="button" className={`theme-toggle ${themeMode}`} aria-label={`Switch to ${themeMode === "dark" ? "light" : "dark"} mode`} title={`Preview ${themeMode === "dark" ? "light" : "dark"} mode. Automatic scheduling resumes at the next 6 AM or 7 PM change.`} aria-pressed={themeMode === "dark"} onClick={() => setThemeOverride(themeMode === "dark" ? "light" : "dark")}><span aria-hidden="true">☀</span><i aria-hidden="true"><b /></i><span aria-hidden="true">☾</span></button><button className="icon-button" aria-label="Open daily logs" onClick={() => navigate("logs")}>◷</button><button className="primary" onClick={() => openNewTask(view === "brain" ? null : view === "calendar" ? selectedDate : today)}>＋ <span>Add task</span></button></div>
        </header>

        {view === "today" && <div className="content-grid view-enter">
          <div className="main-column">
            <section className="kpi-section">
              <div className="section-heading"><div><span className="eyebrow">THIS WEEK</span><h2>Momentum at a glance</h2></div><button className="text-button" onClick={() => navigate("reports")}>View report →</button></div>
              <div className="kpi-grid">
                {KPI_DEFS.map((kpi) => {
                  const value = Number(weeklyTotals[kpi.code] || 0);
                  const progress = Math.min(100, Math.round(value / kpi.target * 100));
                  const targetHit = value >= kpi.target;
                  return <button type="button" className={`kpi-card ${targetHit ? "target-hit" : ""}`} key={kpi.code} onClick={() => setSelectedKpi(kpi)} aria-label={`${targetHit ? "Target achieved. " : ""}View this week's ${kpi.label} task breakdown`}><div className="kpi-top"><span className={`kpi-code ${kpi.tone}`}>{kpi.code}</span><small className={targetHit ? "kpi-success-label" : ""}>{targetHit ? "✓ Target hit" : `${progress}%`}</small></div><strong>{value}<small> / {kpi.target}</small></strong><p>{kpi.label}</p><div className="progress"><span className={targetHit ? "success" : kpi.tone} style={{ width: `${progress}%` }} /></div><span className="kpi-open-hint">View tasks →</span></button>;
                })}
              </div>
            </section>

            <section className="today-card">
              <div className="section-heading"><div><span className="eyebrow">TODAY'S PLAN</span><h2>{todayTasks.length} scheduled {todayTasks.length === 1 ? "item" : "items"} · {formatMinutes(plannedToday)} planned</h2></div><span className="completion-ring" style={{ background: `conic-gradient(#3fa670 ${todayTasks.length ? completedToday / todayTasks.length * 360 : 0}deg,#def0e4 0)` }}><i>{completedToday}/{todayTasks.length}</i></span></div>
              <div className="task-list">
                {loading && <><div className="task-skeleton" /><div className="task-skeleton" /><div className="task-skeleton" /></>}
                {!loading && !todayTasks.length && <div className="empty-state"><span>☀</span><strong>Your day is clear.</strong><p>Add a focused task or pull one in from the brain dump.</p></div>}
                {todayTasks.map((item) => <TaskRow key={item.key} item={item} {...taskCallbacks} />)}
              </div>
              <button className="add-row" onClick={() => openNewTask(today)}>＋ Add another task</button>
              {!!todayTasks.length && <div className="day-close"><div><strong>Ready to wrap up?</strong><small>Save today’s results and return unfinished work to your brain dump.</small></div><button onClick={() => void generateLog()}>Generate daily log</button></div>}
            </section>
          </div>

          <aside className="right-rail">
            <section className="focus-card"><span className="eyebrow">TODAY'S FOCUS</span><strong>{formatMinutes(remainingTodayMinutes)}</strong><p>{remainingTodayTasks.length ? `Estimated across ${remainingTodayTasks.length} unfinished ${remainingTodayTasks.length === 1 ? "work item" : "work items"}` : todayTasks.length ? "All planned work is complete" : "No work is scheduled yet"}</p><div className="focus-progress"><span>{completedToday}/{todayTasks.length} complete</span><b>{todayTasks.length ? Math.round(completedToday / todayTasks.length * 100) : 0}%</b></div><div className="focus-bars">{remainingTodayTasks.slice(0, 5).map((item) => <i key={item.key} style={{ height: `${Math.max(20, Math.min(100, item.estimateMinutes))}%` }} />)}{!remainingTodayTasks.length && <><i /><i /><i /><i /><i /></>}</div></section>
            <section className="channels-card"><div className="section-heading"><h3>Active channels</h3><b>{activeChannels.length}</b></div><p>{channels.length - activeChannels.length} channel{channels.length - activeChannels.length === 1 ? "" : "s"} available to activate</p><div className="channel-row">{activeChannels.map((channel) => <span title={channel.name} key={channel.id}>{channel.shortLabel}</span>)}</div><button className="manage-link" onClick={() => setChannelEditor(true)}>Manage channels →</button></section>
            <section className="dump-card"><span className="eyebrow">BRAIN DUMP</span><h3>Nothing gets lost.</h3><p>{backlog.length} unplanned {backlog.length === 1 ? "task is" : "tasks are"} ready when you are.</p><button onClick={() => navigate("brain")}>Open brain dump <span>→</span></button></section>
          </aside>
        </div>}

        {view === "calendar" && <section className="page-view view-enter">
          <div className="page-heading"><div><span className="eyebrow">PLAN AHEAD</span><h2>Calendar</h2><p>Build your daily schedule in advance, then refine it whenever you need.</p></div><button className="secondary-button" onClick={() => openNewTask(selectedDate)}>＋ Add to {formatDay(selectedDate)}</button></div>
          <div className="calendar-layout">
            <div className="calendar-card">
              <div className="calendar-toolbar"><button onClick={() => setCalendarCursor(new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() - 1, 1, 12))}>←</button><h3>{calendarCursor.toLocaleDateString("en-CA", { month: "long", year: "numeric" })}</h3><button onClick={() => setCalendarCursor(new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() + 1, 1, 12))}>→</button></div>
              <div className="weekday-row">{"SMTWTFS".split("").map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}</div>
              <div className="calendar-grid">{calendarDays.map((day) => {
                const key = toDateKey(day);
                const dayTasks = workItemsForDate(tasks, key);
                const done = dayTasks.filter((item) => item.status === "completed").length;
                return <button key={key} className={`${day.getMonth() !== calendarCursor.getMonth() ? "outside" : ""} ${key === today ? "today" : ""} ${key === selectedDate ? "selected" : ""}`} onClick={() => setSelectedDate(key)}><span>{day.getDate()}</span>{dayTasks.length > 0 && <small>{done}/{dayTasks.length}</small>}<i>{dayTasks.slice(0, 3).map((item) => <b className={item.status === "completed" ? "complete" : ""} key={item.key} />)}</i></button>;
              })}</div>
            </div>
            <aside className="day-plan-card"><div className="section-heading"><div><span className="eyebrow">SELECTED DAY</span><h2>{formatDay(selectedDate)}</h2></div><button className="round-add" onClick={() => openNewTask(selectedDate)}>＋</button></div><div className="day-plan-list">{!selectedTasks.length && <div className="small-empty"><strong>No tasks yet</strong><p>Plan this day now, or schedule something from your brain dump.</p></div>}{selectedTasks.map((item) => <TaskRow compact key={item.key} item={item} {...taskCallbacks} />)}</div>{selectedDate < today && selectedTasks.length > 0 && <button className="log-day-button" onClick={() => void generateLog(selectedDate)}>Generate this day’s log</button>}</aside>
          </div>
        </section>}

        {view === "brain" && <section className="page-view view-enter">
          <div className="page-heading brain-page-heading"><div><span className="eyebrow">ALWAYS AVAILABLE</span><h2>Brain dump</h2><p>Capture first. Decide when it belongs on your schedule later.</p></div><div className="brain-heading-actions">{backlog.length > 0 && <button type="button" className={`brain-select-button ${bulkSelecting ? "active" : ""}`} aria-pressed={bulkSelecting} onClick={() => bulkSelecting ? stopBulkSelecting() : setBulkSelecting(true)}>{bulkSelecting ? "Cancel selection" : "✓ Select tasks"}</button>}<button className="secondary-button" onClick={() => openNewTask(null)}>＋ Capture a task</button></div></div>
          <div className="brain-layout"><div className="brain-card"><div className="brain-summary"><div><strong>{backlog.length}</strong><span>Unscheduled tasks</span></div><p>{bulkSelecting ? "Tap each task you want to place on the same day." : "Choose “Schedule” on any item, or select several tasks to plan them together."}</p></div>{bulkSelecting && <div className="bulk-schedule-bar"><div className="bulk-selection-count"><strong>{selectedBacklogIds.length}</strong><span>{selectedBacklogIds.length === 1 ? "task selected" : "tasks selected"}</span><button type="button" onClick={() => setSelectedBacklogIds(selectedBacklogIds.length === backlog.length ? [] : backlog.map((task) => task.id))}>{selectedBacklogIds.length === backlog.length ? "Clear all" : "Select all"}</button></div><label>Schedule on<input type="date" required value={bulkDate} onChange={(event) => setBulkDate(event.target.value)} /></label><button type="button" className="bulk-schedule-button" disabled={saving || !selectedBacklogIds.length || !bulkDate} onClick={() => void bulkScheduleTasks()}>Schedule {selectedBacklogIds.length || "selected"}</button><small>For split tasks, every unfinished unscheduled part will be placed on this day.</small></div>}<div className="brain-list">{!backlog.length && <div className="empty-state"><span>✓</span><strong>Your mind is clear.</strong><p>Everything has a place—or it’s already done.</p></div>}{backlog.map((task) => <TaskRow key={task.id} item={taskWorkItem(task)} {...taskCallbacks} selectable={bulkSelecting} selected={selectedBacklogSet.has(task.id)} onSelect={toggleBacklogSelection} onMove={(item) => { if (item.parts.length) openEditTask(item); else { setAssigning(item); setAssignDate(today); } }} />)}</div></div><aside className="capture-note"><span>◇</span><h3>A softer place to start</h3><p>Not every idea needs a date right away. Capture it here, then pull it into a day when its priority becomes clear.</p><button onClick={() => openNewTask(null)}>Quick capture</button></aside></div>
        </section>}

        {view === "reports" && <section className="page-view view-enter">
          <div className="page-heading report-heading"><div><span className="eyebrow">PERFORMANCE</span><h2>Productivity reports</h2><p>See output, focus, and estimation quality across different time horizons.</p></div><div className="range-toggle">{(["7D", "4W", "12W"] as Range[]).map((range) => <button className={reportRange === range ? "active" : ""} key={range} onClick={() => setReportRange(range)}>{range}</button>)}</div></div>
          <div className="report-summary"><article><span>Successful submissions</span><strong>{rangeTasks.length}</strong><small>tasks and completed parts</small></article><article><span>Focused time</span><strong>{formatMinutes(rangeActual)}</strong><small>{formatMinutes(rangePlanned)} planned</small></article><article><span>Estimate accuracy</span><strong>{estimateAccuracy}%</strong><small>{rangeActual <= rangePlanned ? "At or under plan" : `${formatMinutes(rangeActual - rangePlanned)} over plan`}</small></article><article><span>Active channels</span><strong>{activeChannels.length}</strong><small>of {channels.length} available</small></article></div>
          <div className="report-grid"><section className="chart-card"><div className="section-heading"><div><span className="eyebrow">OUTPUT TREND</span><h2>Completed tasks</h2></div><span className="legend"><i /> Completions</span></div><div className="bar-chart">{chartBars.map((bar) => <div className="chart-column" key={bar.label}><span>{bar.value || ""}</span><div><i style={{ height: `${bar.value ? Math.max(12, bar.value / chartMax * 100) : 4}%` }} /></div><small>{bar.label}</small></div>)}</div></section><section className="accuracy-card"><span className="eyebrow">PLANNING SIGNAL</span><div className="accuracy-ring" style={{ background: `conic-gradient(#399d68 ${estimateAccuracy * 3.6}deg,#e6efe9 0)` }}><i><strong>{estimateAccuracy}%</strong><small>accurate</small></i></div><h3>Your estimates are learning.</h3><p>Use discrepancy notes to spot repeat blockers and make tomorrow’s plan more realistic.</p></section></div>
          <section className="kpi-breakdown"><div className="section-heading"><div><span className="eyebrow">KPI CONTRIBUTION</span><h2>Work tied to department outcomes</h2></div><small>{reportRange} view</small></div><div className="kpi-report-grid">{KPI_DEFS.map((kpi) => { const completedParents = tasks.filter((task) => task.status === "completed" && task.completedAt && new Date(task.completedAt) >= reportStart); const value = completedParents.reduce((sum, task) => sum + kpiUnitsFor(task, kpi.code), 0); const max = Math.max(1, ...KPI_DEFS.map((item) => completedParents.reduce((sum, task) => sum + kpiUnitsFor(task, item.code), 0))); return <article key={kpi.code}><div><span className={`kpi-code ${kpi.tone}`}>{kpi.code}</span><strong>{value}</strong></div><p>{kpi.label}</p><div className="report-progress"><i className={kpi.tone} style={{ width: `${value / max * 100}%` }} /></div></article>; })}</div></section>
        </section>}

        {view === "logs" && <section className="page-view view-enter">
          <div className="page-heading"><div><span className="eyebrow">YOUR RECORD</span><h2>Daily logs</h2><p>A durable timeline of what was assigned, finished, and learned.</p></div><button className="secondary-button" onClick={() => void generateLog()}>Generate today’s log</button></div>
          <div className="log-list">{!logs.length && <div className="log-empty"><span>≡</span><h3>No daily logs yet</h3><p>At the end of a workday, generate a log to tally the plan and carry unfinished work forward.</p><button onClick={() => void generateLog()}>Generate today’s log</button></div>}{logs.map((log) => { const percent = log.totalAssigned ? Math.round(log.completedCount / log.totalAssigned * 100) : 0; return <details className="log-card" key={log.id}><summary><div className="log-date"><span>{fromDateKey(log.logDate).toLocaleDateString("en-CA", { month: "short" }).toUpperCase()}</span><strong>{fromDateKey(log.logDate).getDate()}</strong></div><div className="log-title"><strong>{formatDay(log.logDate, true)}</strong><small>{log.completedCount} of {log.totalAssigned} tasks completed</small></div><div className="log-stat"><strong>{percent}%</strong><small>completion</small></div><div className="log-stat"><strong>{formatMinutes(log.actualMinutes)}</strong><small>focused time</small></div><span className="log-chevron">⌄</span></summary><div className="log-details">{log.snapshot.map((task) => <div key={task.id}><span className={`mini-check ${task.status === "completed" ? "done" : ""}`}>{task.status === "completed" ? "✓" : ""}</span><p><strong>{task.title}</strong><small>{formatMinutes(task.estimateMinutes)} planned · {task.status === "completed" ? `${formatMinutes(task.actualMinutes)} actual` : "Moved to brain dump"}</small>{task.discrepancyReason && <em>“{task.discrepancyReason}”</em>}</p><div className="task-labels"><span className={`priority-badge priority-${normalizedPriority(task.priority)}`}>{priorityShortLabel(task.priority)}</span>{normalizedKpis(task).map((link) => <span className="task-kpi" key={link.code}>{link.code}{link.units > 1 ? ` ×${link.units}` : ""}</span>)}</div></div>)}</div></details>; })}</div>
        </section>}
      </section>

      {taskDraft && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setTaskDraft(null); }}>
        <form className="modal task-editor-modal" onSubmit={saveTask}>
          <div className="modal-header"><div><span className="eyebrow">{taskDraft.id ? "EDIT TASK" : "NEW TASK"}</span><h2>{taskDraft.id ? "Refine the details" : "What needs doing?"}</h2></div><button type="button" onClick={() => setTaskDraft(null)} aria-label="Close">×</button></div>
          <label>Task name<input autoFocus required value={taskDraft.title} onChange={(event) => setTaskDraft({ ...taskDraft, title: event.target.value })} placeholder="e.g. Publish customer story carousel" /></label>
          <div className="rich-notes-field">
            <div className="rich-notes-label"><span>Notes</span><small>Formatting and checklist progress save with this task.</small></div>
            <RichNotesEditor value={taskDraft.notes} title={taskDraft.title} onChange={(notes) => setTaskDraft((current) => current ? { ...current, notes } : current)} />
          </div>
          <section className={`recurrence-panel ${taskDraft.recurrenceCadence !== "none" ? "is-active" : ""}`}>
            <div className="recurrence-heading"><span className="recurrence-icon">↻</span><div><strong>Repeat schedule</strong><small>Automatically place a fresh copy on the right days.</small></div></div>
            {taskDraft.recurrenceId ? <div className="recurrence-existing">
              <div><span>Current cadence</span><strong>{recurrenceLabel(taskDraft.recurrenceCadence, taskDraft.recurrenceDays, taskDraft.recurrenceActive ?? true)}</strong><small>Edits to this task affect this occurrence only.</small></div>
              {taskDraft.recurrenceActive !== false && <button type="button" disabled={saving} onClick={() => void stopRecurrence()}>Stop future repeats</button>}
            </div> : <>
              <label>Cadence<select value={taskDraft.recurrenceCadence} disabled={taskDraft.parts.length > 0} onChange={(event) => setRecurrenceCadence(event.target.value as RecurrenceCadence)}>{RECURRENCE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><small>{taskDraft.parts.length ? "Recurring tasks cannot be combined with a split work plan." : "Choose selected weekdays for a custom routine."}</small></label>
              {taskDraft.recurrenceCadence === "custom" && <div className="weekday-picker" aria-label="Days of the week">{WEEKDAY_DEFS.map((day) => <button type="button" key={day.value} className={taskDraft.recurrenceDays.includes(day.value) ? "active" : ""} aria-pressed={taskDraft.recurrenceDays.includes(day.value)} onClick={() => toggleRecurrenceDay(day.value)}>{day.label}</button>)}</div>}
              {taskDraft.recurrenceCadence !== "none" && <p className="recurrence-preview">{taskDraft.recurrenceCadence === "weekly" && taskDraft.scheduledDate ? `Repeats every ${fromDateKey(taskDraft.scheduledDate).toLocaleDateString("en-CA", { weekday: "long" })}.` : taskDraft.recurrenceCadence === "custom" ? taskDraft.recurrenceDays.length ? `Repeats on ${recurrenceLabel("custom", taskDraft.recurrenceDays)}.` : "Choose at least one weekday." : taskDraft.recurrenceCadence === "weekdays" ? "Repeats Monday through Friday." : "Repeats every day."}</p>}
            </>}
          </section>
          <label>Work plan<select value={taskDraft.parts.length} disabled={taskDraft.recurrenceCadence !== "none"} onChange={(event) => setPartCount(Number(event.target.value))}><option value={0}>Complete in one session</option><option value={2}>Split across 2 parts</option><option value={3}>Split across 3 parts</option></select><small>{taskDraft.recurrenceCadence !== "none" ? "Recurring tasks are created as independent single-session tasks." : "Each part can be scheduled and completed on a different day."}</small></label>
          {!taskDraft.parts.length && <div className="field-grid"><label>{taskDraft.recurrenceCadence !== "none" ? "First day" : "Scheduled day"}<input type="date" required={taskDraft.recurrenceCadence !== "none"} value={taskDraft.scheduledDate} onChange={(event) => setTaskDraft({ ...taskDraft, scheduledDate: event.target.value })} /><small>{taskDraft.recurrenceCadence !== "none" ? "The cadence begins on or after this date" : "Leave blank for brain dump"}</small></label><label>Estimated minutes<input type="number" min="1" max="1440" value={taskDraft.estimateMinutes} onChange={(event) => setTaskDraft({ ...taskDraft, estimateMinutes: Number(event.target.value) })} /></label></div>}
          {!!taskDraft.parts.length && <section className="split-planner">
            <div className="split-planner-heading"><div><span className="eyebrow">PART SCHEDULE</span><strong>{taskDraft.parts.filter((part) => part.status === "completed").length}/{taskDraft.parts.length} complete</strong></div><b>{formatMinutes(taskDraft.parts.reduce((sum, part) => sum + part.estimateMinutes, 0))} total</b></div>
            <div className="split-parts-list">{taskDraft.parts.map((part, index) => <article className={part.status === "completed" ? "part-editor is-complete" : "part-editor"} key={part.id || index}>
              <div className="part-number">{part.status === "completed" ? "✓" : index + 1}</div>
              <div className="part-fields">
                <label>Part {index + 1} name<input required value={part.title} onChange={(event) => updateDraftPart(index, { title: event.target.value })} placeholder={`Part ${index + 1}`} /></label>
                <div className="field-grid"><label>Execution day<input type="date" disabled={part.status === "completed"} value={part.scheduledDate} onChange={(event) => updateDraftPart(index, { scheduledDate: event.target.value })} /><small>{part.scheduledDate ? formatDay(part.scheduledDate) : "Unscheduled · stays in brain dump"}</small></label><label>Estimated minutes<input type="number" min="1" max="1440" disabled={part.status === "completed"} value={part.estimateMinutes} onChange={(event) => updateDraftPart(index, { estimateMinutes: Number(event.target.value) })} /></label></div>
                {part.status === "completed" && <p className="part-success">Successful submission · {formatMinutes(part.actualMinutes ?? null)} actual</p>}
              </div>
            </article>)}</div>
            <p className="split-kpi-note">Each finished part counts as a successful submission. KPI units are credited once, when the full task is complete.</p>
          </section>}
          <div className="field-grid"><label>Priority<select value={taskDraft.priority} onChange={(event) => setTaskDraft({ ...taskDraft, priority: event.target.value as Priority })}>{PRIORITY_DEFS.map((priority) => <option key={priority.value} value={priority.value}>{priority.label}</option>)}</select></label><div className="kpi-selection-summary"><span>KPI credit</span><strong>{taskDraft.kpis.length ? `${taskDraft.kpis.length} ${taskDraft.kpis.length === 1 ? "type" : "types"} selected` : "No KPI selected"}</strong><small>One completed task can advance every selected KPI.</small></div></div>
          <section className="kpi-selector" aria-labelledby="kpi-selector-title">
            <div className="kpi-selector-heading"><div><span className="eyebrow">KPI CONTRIBUTIONS</span><strong id="kpi-selector-title">Select every outcome this task supports</strong></div><small>{taskDraft.kpis.length}/10 selected</small></div>
            <div className="kpi-choice-grid">{KPI_DEFS.map((kpi) => { const selected = taskDraft.kpis.some((link) => link.code === kpi.code); return <button type="button" key={kpi.code} className={selected ? "is-selected" : ""} aria-pressed={selected} onClick={() => toggleDraftKpi(kpi.code)}><span className={`kpi-code ${kpi.tone}`}>{kpi.code}</span><span>{kpi.label}</span><i>{selected ? "✓" : "+"}</i></button>; })}</div>
            {!!taskDraft.kpis.length && <div className="kpi-units-list"><span className="kpi-units-heading">Units credited when complete</span>{taskDraft.kpis.map((link) => { const definition = KPI_DEFS.find((item) => item.code === link.code); return <label key={link.code}><span className={`kpi-code ${definition?.tone || "green"}`}>{link.code}</span><span>{definition?.label || link.code}</span><input type="number" min="1" max="100" aria-label={`${definition?.label || link.code} units`} value={link.units} onChange={(event) => updateDraftKpiUnits(link.code, Number(event.target.value))} /></label>; })}</div>}
          </section>
          <section className={`estimate-recommendation ${estimateRecommendation ? `confidence-${estimateRecommendation.confidence}` : ""}`} aria-live="polite">
            <div className="estimate-recommendation-heading"><span className="estimate-spark">✦</span><div><span className="eyebrow">ACTUAL-TIME RECOMMENDATION</span><strong>Plan from what the work really took</strong></div>{estimateRecommendation && <b>{estimateRecommendation.confidence} confidence</b>}</div>
            {recommendationLoading ? <div className="recommendation-loading"><i /><span>Comparing this task with your completed work…</span></div> : estimateRecommendation ? <>
              <div className="recommendation-value"><div><strong>{formatMinutes(estimateRecommendation.recommendedMinutes)}</strong><span>recommended total</span></div><p>Typical range <b>{formatMinutes(estimateRecommendation.lowMinutes)}–{formatMinutes(estimateRecommendation.highMinutes)}</b></p></div>
              <p className="recommendation-evidence">Based on the {estimateRecommendation.sampleSize} most relevant of {estimateRecommendation.historySize} completed work records, matched by {estimateRecommendation.basisLabel}.{estimateRecommendation.averageOverrunPercent > 4 ? ` Similar work ran ${estimateRecommendation.averageOverrunPercent}% over your original estimates on average.` : estimateRecommendation.averageOverrunPercent < -4 ? ` Similar work finished ${Math.abs(estimateRecommendation.averageOverrunPercent)}% under your original estimates on average.` : " Your estimates and actuals were close across these matches."}</p>
              <button type="button" onClick={useEstimateRecommendation}>Use {formatMinutes(estimateRecommendation.recommendedMinutes)}</button>
            </> : <p className="recommendation-empty">{estimateRecommendationMessage || (taskDraft.title.trim().length < 3 ? "Add a task name to compare it with your history." : "Select KPIs or add more detail for a stronger match.")}</p>}
          </section>
          <div className="modal-actions">{taskDraft.id && <button type="button" className="danger-link" disabled={saving} onClick={() => void deleteTask()}>Delete task</button>}<button type="button" className="ghost-button" onClick={() => setTaskDraft(null)}>Cancel</button><button className="primary" disabled={saving || (taskDraft.recurrenceCadence === "custom" && !taskDraft.recurrenceDays.length)}>{saving ? "Saving…" : "Save task"}</button></div>
        </form>
      </div>}

      {completing && <div className="modal-backdrop" role="presentation"><form className="modal completion-modal" onSubmit={completeTask}><div className="modal-header"><div><span className="eyebrow">{completing.part ? `COMPLETE PART ${completing.part.sortOrder + 1} OF ${completing.task.parts.length}` : "COMPLETE TASK"}</span><h2>{completing.task.title}</h2>{completing.part && <p>{completing.part.title} · This counts as a successful submission.</p>}</div><button type="button" onClick={() => setCompleting(null)} aria-label="Close">×</button></div><div className="estimate-callout"><span>Original estimate</span><strong>{formatMinutes(completing.estimateMinutes)}</strong></div><label>Actual minutes<input autoFocus required type="number" min="1" max="1440" value={completionActual} onChange={(event) => setCompletionActual(Number(event.target.value))} /></label><label>What explains the difference? <small>{completionActual === completing.estimateMinutes ? "Optional when the estimate was exact" : "Required"}</small><textarea required={completionActual !== completing.estimateMinutes} value={completionReason} onChange={(event) => setCompletionReason(event.target.value)} placeholder="What changed, blocked, or accelerated the work?" /></label><div className="modal-actions"><button type="button" className="ghost-button" onClick={() => setCompleting(null)}>Not yet</button><button className="primary" disabled={saving}>{saving ? "Logging…" : completing.part ? "Complete part" : "Finish & log"}</button></div></form></div>}

      {assigning && <div className="modal-backdrop" role="presentation"><form className="modal mini-modal" onSubmit={async (event) => { event.preventDefault(); const ok = await request({ action: "assign_task", id: assigning.id, scheduledDate: assignDate }, `Scheduled for ${formatDay(assignDate)}.`); if (ok) setAssigning(null); }}><div className="modal-header"><div><span className="eyebrow">SCHEDULE TASK</span><h2>{assigning.title}</h2></div><button type="button" onClick={() => setAssigning(null)} aria-label="Close">×</button></div><label>Choose a day<input type="date" required value={assignDate} onChange={(event) => setAssignDate(event.target.value)} /></label><div className="modal-actions"><button type="button" className="ghost-button" onClick={() => setAssigning(null)}>Cancel</button><button className="primary" disabled={saving}>Add to day</button></div></form></div>}

      {channelEditor && <div className="modal-backdrop" role="presentation"><section className="modal channel-modal"><div className="modal-header"><div><span className="eyebrow">CHANNEL STATUS</span><h2>Active platforms</h2><p>Track the channel footprint your department is building toward.</p></div><button type="button" onClick={() => setChannelEditor(false)} aria-label="Close">×</button></div><div className="channel-options">{channels.map((channel) => <button key={channel.id} className={channel.active ? "active" : ""} onClick={() => void request({ action: "toggle_channel", id: channel.id, active: !channel.active }, `${channel.name} ${channel.active ? "deactivated" : "activated"}.`)}><span>{channel.shortLabel}</span><div><strong>{channel.name}</strong><small>{channel.active ? "Active" : "Inactive"}</small></div><i>{channel.active ? "✓" : "+"}</i></button>)}</div></section></div>}

      {selectedKpi && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedKpi(null); }}><section className="modal kpi-detail-modal"><div className="modal-header"><div><span className="eyebrow">THIS WEEK · {selectedKpi.code}</span><h2>{selectedKpi.label}</h2><p>Every completed task that contributed to this KPI since {weekStart.toLocaleDateString("en-CA", { month: "short", day: "numeric" })}.</p></div><button type="button" onClick={() => setSelectedKpi(null)} aria-label="Close">×</button></div><div className="kpi-detail-total"><span className={`kpi-code ${selectedKpi.tone}`}>{selectedKpi.code}</span><div><strong>{Number(weeklyTotals[selectedKpi.code] || 0)}</strong><small>Total KPI units from {selectedKpiTasks.length} {selectedKpiTasks.length === 1 ? "task" : "tasks"}</small></div></div><div className="kpi-task-breakdown">{!selectedKpiTasks.length && <div className="kpi-detail-empty"><strong>No contributions yet this week.</strong><p>Complete a task tagged {selectedKpi.code} and it will appear here automatically.</p></div>}{selectedKpiTasks.map((task) => { const units = kpiUnitsFor(task, selectedKpi.code); return <article key={task.id}><span className={`task-kpi ${selectedKpi.tone}`}>{selectedKpi.code}{units > 1 ? ` ×${units}` : ""}</span><div><strong>{task.title}</strong><small>{task.completedAt ? new Date(task.completedAt).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" }) : "Completed this week"} · {formatMinutes(task.actualMinutes)} actual</small></div><b>+{units}</b></article>; })}</div><button className="kpi-detail-close" type="button" onClick={() => setSelectedKpi(null)}>Done</button></section></div>}

      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}
