import { notFound } from "next/navigation";
import DesktopTaskPanel from "@/components/DesktopTaskPanel";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function DesktopSubtasks({ params }: { params: Promise<{ todoId: string }> }) {
  const { todoId } = await params;
  const { supabase, user } = await requireUser();
  const { data, error } = await supabase.from("todos").select("id,title")
    .eq("id", todoId).eq("user_id", user.id).maybeSingle();
  if (error) throw new Error("Could not load the task");
  if (!data) notFound();
  return <DesktopTaskPanel kind="subtasks" todo={data} userId={user.id} />;
}
