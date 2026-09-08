"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type View = "today" | "calendar" | "brain" | "reports" | "logs";
type Range = "7D" | "4W" | "12W";
type ThemeMode = "light" | "dark";
type Priority = "urgent" | "high" | "medium" | "low";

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
  priority: Priority;
  sortOrder: number;
  completedAt: string | null;
  createdAt: string;
};

type DayLog = {
  id: string;
  logDate: string;
  totalAssigned: number;
  completedCount: number;
  plannedMinutes: number;
  actualMinutes: number;
  snapshot: Array<Pick<Task, "id" | "title" | "status" | "estimateMinutes" | "actualMinutes" | "discrepancyReason" | "kpiCode" | "kpiUnits"> & { priority?: Priority }>;
  createdAt: string;
};

type Channel = { id: string; name: string; shortLabel: string; active: boolean; sortOrder: number };

type TaskDraft = {
  id?: string;
  title: string;
  notes: string;
  scheduledDate: string;
  estimateMinutes: number;
  kpiCode: string;
  kpiUnits: number;
  priority: Priority;
};

const KPI_DEFS = [
  { code: "CP", label: "Content produced", short: "Produced", target: 8, tone: "coral" },
  { code: "PO", label: "Content posted", short: "Posted", target: 6, tone: "violet" },
  { code: "DA", label: "Designs / assets developed", short: "Assets", target: 5, tone: "blue" },
  { code: "LA", label: "Campaigns + ad sets launched", short: "Launched", target: 3, tone: "amber" },
  { code: "OP", label: "Campaigns improved", short: "Improved", target: 5, tone: "green" },
] as const;

const PRIORITY_DEFS: ReadonlyArray<{ value: Priority; label: string; short: string }> = [
  { value: "urgent", label: "Urgent", short: "Urgent" },
  { value: "high", label: "High-Priority", short: "High-Priority" },
  { value: "medium", label: "Medium Priority", short: "Medium Priority" },
  { value: "low", label: "Low Priority", short: "Low Priority" },
];

const PRIORITY_ORDER: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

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
  kpiCode: "",
  kpiUnits: 1,
  priority: "medium",
};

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

