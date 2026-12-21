import { createClient } from "@/lib/supabase/client";
import { publishDesktopChange } from "@/lib/desktop-sync";

export async function finishFocus(
  todoId: string,
  action: "pause" | "end" | "complete",
  expectedStartedAt: string | null,
) {
  const { data, error } = await createClient().rpc("finish_focus_session", {
    p_todo_id: todoId,
    p_action: action,
    p_expected_started_at: expectedStartedAt,
  });
  if (error) throw new Error(error.message);
  publishDesktopChange("data");
  return data as number;
}
