"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import DesktopPinButton from "@/components/DesktopPinButton";
import RoutineCheckIn from "@/components/RoutineCheckIn";
import { useI18n } from "@/components/I18nProvider";
import { publishDesktopChange } from "@/lib/desktop-sync";
import { finishFocus } from "@/lib/focus-mutations";
import type { ExecutionTemplateV3, HabitPatternV3 } from "@/lib/recurring-execution";
import { isUnscheduled, taskEligibility, type BoardTask } from "@/lib/task-board-eligibility";
import { todayIn } from "@/lib/utils";
import { openDesktopFocusTimer, openDesktopTaskPanel } from "@/lib/tauri";

type Step = { id: string; title: string; completed: boolean; sort_order: number };
type Todo = BoardTask & {
  title: string;
  started_at: string | null;
  completed_at: string | null;
  category: string | null;
  todo_subtasks: Step[];
};
type Session = { todo_id: string; scheduled_start: string | null; plan_date: string | null };
type Filter = "today" | "upcoming" | "unscheduled" | "completed" | "all";

export default function DesktopTaskList({
  todos, today, timezone, patterns, sessions, templates, loadFailed,
}: {
  todos: Todo[];
  today: string;
  timezone: string;
  patterns: HabitPatternV3[];
  sessions: Session[];
  templates: ExecutionTemplateV3[];
  loadFailed: boolean;
}) {
  const { language } = useI18n();
  const zh = language === "zh-CN";
  const router = useRouter();
  const [tab, setTab] = useState<Filter>("today");
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const eligible = useMemo(() => {
    const rules = new Map(patterns.map((pattern) => [pattern.todo_id, pattern]));
    const scheduled = new Map<string, string[]>();
    for (const session of sessions) {
      const day = session.plan_date ?? (session.scheduled_start ? todayIn(timezone, new Date(session.scheduled_start)) : null);
      if (day) scheduled.set(session.todo_id, [...(scheduled.get(session.todo_id) ?? []), day]);
    }
    return new Map(todos.map((todo) => {
      const days = scheduled.get(todo.id) ?? [];
      return [todo.id, taskEligibility(todo, today, rules.get(todo.id), templates, days, days.length)];
    }));
  }, [patterns, sessions, templates, today, todos, timezone]);

  const tabs: [Filter, string][] = [
    ["today", zh ? "今天" : "Today"], ["upcoming", zh ? "即将到来" : "Upcoming"],
    ["unscheduled", zh ? "未安排" : "Unscheduled"], ["completed", zh ? "已完成" : "Completed"],
    ["all", zh ? "全部未完成" : "All open"],
  ];
  const categories = [
    ["work", zh ? "工作" : "Work"], ["study", zh ? "学习" : "Study"],
    ["life", zh ? "生活" : "Life"], ["rest", zh ? "休息" : "Rest"],
    ["other", zh ? "其他" : "Other"],
  ];
  const hasCategory = (task: Todo) => !category || (categories.some(([value]) => value === task.category)
    ? task.category === category : category === "other");
  const visible = todos.filter((todo) => {
    if (!hasCategory(todo)) return false;
    if (tab === "completed") return todo.status === "completed";
    if (todo.status === "completed") return false;
    const state = eligible.get(todo.id)!;
    if (tab === "unscheduled") return isUnscheduled(todo, state.hasExecution);
    return tab === "all" || state[tab];
  });
  if (tab === "completed") visible.sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""));

  async function run(todo: Todo, action: "complete" | "focus" | "subtasks" | "notes") {
    if (busy) return;
    if (action === "complete" && todo.task_type === "project" && !window.confirm(
      zh ? "确认完成整个项目？" : "Complete the entire project?",
    )) return;
    setBusy(todo.id);
    setError("");
    try {
      if (action === "focus") {
        if (!await openDesktopFocusTimer(todo.id)) router.push(`/focus/${todo.id}`);
      } else if (action === "subtasks" || action === "notes") {
        if (!await openDesktopTaskPanel(action, todo.id)) {
          router.push(action === "subtasks" ? `/desktop/subtasks/\${todo.id}` : `/desktop/quick-notes/\${todo.id}`);
        }
      } else {
        await finishFocus(todo.id, "complete", todo.status === "running" ? todo.started_at : null);
        router.refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return <main className="mx-auto min-h-dvh max-w-2xl space-y-4 bg-cream p-4">
    <header className="flex items-center justify-between">
      <h1 className="text-xl font-semibold">{zh ? "任务" : "Tasks"}</h1>
      <DesktopPinButton />
    </header>
    <div className="flex flex-wrap items-center gap-1.5" aria-label={zh ? "任务状态" : "Task status"}>
      {tabs.map(([value, label]) => <button key={value} type="button" aria-pressed={tab === value}
        className={tab === value ? "btn-primary text-xs" : "btn-ghost text-xs"}
        onClick={() => setTab(value)}>{label}</button>)}
    </div>
    <label className="flex items-center gap-2 text-sm">
      {zh ? "类别" : "Category"}
      <select className="input max-w-40" value={category} onChange={(event) => setCategory(event.target.value)}>
        <option value="">{zh ? "全部" : "All"}</option>
        {categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    {(error || loadFailed) && <p role="alert" className="text-sm text-blush-600">
      {error || (zh ? "部分数据加载失败。" : "Some task data could not be loaded.")}
    </p>}
    {!visible.length && !loadFailed && <p className="text-sm text-ink-soft">{zh ? "没有符合条件的任务。" : "No matching tasks."}</p>}
    <ul className="space-y-2">
      {visible.map((todo) => {
        const steps = [...todo.todo_subtasks].sort((a, b) => a.sort_order - b.sort_order);
        const done = steps.filter((step) => step.completed).length;
        const completed = todo.status === "completed";
        const routine = todo.task_type === "routine" || todo.task_type === "habit";
        return <li key={todo.id} className="card space-y-2 p-3">
          <h2 className={completed ? "break-words text-sm font-medium line-through" : "break-words text-sm font-medium"}>{todo.title}</h2>
          <p className="text-xs text-ink-soft">
            {completed ? (zh ? "已完成" : "Completed") : todo.status === "running" ? (zh ? "专注中" : "Focusing")
              : todo.status === "paused" ? (zh ? "已暂停" : "Paused") : (zh ? "待处理" : "Open")}
          </p>
          {steps.length > 0 && <details>
            <summary className="cursor-pointer text-xs text-ink-soft">
              {zh ? "步骤" : "Steps"} {done}/{steps.length}
            </summary>
            <progress className="w-full accent-sage-600" value={done} max={steps.length}
              aria-label={zh ? "步骤进度" : "Step progress"} />
            <ul className="space-y-1 text-sm">
              {steps.map((step) => <li key={step.id} className={step.completed ? "line-through text-ink-soft" : ""}>
                <span aria-hidden="true">{step.completed ? "✓" : "○"} </span>{step.title}
              </li>)}
            </ul>
          </details>}
          {routine && <RoutineCheckIn todoId={todo.id} day={today} compact onChange={() => publishDesktopChange("data")} />}
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost text-xs" type="button" disabled={busy !== null}
              onClick={() => void run(todo, "subtasks")}>{zh ? "步骤" : "Steps"}</button>
            <button className="btn-ghost text-xs" type="button" disabled={busy !== null}
              onClick={() => void run(todo, "notes")}>{zh ? "笔记" : "Notes"}</button>
          </div>
          {!completed && <div className="flex flex-wrap gap-2">
            <button className="btn-primary text-xs" type="button" disabled={busy !== null}
              onClick={() => void run(todo, "focus")}>{zh ? "专注" : "Focus"}</button>
            {!routine && <button className="btn-ghost text-xs" type="button" disabled={busy !== null}
              onClick={() => void run(todo, "complete")}>{zh ? "完成任务" : "Complete task"}</button>}
          </div>}
        </li>;
      })}
    </ul>
  </main>;
}