function TaskRow({ task, onComplete, onEdit, onReopen, onMove, compact = false }: {
  task: Task;
  onComplete: (task: Task) => void;
  onEdit: (task: Task) => void;
  onReopen: (task: Task) => void;
  onMove?: (task: Task) => void;
  compact?: boolean;
}) {
  return (
    <div className={`live-task-pill ${task.status === "completed" ? "is-done" : ""} ${compact ? "compact" : ""}`}>
      <button
        className="task-check"
        aria-label={task.status === "completed" ? `Reopen ${task.title}` : `Complete ${task.title}`}
        onClick={() => task.status === "completed" ? onReopen(task) : onComplete(task)}
      >{task.status === "completed" ? "✓" : ""}</button>
      <button className="task-main" onClick={() => onEdit(task)}>
        <strong>{task.title}</strong>
        <small>
          {task.status === "completed" ? `${formatMinutes(task.actualMinutes)} actual` : `${formatMinutes(task.estimateMinutes)} estimated`}
          {task.notes ? ` · ${task.notes}` : ""}
        </small>
      </button>
      <div className="task-labels">
        <span className={`priority-badge priority-${normalizedPriority(task.priority)}`} title={`${PRIORITY_DEFS.find((item) => item.value === normalizedPriority(task.priority))?.label || "Medium Priority"} task`}>{priorityShortLabel(task.priority)}</span>
        {task.kpiCode && <span className={`task-kpi ${KPI_DEFS.find((item) => item.code === task.kpiCode)?.tone || "green"}`}>{task.kpiCode}{task.kpiUnits > 1 ? ` ×${task.kpiUnits}` : ""}</span>}
      </div>
      {onMove && task.status !== "completed" && <button className="pill-action" onClick={() => onMove(task)}>Schedule</button>}
      <button className="edit-dot" onClick={() => onEdit(task)} aria-label={`Edit ${task.title}`}>•••</button>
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
  const [completing, setCompleting] = useState<Task | null>(null);
  const [completionActual, setCompletionActual] = useState(30);
  const [completionReason, setCompletionReason] = useState("");
  const [assigning, setAssigning] = useState<Task | null>(null);
  const [assignDate, setAssignDate] = useState(today);
  const [calendarCursor, setCalendarCursor] = useState(() => fromDateKey(today));
  const [selectedDate, setSelectedDate] = useState(today);
  const [reportRange, setReportRange] = useState<Range>("7D");
  const [channelEditor, setChannelEditor] = useState(false);
  const [selectedKpi, setSelectedKpi] = useState<(typeof KPI_DEFS)[number] | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>("light");
  const [themeOverride, setThemeOverride] = useState<ThemeMode | null>(null);
  const [greeting, setGreeting] = useState("Welcome back");

  const loadDashboard = useCallback(async () => {
    try {
      const response = await fetch(`/api/dashboard?fresh=${Date.now()}`, { cache: "no-store" });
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
  }, []);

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

  const todayTasks = useMemo(() => tasks.filter((task) => task.scheduledDate === today).sort(sortTasksByPriority), [tasks, today]);
  const backlog = useMemo(() => tasks.filter((task) => task.status === "backlog").sort(sortTasksByPriority), [tasks]);
  const completedToday = todayTasks.filter((task) => task.status === "completed").length;
  const plannedToday = todayTasks.reduce((sum, task) => sum + task.estimateMinutes, 0);
  const remainingTodayTasks = useMemo(() => todayTasks.filter((task) => task.status !== "completed"), [todayTasks]);
  const remainingTodayMinutes = remainingTodayTasks.reduce((sum, task) => sum + task.estimateMinutes, 0);
  const weekStart = useMemo(() => startOfWeek(fromDateKey(today)), [today]);
  const weeklyCompleted = useMemo(() => tasks.filter((task) => task.status === "completed" && task.completedAt && new Date(task.completedAt) >= weekStart), [tasks, weekStart]);
  const weeklyTotals = useMemo(() => Object.fromEntries(KPI_DEFS.map((kpi) => [kpi.code, weeklyCompleted.filter((task) => task.kpiCode === kpi.code).reduce((sum, task) => sum + task.kpiUnits, 0)])), [weeklyCompleted]);
  const selectedKpiTasks = selectedKpi ? weeklyCompleted.filter((task) => task.kpiCode === selectedKpi.code) : [];
  const activeChannels = channels.filter((channel) => channel.active);

  const calendarDays = useMemo(() => {
    const first = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth(), 1, 12);
    const gridStart = addDays(first, -first.getDay());
    return Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
  }, [calendarCursor]);
  const selectedTasks = tasks.filter((task) => task.scheduledDate === selectedDate).sort(sortTasksByPriority);

  const reportConfig = reportRange === "7D" ? { days: 7, bucket: 1 } : reportRange === "4W" ? { days: 28, bucket: 7 } : { days: 84, bucket: 7 };
  const reportStart = useMemo(() => addDays(fromDateKey(today), -(reportConfig.days - 1)), [today, reportConfig.days]);
  const rangeTasks = tasks.filter((task) => task.status === "completed" && task.completedAt && new Date(task.completedAt) >= reportStart);
  const chartBars = useMemo(() => {
    const bars = [];
    for (let offset = 0; offset < reportConfig.days; offset += reportConfig.bucket) {
      const start = addDays(reportStart, offset);
      const end = addDays(start, reportConfig.bucket);
      const value = tasks.filter((task) => task.status === "completed" && task.completedAt && new Date(task.completedAt) >= start && new Date(task.completedAt) < end).length;
      bars.push({ label: reportConfig.bucket === 1 ? start.toLocaleDateString("en-CA", { weekday: "short" }).slice(0, 2) : start.toLocaleDateString("en-CA", { month: "short", day: "numeric" }), value });
    }
    return bars;
  }, [reportConfig.bucket, reportConfig.days, reportStart, tasks]);
  const chartMax = Math.max(1, ...chartBars.map((bar) => bar.value));
  const rangePlanned = rangeTasks.reduce((sum, task) => sum + task.estimateMinutes, 0);
  const rangeActual = rangeTasks.reduce((sum, task) => sum + (task.actualMinutes || 0), 0);
  const estimateAccuracy = rangeTasks.length ? Math.max(0, Math.round(rangeTasks.reduce((sum, task) => {
    const actual = task.actualMinutes || task.estimateMinutes;
    return sum + Math.max(0, 1 - Math.abs(actual - task.estimateMinutes) / task.estimateMinutes);
  }, 0) / rangeTasks.length * 100)) : 0;

  function navigate(next: View) {
    setView(next);
    setMobileNav(false);
  }

  function openNewTask(date: string | null = today) {
    setTaskDraft({ ...emptyDraft, scheduledDate: date || "" });
  }

  function openEditTask(task: Task) {
    setTaskDraft({
      id: task.id,
      title: task.title,
      notes: task.notes,
      scheduledDate: task.scheduledDate || "",
      estimateMinutes: task.estimateMinutes,
      kpiCode: task.kpiCode || "",
      kpiUnits: task.kpiUnits,
      priority: normalizedPriority(task.priority),
    });
  }

  async function saveTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!taskDraft) return;
    const ok = await request({
      action: taskDraft.id ? "update_task" : "create_task",
      ...taskDraft,
      scheduledDate: taskDraft.scheduledDate || null,
      kpiCode: taskDraft.kpiCode || null,
    }, taskDraft.id ? "Task updated." : taskDraft.scheduledDate ? "Task added to your plan." : "Task captured in your brain dump.");
    if (ok) setTaskDraft(null);
  }

  function openCompletion(task: Task) {
    setCompleting(task);
    setCompletionActual(task.estimateMinutes);
    setCompletionReason("");
  }

  async function completeTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!completing) return;
    const ok = await request({ action: "complete_task", id: completing.id, actualMinutes: completionActual, discrepancyReason: completionReason }, "Task completed and logged.");
    if (ok) setCompleting(null);
  }

  async function generateLog(date = today) {
    const label = date === today ? "today" : formatDay(date);
    if (!window.confirm(`Generate the log for ${label}? Unfinished tasks will return to the brain dump.`)) return;
    const ok = await request({ action: "generate_log", date }, "Daily log created. Unfinished tasks are back in your brain dump.");
    if (ok) setView("logs");
  }

  async function deleteTask() {
    if (!taskDraft?.id || !window.confirm("Delete this task permanently?")) return;
    const deletedId = taskDraft.id;
    setTaskDraft(null);
    setTasks((current) => current.filter((task) => task.id !== deletedId));
    const ok = await request({ action: "delete_task", id: deletedId }, "Task deleted.", false);
    if (!ok) await loadDashboard();
  }

  const taskCallbacks = {
    onComplete: openCompletion,
    onEdit: openEditTask,
    onReopen: (task: Task) => { void request({ action: "reopen_task", id: task.id }, "Task reopened."); },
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
                  return <button type="button" className="kpi-card" key={kpi.code} onClick={() => setSelectedKpi(kpi)} aria-label={`View this week's ${kpi.label} task breakdown`}><div className="kpi-top"><span className={`kpi-code ${kpi.tone}`}>{kpi.code}</span><small>{progress}%</small></div><strong>{value}<small> / {kpi.target}</small></strong><p>{kpi.label}</p><div className="progress"><span className={kpi.tone} style={{ width: `${progress}%` }} /></div><span className="kpi-open-hint">View tasks →</span></button>;
                })}
              </div>
            </section>

            <section className="today-card">
              <div className="section-heading"><div><span className="eyebrow">TODAY'S PLAN</span><h2>{todayTasks.length} {todayTasks.length === 1 ? "task" : "tasks"} · {formatMinutes(plannedToday)} planned</h2></div><span className="completion-ring" style={{ background: `conic-gradient(#3fa670 ${todayTasks.length ? completedToday / todayTasks.length * 360 : 0}deg,#def0e4 0)` }}><i>{completedToday}/{todayTasks.length}</i></span></div>
              <div className="task-list">
                {loading && <><div className="task-skeleton" /><div className="task-skeleton" /><div className="task-skeleton" /></>}
                {!loading && !todayTasks.length && <div className="empty-state"><span>☀</span><strong>Your day is clear.</strong><p>Add a focused task or pull one in from the brain dump.</p></div>}
                {todayTasks.map((task) => <TaskRow key={task.id} task={task} {...taskCallbacks} />)}
              </div>
              <button className="add-row" onClick={() => openNewTask(today)}>＋ Add another task</button>
              {!!todayTasks.length && <div className="day-close"><div><strong>Ready to wrap up?</strong><small>Save today’s results and return unfinished work to your brain dump.</small></div><button onClick={() => void generateLog()}>Generate daily log</button></div>}
            </section>
          </div>

          <aside className="right-rail">
            <section className="focus-card"><span className="eyebrow">TODAY'S FOCUS</span><strong>{formatMinutes(remainingTodayMinutes)}</strong><p>{remainingTodayTasks.length ? `Estimated across ${remainingTodayTasks.length} unfinished ${remainingTodayTasks.length === 1 ? "task" : "tasks"}` : todayTasks.length ? "All planned work is complete" : "No work is scheduled yet"}</p><div className="focus-progress"><span>{completedToday}/{todayTasks.length} complete</span><b>{todayTasks.length ? Math.round(completedToday / todayTasks.length * 100) : 0}%</b></div><div className="focus-bars">{remainingTodayTasks.slice(0, 5).map((task) => <i key={task.id} style={{ height: `${Math.max(20, Math.min(100, task.estimateMinutes))}%` }} />)}{!remainingTodayTasks.length && <><i /><i /><i /><i /><i /></>}</div></section>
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
                const dayTasks = tasks.filter((task) => task.scheduledDate === key);
                const done = dayTasks.filter((task) => task.status === "completed").length;
                return <button key={key} className={`${day.getMonth() !== calendarCursor.getMonth() ? "outside" : ""} ${key === today ? "today" : ""} ${key === selectedDate ? "selected" : ""}`} onClick={() => setSelectedDate(key)}><span>{day.getDate()}</span>{dayTasks.length > 0 && <small>{done}/{dayTasks.length}</small>}<i>{dayTasks.slice(0, 3).map((task) => <b className={task.status === "completed" ? "complete" : ""} key={task.id} />)}</i></button>;
              })}</div>
            </div>
            <aside className="day-plan-card"><div className="section-heading"><div><span className="eyebrow">SELECTED DAY</span><h2>{formatDay(selectedDate)}</h2></div><button className="round-add" onClick={() => openNewTask(selectedDate)}>＋</button></div><div className="day-plan-list">{!selectedTasks.length && <div className="small-empty"><strong>No tasks yet</strong><p>Plan this day now, or schedule something from your brain dump.</p></div>}{selectedTasks.map((task) => <TaskRow compact key={task.id} task={task} {...taskCallbacks} />)}</div>{selectedDate < today && selectedTasks.length > 0 && <button className="log-day-button" onClick={() => void generateLog(selectedDate)}>Generate this day’s log</button>}</aside>
          </div>
        </section>}

        {view === "brain" && <section className="page-view view-enter">
          <div className="page-heading"><div><span className="eyebrow">ALWAYS AVAILABLE</span><h2>Brain dump</h2><p>Capture first. Decide when it belongs on your schedule later.</p></div><button className="secondary-button" onClick={() => openNewTask(null)}>＋ Capture a task</button></div>
          <div className="brain-layout"><div className="brain-card"><div className="brain-summary"><div><strong>{backlog.length}</strong><span>Unscheduled tasks</span></div><p>Choose “Schedule” on any item to give it a home on your calendar.</p></div><div className="brain-list">{!backlog.length && <div className="empty-state"><span>✓</span><strong>Your mind is clear.</strong><p>Everything has a place—or it’s already done.</p></div>}{backlog.map((task) => <TaskRow key={task.id} task={task} {...taskCallbacks} onMove={(item) => { setAssigning(item); setAssignDate(today); }} />)}</div></div><aside className="capture-note"><span>◇</span><h3>A softer place to start</h3><p>Not every idea needs a date right away. Capture it here, then pull it into a day when its priority becomes clear.</p><button onClick={() => openNewTask(null)}>Quick capture</button></aside></div>
        </section>}

        {view === "reports" && <section className="page-view view-enter">
          <div className="page-heading report-heading"><div><span className="eyebrow">PERFORMANCE</span><h2>Productivity reports</h2><p>See output, focus, and estimation quality across different time horizons.</p></div><div className="range-toggle">{(["7D", "4W", "12W"] as Range[]).map((range) => <button className={reportRange === range ? "active" : ""} key={range} onClick={() => setReportRange(range)}>{range}</button>)}</div></div>
          <div className="report-summary"><article><span>Tasks completed</span><strong>{rangeTasks.length}</strong><small>in this period</small></article><article><span>Focused time</span><strong>{formatMinutes(rangeActual)}</strong><small>{formatMinutes(rangePlanned)} planned</small></article><article><span>Estimate accuracy</span><strong>{estimateAccuracy}%</strong><small>{rangeActual <= rangePlanned ? "At or under plan" : `${formatMinutes(rangeActual - rangePlanned)} over plan`}</small></article><article><span>Active channels</span><strong>{activeChannels.length}</strong><small>of {channels.length} available</small></article></div>
          <div className="report-grid"><section className="chart-card"><div className="section-heading"><div><span className="eyebrow">OUTPUT TREND</span><h2>Completed tasks</h2></div><span className="legend"><i /> Completions</span></div><div className="bar-chart">{chartBars.map((bar) => <div className="chart-column" key={bar.label}><span>{bar.value || ""}</span><div><i style={{ height: `${bar.value ? Math.max(12, bar.value / chartMax * 100) : 4}%` }} /></div><small>{bar.label}</small></div>)}</div></section><section className="accuracy-card"><span className="eyebrow">PLANNING SIGNAL</span><div className="accuracy-ring" style={{ background: `conic-gradient(#399d68 ${estimateAccuracy * 3.6}deg,#e6efe9 0)` }}><i><strong>{estimateAccuracy}%</strong><small>accurate</small></i></div><h3>Your estimates are learning.</h3><p>Use discrepancy notes to spot repeat blockers and make tomorrow’s plan more realistic.</p></section></div>
          <section className="kpi-breakdown"><div className="section-heading"><div><span className="eyebrow">KPI CONTRIBUTION</span><h2>Work tied to department outcomes</h2></div><small>{reportRange} view</small></div><div className="kpi-report-grid">{KPI_DEFS.map((kpi) => { const value = rangeTasks.filter((task) => task.kpiCode === kpi.code).reduce((sum, task) => sum + task.kpiUnits, 0); const max = Math.max(1, ...KPI_DEFS.map((item) => rangeTasks.filter((task) => task.kpiCode === item.code).reduce((sum, task) => sum + task.kpiUnits, 0))); return <article key={kpi.code}><div><span className={`kpi-code ${kpi.tone}`}>{kpi.code}</span><strong>{value}</strong></div><p>{kpi.label}</p><div className="report-progress"><i className={kpi.tone} style={{ width: `${value / max * 100}%` }} /></div></article>; })}</div></section>
        </section>}

        {view === "logs" && <section className="page-view view-enter">
          <div className="page-heading"><div><span className="eyebrow">YOUR RECORD</span><h2>Daily logs</h2><p>A durable timeline of what was assigned, finished, and learned.</p></div><button className="secondary-button" onClick={() => void generateLog()}>Generate today’s log</button></div>
          <div className="log-list">{!logs.length && <div className="log-empty"><span>≡</span><h3>No daily logs yet</h3><p>At the end of a workday, generate a log to tally the plan and carry unfinished work forward.</p><button onClick={() => void generateLog()}>Generate today’s log</button></div>}{logs.map((log) => { const percent = log.totalAssigned ? Math.round(log.completedCount / log.totalAssigned * 100) : 0; return <details className="log-card" key={log.id}><summary><div className="log-date"><span>{fromDateKey(log.logDate).toLocaleDateString("en-CA", { month: "short" }).toUpperCase()}</span><strong>{fromDateKey(log.logDate).getDate()}</strong></div><div className="log-title"><strong>{formatDay(log.logDate, true)}</strong><small>{log.completedCount} of {log.totalAssigned} tasks completed</small></div><div className="log-stat"><strong>{percent}%</strong><small>completion</small></div><div className="log-stat"><strong>{formatMinutes(log.actualMinutes)}</strong><small>focused time</small></div><span className="log-chevron">⌄</span></summary><div className="log-details">{log.snapshot.map((task) => <div key={task.id}><span className={`mini-check ${task.status === "completed" ? "done" : ""}`}>{task.status === "completed" ? "✓" : ""}</span><p><strong>{task.title}</strong><small>{formatMinutes(task.estimateMinutes)} planned · {task.status === "completed" ? `${formatMinutes(task.actualMinutes)} actual` : "Moved to brain dump"}</small>{task.discrepancyReason && <em>“{task.discrepancyReason}”</em>}</p><div className="task-labels"><span className={`priority-badge priority-${normalizedPriority(task.priority)}`}>{priorityShortLabel(task.priority)}</span>{task.kpiCode && <span className="task-kpi">{task.kpiCode}</span>}</div></div>)}</div></details>; })}</div>
        </section>}
      </section>

      {taskDraft && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setTaskDraft(null); }}><form className="modal" onSubmit={saveTask}><div className="modal-header"><div><span className="eyebrow">{taskDraft.id ? "EDIT TASK" : "NEW TASK"}</span><h2>{taskDraft.id ? "Refine the details" : "What needs doing?"}</h2></div><button type="button" onClick={() => setTaskDraft(null)} aria-label="Close">×</button></div><label>Task name<input autoFocus required value={taskDraft.title} onChange={(event) => setTaskDraft({ ...taskDraft, title: event.target.value })} placeholder="e.g. Publish customer story carousel" /></label><label>Notes<textarea value={taskDraft.notes} onChange={(event) => setTaskDraft({ ...taskDraft, notes: event.target.value })} placeholder="Context, links, or a clear definition of done" /></label><div className="field-grid"><label>Scheduled day<input type="date" value={taskDraft.scheduledDate} onChange={(event) => setTaskDraft({ ...taskDraft, scheduledDate: event.target.value })} /><small>Leave blank for brain dump</small></label><label>Estimated minutes<input type="number" min="1" max="1440" value={taskDraft.estimateMinutes} onChange={(event) => setTaskDraft({ ...taskDraft, estimateMinutes: Number(event.target.value) })} /></label></div><div className="field-grid field-grid-three"><label>Priority<select value={taskDraft.priority} onChange={(event) => setTaskDraft({ ...taskDraft, priority: event.target.value as Priority })}>{PRIORITY_DEFS.map((priority) => <option key={priority.value} value={priority.value}>{priority.label}</option>)}</select></label><label>KPI link<select value={taskDraft.kpiCode} onChange={(event) => setTaskDraft({ ...taskDraft, kpiCode: event.target.value })}><option value="">No KPI</option>{KPI_DEFS.map((kpi) => <option key={kpi.code} value={kpi.code}>{kpi.code} · {kpi.label}</option>)}</select></label><label>KPI units<input type="number" min="1" max="100" disabled={!taskDraft.kpiCode} value={taskDraft.kpiUnits} onChange={(event) => setTaskDraft({ ...taskDraft, kpiUnits: Number(event.target.value) })} /></label></div><div className="modal-actions">{taskDraft.id && <button type="button" className="danger-link" disabled={saving} onClick={() => void deleteTask()}>Delete task</button>}<button type="button" className="ghost-button" onClick={() => setTaskDraft(null)}>Cancel</button><button className="primary" disabled={saving}>{saving ? "Saving…" : "Save task"}</button></div></form></div>}

      {completing && <div className="modal-backdrop" role="presentation"><form className="modal completion-modal" onSubmit={completeTask}><div className="modal-header"><div><span className="eyebrow">COMPLETE TASK</span><h2>{completing.title}</h2></div><button type="button" onClick={() => setCompleting(null)} aria-label="Close">×</button></div><div className="estimate-callout"><span>Original estimate</span><strong>{formatMinutes(completing.estimateMinutes)}</strong></div><label>Actual minutes<input autoFocus required type="number" min="1" max="1440" value={completionActual} onChange={(event) => setCompletionActual(Number(event.target.value))} /></label><label>What explains the difference? <small>{completionActual === completing.estimateMinutes ? "Optional when the estimate was exact" : "Required"}</small><textarea required={completionActual !== completing.estimateMinutes} value={completionReason} onChange={(event) => setCompletionReason(event.target.value)} placeholder="What changed, blocked, or accelerated the work?" /></label><div className="modal-actions"><button type="button" className="ghost-button" onClick={() => setCompleting(null)}>Not yet</button><button className="primary" disabled={saving}>{saving ? "Logging…" : "Finish & log"}</button></div></form></div>}

      {assigning && <div className="modal-backdrop" role="presentation"><form className="modal mini-modal" onSubmit={async (event) => { event.preventDefault(); const ok = await request({ action: "assign_task", id: assigning.id, scheduledDate: assignDate }, `Scheduled for ${formatDay(assignDate)}.`); if (ok) setAssigning(null); }}><div className="modal-header"><div><span className="eyebrow">SCHEDULE TASK</span><h2>{assigning.title}</h2></div><button type="button" onClick={() => setAssigning(null)} aria-label="Close">×</button></div><label>Choose a day<input type="date" required value={assignDate} onChange={(event) => setAssignDate(event.target.value)} /></label><div className="modal-actions"><button type="button" className="ghost-button" onClick={() => setAssigning(null)}>Cancel</button><button className="primary" disabled={saving}>Add to day</button></div></form></div>}

      {channelEditor && <div className="modal-backdrop" role="presentation"><section className="modal channel-modal"><div className="modal-header"><div><span className="eyebrow">CHANNEL STATUS</span><h2>Active platforms</h2><p>Track the channel footprint your department is building toward.</p></div><button type="button" onClick={() => setChannelEditor(false)} aria-label="Close">×</button></div><div className="channel-options">{channels.map((channel) => <button key={channel.id} className={channel.active ? "active" : ""} onClick={() => void request({ action: "toggle_channel", id: channel.id, active: !channel.active }, `${channel.name} ${channel.active ? "deactivated" : "activated"}.`)}><span>{channel.shortLabel}</span><div><strong>{channel.name}</strong><small>{channel.active ? "Active" : "Inactive"}</small></div><i>{channel.active ? "✓" : "+"}</i></button>)}</div></section></div>}

      {selectedKpi && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedKpi(null); }}><section className="modal kpi-detail-modal"><div className="modal-header"><div><span className="eyebrow">THIS WEEK · {selectedKpi.code}</span><h2>{selectedKpi.label}</h2><p>Every completed task that contributed to this KPI since {weekStart.toLocaleDateString("en-CA", { month: "short", day: "numeric" })}.</p></div><button type="button" onClick={() => setSelectedKpi(null)} aria-label="Close">×</button></div><div className="kpi-detail-total"><span className={`kpi-code ${selectedKpi.tone}`}>{selectedKpi.code}</span><div><strong>{Number(weeklyTotals[selectedKpi.code] || 0)}</strong><small>Total KPI units from {selectedKpiTasks.length} {selectedKpiTasks.length === 1 ? "task" : "tasks"}</small></div></div><div className="kpi-task-breakdown">{!selectedKpiTasks.length && <div className="kpi-detail-empty"><strong>No contributions yet this week.</strong><p>Complete a task tagged {selectedKpi.code} and it will appear here automatically.</p></div>}{selectedKpiTasks.map((task) => <article key={task.id}><span className={`task-kpi ${selectedKpi.tone}`}>{selectedKpi.code}{task.kpiUnits > 1 ? ` ×${task.kpiUnits}` : ""}</span><div><strong>{task.title}</strong><small>{task.completedAt ? new Date(task.completedAt).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" }) : "Completed this week"} · {formatMinutes(task.actualMinutes)} actual</small></div><b>+{task.kpiUnits}</b></article>)}</div><button className="kpi-detail-close" type="button" onClick={() => setSelectedKpi(null)}>Done</button></section></div>}

      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}
