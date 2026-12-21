import DesktopTaskList from "@/components/DesktopTaskList";
import { requireUser } from "@/lib/session";
import { todayIn, tzOf } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function DesktopTaskListPage() {
  const { supabase, user, profile } = await requireUser();
  const [todos, patterns, sessions, templates] = await Promise.all([
    supabase.from("todos").select(`
      id, title, status, started_at, category, task_date, task_type, completed_at,
      plan_start_date, target_finish_date, deadline_date,
      todo_subtasks (id, title, completed, sort_order)
    `).eq("user_id", user.id).order("created_at", { ascending: false }),
    supabase.from("habit_patterns_v3").select("todo_id,period,arrangement,target_count,weekdays,month_days,include_month_end"),
    supabase.from("todo_sessions").select("todo_id,scheduled_start,plan_date,mode"),
    supabase.from("todo_execution_templates").select("id,todo_id,slot_key,starts_on,ends_on,execution_mode,selector_kind,selector_value,start_time,end_time,timezone,planned_minutes,window_start,window_end"),
  ]);
  return <DesktopTaskList
    today={todayIn(tzOf(profile))}
    timezone={tzOf(profile)}
    todos={todos.data ?? []}
    patterns={patterns.data ?? []}
    sessions={sessions.data ?? []}
    templates={templates.data ?? []}
    loadFailed={Boolean(todos.error || patterns.error || sessions.error || templates.error)}
  />;
}
