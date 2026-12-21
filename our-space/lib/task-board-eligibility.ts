import { addDaysISO, habitEligible, templateEligible, upcomingEligible } from "./recurring-execution.ts";
import type { ExecutionTemplateV3, HabitPatternV3 } from "./recurring-execution.ts";

export type BoardTask = {
  id: string;
  status: string;
  task_type?: string | null;
  task_date?: string | null;
  plan_start_date?: string | null;
  target_finish_date?: string | null;
  deadline_date?: string | null;
};

export function taskEligibility(
  task: BoardTask,
  today: string,
  pattern: HabitPatternV3 | undefined,
  templates: ExecutionTemplateV3[],
  bookedDays: string[],
  bookedCount: number,
) {
  const routine = task.task_type === "habit" || task.task_type === "routine";
  const taskTemplates = templates.filter((entry) => entry.todo_id === task.id);
  const hasExecution = Boolean(bookedCount || taskTemplates.length);
  const anchor = task.task_date ?? today;
  const start = task.plan_start_date ?? task.task_date;
  const end = task.target_finish_date ?? task.deadline_date;
  const templateForDate = (day: string) => taskTemplates.some((entry) => templateEligible(day, entry, pattern, task.task_date ?? undefined));
  const projectSpansToday = task.task_type === "project" && Boolean(start && start <= today && (!end || end >= today));
  const todayEligible = routine ? Boolean(pattern && habitEligible(today, pattern, anchor))
    : projectSpansToday || templateForDate(today) || (bookedDays.length ? bookedDays.includes(today) : task.task_date === today);
  const upcoming = routine ? Boolean(hasExecution && pattern &&
    upcomingEligible(pattern, anchor, today, 370, 5).some((day) => day > today))
    : bookedDays.some((day) => day > today) ||
      (taskTemplates.length > 0 && Array.from({ length: 120 }, (_, index) => addDaysISO(today, index + 1)).some(templateForDate)) ||
      Boolean(!hasExecution && task.task_date && task.task_date > today);

  return { today: todayEligible, upcoming, hasExecution };
}

function isDate(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function isUnscheduled(task: BoardTask, hasValidExecution: boolean) {
  return task.status !== "completed" && !hasValidExecution &&
    ![task.task_date, task.plan_start_date, task.target_finish_date, task.deadline_date].some(isDate);
}
