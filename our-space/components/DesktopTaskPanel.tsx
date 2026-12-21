"use client";

import DesktopPinButton from "@/components/DesktopPinButton";
import { useI18n } from "@/components/I18nProvider";
import QuickNotes from "@/components/QuickNotes";
import TodoSubtasks from "@/components/TodoSubtasks";
import { isTauriDesktop } from "@/lib/tauri";

export default function DesktopTaskPanel({ kind, todo, userId }: {
  kind: "subtasks" | "notes";
  todo: { id: string; title: string };
  userId: string;
}) {
  const { language } = useI18n();
  const zh = language === "zh-CN";
  const heading = kind === "subtasks" ? (zh ? "步骤" : "Steps") : (zh ? "快速笔记" : "Quick Notes");
  const panelKey = userId + ":" + todo.id;

  return <main className="flex h-dvh flex-col bg-cream">
    <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line p-3">
      <div className="min-w-0">
        <h1 className="text-sm font-semibold">{heading}</h1>
        <p className="truncate text-xs text-ink-soft">{todo.title}</p>
      </div>
      <DesktopPinButton />
    </header>
    <section className="min-h-0 flex-1 overflow-auto">
      {kind === "subtasks"
        ? <div className="p-3"><TodoSubtasks key={panelKey} todoId={todo.id} /></div>
        : <QuickNotes key={panelKey} todoId={todo.id} draftScope={isTauriDesktop() ? panelKey : undefined} />}
    </section>
  </main>;
}
