"use client";

import { publishDesktopChange } from "@/lib/desktop-sync";
import { usePanelRefresh } from "@/lib/use-panel-refresh";

import {
  ChevronDown,
  ChevronRight,
  FileText,
  GripVertical,
  Maximize2,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { createPortal } from "react-dom";

import { createClient } from "@/lib/supabase/client";
import { useI18n } from "@/components/I18nProvider";
import QuickNoteMarkdown from "@/components/QuickNoteMarkdown";
import type { JSONContent } from "@tiptap/core";
import QuickNotesRichTextField from "@/components/editor/QuickNotesRichTextField";
import RichTextReadOnly from "@/components/editor/RichTextReadOnly";
import { initialRichText } from "@/lib/editor/richTextBridge";

/* =========================================================
   Types
========================================================= */

export type QuickNoteColor =
  | "cream"
  | "blush"
  | "sage"
  | "sky"
  | "lavender";

export type QuickNote = {
  id: string;
  todo_id: string;
  subtask_id: string | null;
  title: string | null;
  content: string;
  content_json: JSONContent | null;
  color: QuickNoteColor;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type QuickNotesSubtask = {
  id: string;
  title: string;
  sort_order: number;
};

type QuickNotesProps = {
  todoId: string;
  todoTitle?: string;

  /*
   * Todo Workspace 可以把左侧最新 subtasks 直接传进来，
   * 这样左右两栏会即时同步。
   * 如果没传，QuickNotes 会自己从 Supabase 读取。
   */
  subtasks?: QuickNotesSubtask[];
  onClose?: () => void;

  /* 预留给后续自动滚动到指定 Step。 */
  initialSubtaskId?: string | null;
  draftScope?: string;
};

/* =========================================================
   Visual config
========================================================= */

const COLOR_OPTIONS: {
  value: QuickNoteColor;
  dotClass: string;
}[] = [
  { value: "cream", dotClass: "bg-[#f6e8c8]" },
  { value: "blush", dotClass: "bg-[#efcfd3]" },
  { value: "sage", dotClass: "bg-[#cdddc9]" },
  { value: "sky", dotClass: "bg-[#cfe0ea]" },
  { value: "lavender", dotClass: "bg-[#ddd4ea]" },
];

const NOTE_BACKGROUND: Record<QuickNoteColor, string> = {
  cream: "bg-[#fffaf0]",
  blush: "bg-[#fff5f6]",
  sage: "bg-[#f5f9f3]",
  sky: "bg-[#f3f8fb]",
  lavender: "bg-[#f8f5fb]",
};

/* =========================================================
   DnD target ids

   一个 section 有两个明确 drop target：
   - header = 放到 section 最前面
   - bottom rail = 放到 section 最后面

   中间则直接拖到某张 Note 上决定插入位置。
   这样比“整个 section 都是 droppable”稳定很多，
   尤其能改善从下往上拖时被当前区域吸住的问题。
========================================================= */

const UNSORTED_KEY = "__unsorted__";

function sectionKey(subtaskId: string | null) {
  return subtaskId ?? UNSORTED_KEY;
}

function sectionStartId(subtaskId: string | null) {
  return `section-start:${sectionKey(subtaskId)}`;
}

function sectionEndId(subtaskId: string | null) {
  return `section-end:${sectionKey(subtaskId)}`;
}

function parseSectionTarget(id: string):
  | { subtaskId: string | null; position: "start" | "end" }
  | null {
  const startPrefix = "section-start:";
  const endPrefix = "section-end:";

  if (id.startsWith(startPrefix)) {
    const raw = id.slice(startPrefix.length);
    return {
      subtaskId: raw === UNSORTED_KEY ? null : raw,
      position: "start",
    };
  }

  if (id.startsWith(endPrefix)) {
    const raw = id.slice(endPrefix.length);
    return {
      subtaskId: raw === UNSORTED_KEY ? null : raw,
      position: "end",
    };
  }

  return null;
}

function describeUnknownError(value: unknown) {
  if (value instanceof Error) return value.message;

  if (typeof Event !== "undefined" && value instanceof Event) {
    return value.type ? `browser event: ${value.type}` : "browser event";
  }

  if (typeof value === "string") return value;

  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/* =========================================================
   Main panel
========================================================= */

export default function QuickNotes({
  todoId,
  todoTitle,
  subtasks: providedSubtasks,
  onClose,
  draftScope,
}: QuickNotesProps) {
  const { dictionary, language } = useI18n();
  const q = dictionary.quickNotes;

  const [notes, setNotes] = useState<QuickNote[]>([]);
  const [loadedSubtasks, setLoadedSubtasks] = useState<QuickNotesSubtask[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  /* undefined=关闭, null=Unsorted, string=某个 Step */
  const [composerSubtaskId, setComposerSubtaskId] =
    useState<string | null | undefined>(undefined);

  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftJson, setDraftJson] = useState<JSONContent>(() => initialRichText(""));
  const [draftColor, setDraftColor] = useState<QuickNoteColor>("cream");

  const [draftReady, setDraftReady] = useState(false);
  const [layoutBusy, setLayoutBusy] = useState(false);
  const draftKey = draftScope ? "ourspace:desktop-note-draft:" + draftScope : null;

  useEffect(() => {
    if (!draftKey) return;
    try {
      const draft = JSON.parse(localStorage.getItem(draftKey) ?? "null");
      if (draft && typeof draft.title === "string" && typeof draft.content === "string") {
        setDraftTitle(draft.title);
        setDraftContent(draft.content);
        setDraftJson(draft.json?.type === "doc" ? draft.json : initialRichText(draft.content));
        if (COLOR_OPTIONS.some((color) => color.value === draft.color)) setDraftColor(draft.color);
        setComposerSubtaskId(typeof draft.subtaskId === "string" ? draft.subtaskId : null);
      }
    } catch {
      // Unavailable storage or malformed local draft.
    }
    setDraftReady(true);
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey || !draftReady) return;
    try {
      if (composerSubtaskId === undefined || (!draftTitle && !draftContent)) localStorage.removeItem(draftKey);
      else localStorage.setItem(draftKey, JSON.stringify({
        title: draftTitle, content: draftContent, json: draftJson, color: draftColor, subtaskId: composerSubtaskId,
      }));
    } catch {
      // The composer still works with an in-memory draft.
    }
  }, [composerSubtaskId, draftColor, draftContent, draftJson, draftKey, draftReady, draftTitle]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [editJson, setEditJson] = useState<JSONContent>(() => initialRichText(""));
  const [editColor, setEditColor] = useState<QuickNoteColor>("cream");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null);

  /* 当前拖动中的 Note，用于 overlay 和 drop UI。 */
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const { version, reload } = usePanelRefresh(Boolean(busy || layoutBusy || deletingId || editingId || activeNoteId));

  /* 右侧 section 可折叠，但不会改变真正 subtask 顺序。 */
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    () => new Set()
  );

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  /* =======================================================
     Load Notes
  ======================================================= */

  useEffect(() => {
    let cancelled = false;

    async function loadNotes() {
      setLoading(true);

      try {
        const supabase = createClient();
        const { data, error: loadError } = await supabase
          .from("quick_notes")
          .select(`
            id,
            todo_id,
            subtask_id,
            title,
            content,
            content_json,
            color,
            sort_order,
            created_at,
            updated_at
          `)
          .eq("todo_id", todoId)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true });

        if (cancelled) return;

        if (loadError) {
          setNotes([]);
          setError(q.loadFailed + loadError.message);
          return;
        }

        setNotes((data ?? []) as QuickNote[]);
      } catch (unknownError) {
        if (cancelled) return;
        setNotes([]);
        setError(
          q.networkFailed +
            describeUnknownError(unknownError)
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadNotes();
    return () => {
      cancelled = true;
    };
  }, [todoId, version, q.loadFailed, q.networkFailed]);

  /* =======================================================
     Fallback load subtasks
  ======================================================= */

  useEffect(() => {
    if (providedSubtasks) return;

    let cancelled = false;

    async function loadSubtasks() {
      try {
        const supabase = createClient();
        const { data, error: loadError } = await supabase
          .from("todo_subtasks")
          .select(`
            id,
            title,
            sort_order
          `)
          .eq("todo_id", todoId)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true });

        if (cancelled) return;

        if (loadError) {
          setLoadedSubtasks([]);
          setError(q.loadStepsFailed + loadError.message);
          return;
        }

        const steps = (data ?? []) as QuickNotesSubtask[];
        setLoadedSubtasks(steps);
        setComposerSubtaskId((current) => typeof current === "string" && !steps.some((step) => step.id === current)
          ? null : current);
      } catch (unknownError) {
        if (cancelled) return;
        setLoadedSubtasks([]);
        setError(q.loadStepsFailed + describeUnknownError(unknownError));
      }
    }

    void loadSubtasks();
    return () => {
      cancelled = true;
    };
  }, [todoId, providedSubtasks, version, q.loadStepsFailed]);

  useEffect(() => {
    if (composerSubtaskId !== undefined) {
      textareaRef.current?.focus();
    }
  }, [composerSubtaskId]);

  /* =======================================================
     Derived data
  ======================================================= */

  const subtasks = providedSubtasks ?? loadedSubtasks;

  const sortedSubtasks = useMemo(
    () => [...subtasks].sort((a, b) => a.sort_order - b.sort_order),
    [subtasks]
  );

  const validSubtaskIds = useMemo(
    () => new Set(sortedSubtasks.map((subtask) => subtask.id)),
    [sortedSubtasks]
  );

  function effectiveSubtaskId(note: QuickNote): string | null {
    if (note.subtask_id === null) return null;
    return validSubtaskIds.has(note.subtask_id) ? note.subtask_id : null;
  }

  const unsortedNotes = useMemo(
    () =>
      notes
        .filter((note) => {
          if (note.subtask_id === null) return true;
          return !validSubtaskIds.has(note.subtask_id);
        })
        .sort((a, b) => a.sort_order - b.sort_order),
    [notes, validSubtaskIds]
  );

  function notesForSubtask(subtaskId: string) {
    return notes
      .filter((note) => effectiveSubtaskId(note) === subtaskId)
      .sort((a, b) => a.sort_order - b.sort_order);
  }

  function notesForSection(subtaskId: string | null) {
    return subtaskId === null ? unsortedNotes : notesForSubtask(subtaskId);
  }

  function getNextSortOrder(subtaskId: string | null) {
    const sectionNotes = notesForSection(subtaskId);
    if (sectionNotes.length === 0) return 1000;
    return Math.max(...sectionNotes.map((note) => note.sort_order)) + 1000;
  }

  const activeNote = activeNoteId
    ? notes.find((note) => note.id === activeNoteId) ?? null
    : null;

  /* =======================================================
     Section UI state
  ======================================================= */

  function toggleSection(subtaskId: string | null) {
    const key = sectionKey(subtaskId);

    setCollapsedSections((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function expandSection(subtaskId: string | null) {
    const key = sectionKey(subtaskId);

    setCollapsedSections((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }

  /* =======================================================
     Persist Note layout
  ======================================================= */

  async function persistNoteLayout(
    previous: QuickNote[],
    nextNotes: QuickNote[],
    changedIds: Set<string>
  ) {
    /* Optimistic UI：先更新，数据库失败再回滚。 */
    setNotes(nextNotes);
    setLayoutBusy(true);
    setError(null);

    try {
      const supabase = createClient();
      const changedNotes = nextNotes.filter((note) => changedIds.has(note.id));

      const results = await Promise.all(
        changedNotes.map((note) =>
          supabase
            .from("quick_notes")
            .update({
              subtask_id: note.subtask_id,
              sort_order: note.sort_order,
            })
            .eq("id", note.id)
        )
      );

      const saveError = results.find((result) => result.error)?.error;

      if (saveError) {
        setNotes(previous);
        setError(q.savePositionFailed + saveError.message);
      }
    } catch (unknownError) {
      setNotes(previous);
      setError(q.savePositionFailed + describeUnknownError(unknownError));
    } finally {
      setLayoutBusy(false);
      reload();
      publishDesktopChange("data");
    }
  }

  /* =======================================================
     Drag interactions
  ======================================================= */

  function handleDragStart(event: DragStartEvent) {
    if (!layoutBusy && !busy) setActiveNoteId(String(event.active.id));
    closeComposer();
    setError(null);
  }

  /*
   * 自定义 panel auto-scroll。
   * 拖到顶部 / 底部约 80px 区域时持续滚动，
   * 专门解决“向上拖不灵”的问题。
   */
  function handleDragMove(event: DragMoveEvent) {
    const container = scrollRef.current;
    const translated = event.active.rect.current.translated;

    if (!container || !translated) return;

    const bounds = container.getBoundingClientRect();
    const centerY = translated.top + translated.height / 2;
    const edgeSize = 80;

    if (centerY < bounds.top + edgeSize) {
      container.scrollBy({ top: -18, behavior: "auto" });
      return;
    }

    if (centerY > bounds.bottom - edgeSize) {
      container.scrollBy({ top: 18, behavior: "auto" });
    }
  }

  function handleDragCancel() {
    setActiveNoteId(null);
  }

  function shouldInsertAfter(event: DragEndEvent) {
    const translated = event.active.rect.current.translated;
    if (!translated || !event.over) return false;

    const activeCenter = translated.top + translated.height / 2;
    const overCenter = event.over.rect.top + event.over.rect.height / 2;
    return activeCenter > overCenter;
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    setActiveNoteId(null);

    if (!over) return;

    const activeId = String(active.id);
    const overId = String(over.id);
    const movingNote = notes.find((note) => note.id === activeId);

    if (!movingNote) return;

    const sourceSubtaskId = effectiveSubtaskId(movingNote);
    const sectionTarget = parseSectionTarget(overId);
    const overNote = notes.find((note) => note.id === overId);

    let destinationSubtaskId: string | null | undefined;
    let insertMode: "start" | "end" | "note";

    if (sectionTarget) {
      destinationSubtaskId = sectionTarget.subtaskId;
      insertMode = sectionTarget.position;
    } else if (overNote) {
      destinationSubtaskId = effectiveSubtaskId(overNote);
      insertMode = "note";
    } else {
      return;
    }

    expandSection(destinationSubtaskId);

    const previous = notes;

    const sourceNotes = notesForSection(sourceSubtaskId).filter(
      (note) => note.id !== activeId
    );

    const destinationNotes = notesForSection(destinationSubtaskId).filter(
      (note) => note.id !== activeId
    );

    let insertIndex = destinationNotes.length;

    if (insertMode === "start") {
      insertIndex = 0;
    } else if (insertMode === "end") {
      insertIndex = destinationNotes.length;
    } else if (overNote) {
      const overIndex = destinationNotes.findIndex(
        (note) => note.id === overNote.id
      );

      if (overIndex >= 0) {
        insertIndex = overIndex + (shouldInsertAfter(event) ? 1 : 0);
      }
    }

    const movedNote: QuickNote = {
      ...movingNote,
      subtask_id: destinationSubtaskId,
    };

    const nextDestination = [
      ...destinationNotes.slice(0, insertIndex),
      movedNote,
      ...destinationNotes.slice(insertIndex),
    ].map((note, index) => ({
      ...note,
      subtask_id: destinationSubtaskId,
      sort_order: (index + 1) * 1000,
    }));

    const nextSource =
      sourceSubtaskId === destinationSubtaskId
        ? []
        : sourceNotes.map((note, index) => ({
            ...note,
            subtask_id: sourceSubtaskId,
            sort_order: (index + 1) * 1000,
          }));

    const patchMap = new Map(
      [...nextSource, ...nextDestination].map((note) => [note.id, note])
    );

    const nextNotes = previous.map(
      (note) => patchMap.get(note.id) ?? note
    );

    const changedIds = new Set(
      [...nextSource, ...nextDestination].map((note) => note.id)
    );

    void persistNoteLayout(previous, nextNotes, changedIds);
  }

  /* =======================================================
     Composer
  ======================================================= */

  function openComposer(subtaskId: string | null) {
    setEditingId(null);
    setDraftTitle("");
    setDraftContent("");
    setDraftJson(initialRichText(""));
    setDraftColor("cream");
    setComposerSubtaskId(subtaskId);
    expandSection(subtaskId);
  }

  function closeComposer() {
    setComposerSubtaskId(undefined);
    setDraftTitle("");
    setDraftContent("");
    setDraftJson(initialRichText(""));
    setDraftColor("cream");
  }

  async function addNote() {
    const cleanContent = draftContent.trim();

    if (!cleanContent || busy || composerSubtaskId === undefined) return;

    setBusy(true);
    setError(null);
    setSaveFeedback(null);

    try {
      const supabase = createClient();
      const { data, error: insertError } = await supabase
        .from("quick_notes")
        .insert({
          todo_id: todoId,
          subtask_id: composerSubtaskId,
          title: draftTitle.trim() || null,
          content: cleanContent,
          content_json: draftJson,
          color: draftColor,
          sort_order: getNextSortOrder(composerSubtaskId),
        })
        .select(`
          id,
          todo_id,
          subtask_id,
          title,
          content,
          content_json,
          color,
          sort_order,
          created_at,
          updated_at
        `)
        .single();

      if (insertError || !data) {
        setError(
          q.addFailed +
            (insertError?.message ?? q.missingData)
        );
        return;
      }

      setNotes((current) => [...current, data as QuickNote]);
      closeComposer();
      publishDesktopChange("data");
      setSaveFeedback("✓ Saved / 已保存");
    } catch (unknownError) {
      setError(q.addFailed + describeUnknownError(unknownError));
    } finally {
      setBusy(false);
    }
  }

  /* =======================================================
     Delete
  ======================================================= */

  async function deleteNote(note: QuickNote) {
    if (deletingId) return;

    const previous = notes;
    setDeletingId(note.id);
    setNotes((current) => current.filter((item) => item.id !== note.id));
    setError(null);

    try {
      const supabase = createClient();
      const { error: deleteError } = await supabase
        .from("quick_notes")
        .delete()
        .eq("id", note.id);

      if (deleteError) {
        setNotes(previous);
        setError(q.deleteFailed + deleteError.message);
      } else {
        publishDesktopChange("data");
      }
    } catch (unknownError) {
      setNotes(previous);
      setError(q.deleteFailed + describeUnknownError(unknownError));
    } finally {
      setDeletingId(null);
    }
  }

  /* =======================================================
     Edit
  ======================================================= */

  function startEditing(note: QuickNote) {
    closeComposer();
    setEditingId(note.id);
    setEditTitle(note.title ?? "");
    setEditContent(note.content);
    setEditJson(initialRichText(note.content, note.content_json));
    setEditColor(note.color);
  }

  function cancelEditing() {
    setExpandedNoteId(null);
    setEditingId(null);
    setEditTitle("");
    setEditContent("");
    setEditJson(initialRichText(""));
    setEditColor("cream");
  }

  function expandNote(note: QuickNote) {
    startEditing(note);
    setExpandedNoteId(note.id);
  }

  async function saveEdit(note: QuickNote) {
    const cleanContent = editContent.trim();
    if (!cleanContent || busy) return;

    setBusy(true);
    setError(null);
    setSaveFeedback(null);

    try {
      const supabase = createClient();
      const { data, error: updateError } = await supabase
        .from("quick_notes")
        .update({
          title: editTitle.trim() || null,
          content: cleanContent,
          content_json: editJson,
          color: editColor,
        })
        .eq("id", note.id)
        .eq("updated_at", note.updated_at)
        .select(`
          id,
          todo_id,
          subtask_id,
          title,
          content,
          content_json,
          color,
          sort_order,
          created_at,
          updated_at
        `)
        .single();

      if (updateError || !data) {
        setError(
          q.editFailed +
            (updateError?.code === "PGRST116"
              ? (language === "zh-CN" ? "笔记已被修改或删除。请保留草稿，退出编辑后刷新。" : "This note changed or was deleted. Keep your text and reload before editing again.")
              : updateError?.message ?? q.missingData)
        );
        return;
      }

      setNotes((current) =>
        current.map((item) => (item.id === note.id ? (data as QuickNote) : item))
      );

      cancelEditing();
      publishDesktopChange("data");
      setSaveFeedback("✓ Saved / 已保存");
    } catch (unknownError) {
      setError(q.editFailed + describeUnknownError(unknownError));
    } finally {
      setBusy(false);
    }
  }

  /* =======================================================
     Move dropdown fallback
  ======================================================= */

  async function moveNote(note: QuickNote, destination: string | null) {
    if (layoutBusy || busy) return;
    const currentSection = effectiveSubtaskId(note);
    if (currentSection === destination) return;

    const previous = notes;
    const nextSortOrder = getNextSortOrder(destination);

    const optimistic = notes.map((item) =>
      item.id === note.id
        ? {
            ...item,
            subtask_id: destination,
            sort_order: nextSortOrder,
          }
        : item
    );

    setLayoutBusy(true);
    setNotes(optimistic);
    setError(null);

    try {
      const supabase = createClient();
      const { error: moveError } = await supabase
        .from("quick_notes")
        .update({
          subtask_id: destination,
          sort_order: nextSortOrder,
        })
        .eq("id", note.id);

      if (moveError) {
        setNotes(previous);
        setError(q.moveFailed + moveError.message);
      } else {
        expandSection(destination);
        publishDesktopChange("data");
      }
    } catch (unknownError) {
      setNotes(previous);
      setError(q.moveFailed + describeUnknownError(unknownError));
    } finally {
      setLayoutBusy(false);
    }
  }

  /* =======================================================
     Panel UI
  ======================================================= */

  return (
    <aside className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line/70 px-5 py-4">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-faint">
            {q.title}
          </p>

          {todoTitle && (
            <p className="mt-1 truncate text-sm font-medium text-ink">
              {todoTitle}
            </p>
          )}
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-ink-faint transition hover:bg-paper hover:text-ink"
            aria-label={q.close}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-4"
      >
        {loading ? (
          <p className="py-10 text-center text-xs text-ink-faint">
            {q.loading}
          </p>
        ) : (
          <DndContext
            sensors={sensors}
            /*
             * pointerWithin 更尊重鼠标实际位置，
             * 比 closestCenter 更适合 section + note 混合拖拽。
             */
            collisionDetection={pointerWithin}
            autoScroll={false}
            onDragStart={handleDragStart}
            onDragMove={handleDragMove}
            onDragEnd={handleDragEnd}
            onDragCancel={handleDragCancel}
          >
            <div className="space-y-3">
              <NoteSection
                title={q.unsorted}
                stepLabel={null}
                subtaskId={null}
                notes={unsortedNotes}
                subtasks={sortedSubtasks}
                dragging={Boolean(activeNoteId)}
                collapsed={collapsedSections.has(sectionKey(null))}
                onToggleCollapsed={() => toggleSection(null)}
                composerOpen={composerSubtaskId === null}
                editingId={expandedNoteId ? null : editingId}
                draftTitle={draftTitle}
                draftContent={draftContent}
                draftJson={draftJson}
                draftColor={draftColor}
                editTitle={editTitle}
                editContent={editContent}
                editJson={editJson}
                editColor={editColor}
                busy={busy}
                deletingId={deletingId}
                textareaRef={textareaRef}
                onOpenComposer={() => openComposer(null)}
                onCloseComposer={closeComposer}
                onDraftTitle={setDraftTitle}
                onDraftContent={setDraftContent}
                onDraftJson={setDraftJson}
                onDraftColor={setDraftColor}
                onAddNote={addNote}
                onStartEdit={startEditing}
                onExpand={expandNote}
                onCancelEdit={cancelEditing}
                onEditTitle={setEditTitle}
                onEditContent={setEditContent}
                onEditJson={setEditJson}
                onEditColor={setEditColor}
                onSaveEdit={saveEdit}
                onDelete={deleteNote}
                onMove={moveNote}
              />

              {sortedSubtasks.map((subtask, index) => (
                <NoteSection
                  key={subtask.id}
                  title={subtask.title}
                  stepLabel={String(index + 1).padStart(2, "0")}
                  subtaskId={subtask.id}
                  notes={notesForSubtask(subtask.id)}
                  subtasks={sortedSubtasks}
                  dragging={Boolean(activeNoteId)}
                  collapsed={collapsedSections.has(sectionKey(subtask.id))}
                  onToggleCollapsed={() => toggleSection(subtask.id)}
                  composerOpen={composerSubtaskId === subtask.id}
                  editingId={expandedNoteId ? null : editingId}
                  draftTitle={draftTitle}
                  draftContent={draftContent}
                  draftJson={draftJson}
                  draftColor={draftColor}
                  editTitle={editTitle}
                  editContent={editContent}
                  editJson={editJson}
                  editColor={editColor}
                  busy={busy}
                  deletingId={deletingId}
                  textareaRef={textareaRef}
                  onOpenComposer={() => openComposer(subtask.id)}
                  onCloseComposer={closeComposer}
                  onDraftTitle={setDraftTitle}
                  onDraftContent={setDraftContent}
                  onDraftJson={setDraftJson}
                  onDraftColor={setDraftColor}
                  onAddNote={addNote}
                  onStartEdit={startEditing}
                onExpand={expandNote}
                  onCancelEdit={cancelEditing}
                  onEditTitle={setEditTitle}
                  onEditContent={setEditContent}
                  onEditJson={setEditJson}
                  onEditColor={setEditColor}
                  onSaveEdit={saveEdit}
                  onDelete={deleteNote}
                  onMove={moveNote}
                />
              ))}
            </div>

            <DragOverlay
              dropAnimation={{
                duration: 150,
                easing: "cubic-bezier(0.22, 0.8, 0.3, 1)",
              }}
            >
              {activeNote ? <DragPreview note={activeNote} /> : null}
            </DragOverlay>
          </DndContext>
        )}

        {saveFeedback && !error && (
          <p role="status" className="mt-3 text-xs text-sage-700">{saveFeedback}</p>
        )}

        {error && (
          <p className="mt-4 rounded-xl bg-blush-50 px-3 py-2 text-xs text-blush-500">
            {error}
          </p>
        )}
      </div>

      {expandedNoteId && (() => {
        const note = notes.find(item => item.id === expandedNoteId);
        if (!note) return null;
        const changed = editTitle !== (note.title ?? "") || editContent !== note.content || editColor !== note.color;
        const close = () => {
          if (busy) return;
          if (changed && !window.confirm("Discard unsaved changes? / 放弃未保存的修改？")) return;
          cancelEditing();
        };
        return createPortal(
          <div role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}
            className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/35 p-3 backdrop-blur-[2px] sm:p-8">
            <section role="dialog" aria-modal="true" aria-label="Expanded Quick Note / 展开笔记"
              className={`flex max-h-[94vh] w-full max-w-[980px] flex-col overflow-hidden rounded-[22px] border border-white/70 shadow-2xl ${NOTE_BACKGROUND[editColor]}`}>
              <header className="flex shrink-0 items-center justify-between border-b border-line/50 px-6 py-4 sm:px-10">
                <div>
                  <p className="text-[10px] font-semibold tracking-[0.13em] text-ink-faint">QUICK NOTE · EXPANDED</p>
                  <p className="mt-1 text-sm text-ink-soft">{sortedSubtasks.find(s => s.id === note.subtask_id)?.title ?? q.unsorted}</p>
                </div>
                <button type="button" disabled={busy} onClick={close} className="rounded-lg p-2 text-ink-faint hover:bg-paper" aria-label={q.close}><X className="h-5 w-5" /></button>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-7 sm:px-14 sm:py-10">
                <input value={editTitle} onChange={event => setEditTitle(event.target.value)}
                  placeholder={q.titleOptional}
                  className="mx-auto block w-full max-w-[740px] bg-transparent text-2xl font-semibold text-ink outline-none placeholder:text-ink-faint/70 sm:text-3xl" />
                <div className="mt-6">
                  <QuickNotesRichTextField spacious value={editContent} contentJson={editJson} onChange={(text, json) => { setEditContent(text); setEditJson(json); }} />
                </div>
                <div className="mx-auto mt-5 flex max-w-[740px] items-center justify-between gap-3">
                  <ColorPicker value={editColor} onChange={setEditColor} />
                  <span className="text-xs text-ink-faint">{changed ? "Unsaved changes / 未保存" : "Saved / 已保存"}</span>
                </div>
              </div>
              <footer className="flex shrink-0 items-center justify-end gap-3 border-t border-line/50 px-6 py-4 sm:px-10">
                <button type="button" disabled={busy} onClick={close} className="rounded-xl px-4 py-2 text-sm text-ink-faint hover:bg-paper">{dictionary.common.cancel}</button>
                <button type="button" disabled={busy || !editContent.trim()} onClick={() => void saveEdit(note)}
                  className="inline-flex items-center gap-2 rounded-xl bg-sage-100 px-5 py-2 text-sm font-medium text-sage-700 hover:bg-sage-200 disabled:opacity-40">
                  <Save className="h-4 w-4" />{busy ? "Saving… / 保存中…" : dictionary.common.save}
                </button>
              </footer>
              {error && <p role="alert" className="px-7 pb-3 text-xs text-blush-500">{error}</p>}
            </section>
          </div>,
          document.body
        );
      })()}
    </aside>
  );
}

/* =========================================================
   Interactive section
========================================================= */

type NoteSectionProps = {
  title: string;
  stepLabel: string | null;
  subtaskId: string | null;
  notes: QuickNote[];
  subtasks: QuickNotesSubtask[];
  dragging: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;

  composerOpen: boolean;
  editingId: string | null;
  draftTitle: string;
  draftContent: string;
  draftJson: JSONContent;
  draftColor: QuickNoteColor;
  editTitle: string;
  editContent: string;
  editJson: JSONContent;
  editColor: QuickNoteColor;
  busy: boolean;
  deletingId: string | null;
  textareaRef: RefObject<HTMLTextAreaElement | null>;

  onOpenComposer: () => void;
  onCloseComposer: () => void;
  onDraftTitle: (value: string) => void;
  onDraftContent: (value: string) => void;
  onDraftJson: (value: JSONContent) => void;
  onDraftColor: (value: QuickNoteColor) => void;
  onAddNote: () => Promise<void>;
  onStartEdit: (note: QuickNote) => void;
  onExpand: (note: QuickNote) => void;
  onCancelEdit: () => void;
  onEditTitle: (value: string) => void;
  onEditContent: (value: string) => void;
  onEditJson: (value: JSONContent) => void;
  onEditColor: (value: QuickNoteColor) => void;
  onSaveEdit: (note: QuickNote) => Promise<void>;
  onDelete: (note: QuickNote) => Promise<void>;
  onMove: (note: QuickNote, destination: string | null) => Promise<void>;
};

function NoteSection({
  title,
  stepLabel,
  subtaskId,
  notes,
  subtasks,
  dragging,
  collapsed,
  onToggleCollapsed,
  composerOpen,
  editingId,
  draftTitle,
  draftContent,
  draftJson,
  draftColor,
  editTitle,
  editContent,
  editJson,
  editColor,
  busy,
  deletingId,
  textareaRef,
  onOpenComposer,
  onCloseComposer,
  onDraftTitle,
  onDraftContent,
  onDraftJson,
  onDraftColor,
  onAddNote,
  onStartEdit,
  onExpand,
  onCancelEdit,
  onEditTitle,
  onEditContent,
  onEditJson,
  onEditColor,
  onSaveEdit,
  onDelete,
  onMove,
}: NoteSectionProps) {
  const { dictionary } = useI18n();
  const q = dictionary.quickNotes;

  /* Header = 放到最前面。 */
  const {
    setNodeRef: setHeaderDropRef,
    isOver: isHeaderOver,
  } = useDroppable({
    id: sectionStartId(subtaskId),
    data: { type: "section-start", subtaskId },
  });

  /* 尾部 rail = 放到最后面。 */
  const {
    setNodeRef: setEndDropRef,
    isOver: isEndOver,
  } = useDroppable({
    id: sectionEndId(subtaskId),
    data: { type: "section-end", subtaskId },
  });

  return (
    <section
      className={`overflow-hidden rounded-2xl border transition ${
        dragging && (isHeaderOver || isEndOver)
          ? "border-sage-300 bg-sage-50/50 shadow-sm"
          : "border-line/70 bg-white/35"
      }`}
    >
      {/*
       * Section header 是真正可交互容器：
       * - 折叠 / 展开
       * - Add Note
       * - 拖 Note 到 header => 放到 section 顶部
       */}
      <div
        ref={setHeaderDropRef}
        className={`flex min-h-11 items-center gap-2 px-2.5 py-2 transition ${
          dragging && isHeaderOver ? "bg-sage-100/75" : "bg-white/45"
        }`}
      >
        <button
          type="button"
          onClick={onToggleCollapsed}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-faint transition hover:bg-white hover:text-ink-soft"
          aria-label={collapsed ? q.expandSection : q.collapseSection}
        >
          {collapsed ? (
            <ChevronRight className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>

        {stepLabel && (
          <span className="rounded-md bg-sage-50 px-1.5 py-0.5 text-[9px] font-semibold tabular-nums text-sage-700">
            {stepLabel}
          </span>
        )}

        <h3 className="min-w-0 flex-1 truncate text-xs font-medium text-ink-soft">
          {title}
        </h3>

        {dragging && isHeaderOver && (
          <span className="rounded-full bg-white/75 px-2 py-1 text-[9px] font-medium text-sage-700">
            {q.moveToTop}
          </span>
        )}

        <span className="rounded-full bg-black/[0.035] px-2 py-0.5 text-[9px] tabular-nums text-ink-faint">
          {notes.length}
        </span>

        <button
          type="button"
          onClick={onOpenComposer}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-faint transition hover:bg-sage-50 hover:text-sage-700"
          aria-label={q.addTo.replace("{title}", title)}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {!collapsed && (
        <div className="px-2.5 pb-2.5">
          {composerOpen && (
            <NoteComposer
              textareaRef={textareaRef}
              title={draftTitle}
              content={draftContent}
              contentJson={draftJson}
              color={draftColor}
              busy={busy}
              onTitle={onDraftTitle}
              onContent={onDraftContent}
              onContentJson={onDraftJson}
              onColor={onDraftColor}
              onSave={onAddNote}
              onCancel={onCloseComposer}
            />
          )}

          <SortableContext
            items={notes.map((note) => note.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="mt-2 space-y-2">
              {notes.map((note) => (
                <NoteCard
                  key={note.id}
                  note={note}
                  currentSubtaskId={subtaskId}
                  subtasks={subtasks}
                  editing={editingId === note.id}
                  editTitle={editTitle}
                  editContent={editContent}
                  editJson={editJson}
                  editColor={editColor}
                  busy={busy}
                  deleting={deletingId === note.id}
                  onStartEdit={onStartEdit}
                  onExpand={onExpand}
                  onCancelEdit={onCancelEdit}
                  onEditTitle={onEditTitle}
                  onEditContent={onEditContent}
                  onEditContentJson={onEditJson}
                  onEditColor={onEditColor}
                  onSaveEdit={onSaveEdit}
                  onDelete={onDelete}
                  onMove={onMove}
                />
              ))}
            </div>
          </SortableContext>

          {/*
           * Bottom drop rail：
           * 平时几乎不可见，拖动时才出现明确 drop affordance。
           */}
          <div
            ref={setEndDropRef}
            className={`mt-2 flex items-center justify-center rounded-xl border border-dashed transition-all ${
              dragging ? "h-10" : "h-1 border-transparent"
            } ${
              dragging && isEndOver
                ? "border-sage-400 bg-sage-50 text-sage-700"
                : dragging
                  ? "border-line/80 bg-white/20 text-ink-faint"
                  : ""
            }`}
          >
            {dragging && (
              <span className="text-[9px] font-medium">
                {isEndOver
                  ? q.dropAtEnd
                  : notes.length === 0
                    ? q.dropHere
                    : q.moveHere}
              </span>
            )}
          </div>
        </div>
      )}

      {/* 折叠状态仍然保留一个可放入的区域。 */}
      {collapsed && dragging && (
        <div
          ref={setEndDropRef}
          className={`mx-2.5 mb-2.5 flex h-8 items-center justify-center rounded-xl border border-dashed text-[9px] transition ${
            isEndOver
              ? "border-sage-400 bg-sage-50 text-sage-700"
              : "border-line/80 text-ink-faint"
          }`}
        >
          {q.dropIntoSection}
        </div>
      )}
    </section>
  );
}

/* =========================================================
   Composer
========================================================= */

function NoteComposer({
  textareaRef,
  title,
  content,
  contentJson,
  color,
  busy,
  onTitle,
  onContent,
  onContentJson,
  onColor,
  onSave,
  onCancel,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  title: string;
  content: string;
  contentJson: JSONContent;
  color: QuickNoteColor;
  busy: boolean;
  onTitle: (value: string) => void;
  onContent: (value: string) => void;
  onContentJson: (value: JSONContent) => void;
  onColor: (value: QuickNoteColor) => void;
  onSave: () => Promise<void>;
  onCancel: () => void;
}) {
  const { dictionary } = useI18n();
  const q = dictionary.quickNotes;
  const common = dictionary.common;

  return (
    <div className={`mt-2 rounded-2xl border border-line/80 p-3 shadow-sm ${NOTE_BACKGROUND[color]}`}>
      <input
        value={title}
        onChange={(event) => onTitle(event.target.value)}
        placeholder={q.titleOptional}
        className="w-full bg-transparent text-xs font-medium text-ink outline-none placeholder:text-ink-faint/75"
      />

      <QuickNotesRichTextField value={content} contentJson={contentJson} onChange={(text, json) => { onContent(text); onContentJson(json); }} placeholder={q.writeNote} />

      <div className="mt-3 flex items-center justify-between gap-3">
        <ColorPicker value={color} onChange={onColor} />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-2 py-1 text-[10px] text-ink-faint transition hover:bg-paper hover:text-ink-soft"
          >
            {common.cancel}
          </button>

          <button
            type="button"
            disabled={busy || !content.trim()}
            onClick={() => void onSave()}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-sage-100 px-2.5 text-[10px] font-medium text-sage-700 transition hover:bg-sage-300/60 disabled:opacity-40"
          >
            <Save className="h-3 w-3" />
            {common.save}
          </button>
        </div>
      </div>
    </div>
  );
}

/* =========================================================
   Sortable Note card

   新拖拽 UI：
   - 顶部独立 drag rail
   - 只有 GripVertical 可以真正拖动
   - Edit / Delete / Move 不抢 pointer event
   - 拖动中原卡片变淡，overlay 浮起
========================================================= */

function NoteCard({
  note,
  currentSubtaskId,
  subtasks,
  editing,
  editTitle,
  editContent,
  editJson,
  editColor,
  busy,
  deleting,
  onStartEdit,
  onExpand,
  onCancelEdit,
  onEditTitle,
  onEditContent,
  onEditContentJson,
  onEditColor,
  onSaveEdit,
  onDelete,
  onMove,
}: {
  note: QuickNote;
  currentSubtaskId: string | null;
  subtasks: QuickNotesSubtask[];
  editing: boolean;
  editTitle: string;
  editContent: string;
  editJson: JSONContent;
  editColor: QuickNoteColor;
  busy: boolean;
  deleting: boolean;
  onStartEdit: (note: QuickNote) => void;
  onExpand: (note: QuickNote) => void;
  onCancelEdit: () => void;
  onEditTitle: (value: string) => void;
  onEditContent: (value: string) => void;
  onEditContentJson: (value: JSONContent) => void;
  onEditColor: (value: QuickNoteColor) => void;
  onSaveEdit: (note: QuickNote) => Promise<void>;
  onDelete: (note: QuickNote) => Promise<void>;
  onMove: (note: QuickNote, destination: string | null) => Promise<void>;
}) {
  const { dictionary } = useI18n();
  const q = dictionary.quickNotes;
  const common = dictionary.common;

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: note.id,
    disabled: editing,
    data: {
      type: "quick-note",
      subtaskId: currentSubtaskId,
    },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 20 : undefined,
  };

  if (editing) {
    return (
      <div
        ref={setNodeRef}
        style={style}
        className={`rounded-2xl border border-line/80 p-3 shadow-sm ${NOTE_BACKGROUND[editColor]}`}
      >
        <input
          value={editTitle}
          onChange={(event) => onEditTitle(event.target.value)}
          placeholder={q.titleOptional}
          className="w-full bg-transparent text-xs font-medium text-ink outline-none placeholder:text-ink-faint/75"
        />

        <QuickNotesRichTextField value={editContent} contentJson={editJson} onChange={(text, json) => { onEditContent(text); onEditContentJson(json); }} />

        <div className="mt-3 flex items-center justify-between gap-3">
          <ColorPicker value={editColor} onChange={onEditColor} />

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancelEdit}
              className="rounded-lg px-2 py-1 text-[10px] text-ink-faint hover:bg-paper"
            >
              {common.cancel}
            </button>

            <button
              type="button"
              disabled={busy || !editContent.trim()}
              onClick={() => void onSaveEdit(note)}
              className="inline-flex items-center gap-1 rounded-lg bg-sage-100 px-2 py-1 text-[10px] font-medium text-sage-700 disabled:opacity-40"
            >
              <Save className="h-3 w-3" />
              {common.save}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <article
      ref={setNodeRef}
      style={style}
      className={`group relative overflow-hidden rounded-2xl border border-line/60 transition ${
        NOTE_BACKGROUND[note.color]
      } ${
        isDragging
          ? "scale-[0.985] opacity-20"
          : "hover:-translate-y-px hover:shadow-sm"
      }`}
    >
      {/* 顶部 drag rail：让用户一眼知道卡片可以移动。 */}
      <div className="flex h-7 items-center border-b border-black/[0.035] bg-white/25 px-2">
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="flex h-5 min-w-8 cursor-grab items-center justify-center rounded-md text-ink-faint/45 transition hover:bg-white/80 hover:text-sage-700 active:cursor-grabbing"
          aria-label={q.dragNote}
          title={q.dragNoteTitle}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>

        <span className="ml-1 text-[8px] font-medium uppercase tracking-[0.14em] text-ink-faint/55">
          {q.drag}
        </span>

        <div className="ml-auto flex items-center gap-0.5">
          <button type="button" onClick={() => onExpand(note)}
            title="Expand note / 展开笔记" aria-label="Expand note / 展开笔记"
            className="rounded-md p-1 text-ink-faint hover:bg-white/80 hover:text-sage-700">
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onStartEdit(note)}
            className="rounded-md p-1 text-ink-faint transition hover:bg-white/80 hover:text-ink-soft"
            aria-label={q.editNote}
          >
            <Pencil className="h-3 w-3" />
          </button>

          <button
            type="button"
            disabled={deleting}
            onClick={() => void onDelete(note)}
            className="rounded-md p-1 text-ink-faint transition hover:bg-white/80 hover:text-blush-500 disabled:opacity-40"
            aria-label={q.deleteNote}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      <div className="p-3.5 pt-3">
        <div className="flex items-start gap-2.5">
          <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sage-500/80" />

          <div className="min-w-0 flex-1">
            {note.title && (
              <p className="mb-1 text-xs font-medium text-ink">{note.title}</p>
            )}

            {note.content_json ? <RichTextReadOnly value={note.content_json} /> : <QuickNoteMarkdown content={note.content} />}
          </div>
        </div>

        <div className="mt-3 flex items-center justify-end border-t border-black/[0.04] pt-2">
          <select
            value={currentSubtaskId ?? UNSORTED_KEY}
            onChange={(event) => {
              const value = event.target.value;
              void onMove(note, value === UNSORTED_KEY ? null : value);
            }}
            className="max-w-[180px] truncate rounded-lg border border-line/60 bg-white/55 px-2 py-1 text-[9px] text-ink-faint outline-none transition hover:bg-white"
            aria-label={q.moveNote}
          >
            <option value={UNSORTED_KEY}>{q.moveToUnsorted}</option>

            {subtasks.map((subtask) => (
              <option key={subtask.id} value={subtask.id}>
                {q.moveTo.replace("{title}", subtask.title)}
              </option>
            ))}
          </select>
        </div>
      </div>
    </article>
  );
}

/* =========================================================
   Drag overlay
========================================================= */

function DragPreview({ note }: { note: QuickNote }) {
  const { dictionary } = useI18n();
  const q = dictionary.quickNotes;

  return (
    <div
      className={`w-[320px] max-w-[82vw] rotate-[1deg] overflow-hidden rounded-2xl border border-sage-300/80 shadow-[0_20px_50px_rgba(60,50,40,0.18)] ${
        NOTE_BACKGROUND[note.color]
      }`}
    >
      <div className="flex h-7 items-center border-b border-black/[0.035] bg-white/45 px-2 text-sage-700">
        <GripVertical className="h-3.5 w-3.5" />
        <span className="ml-1 text-[8px] font-semibold uppercase tracking-[0.14em]">
          {q.movingNote}
        </span>
      </div>

      <div className="flex items-start gap-2.5 p-3.5">
        <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sage-500/80" />

        <div className="min-w-0 flex-1">
          {note.title && (
            <p className="mb-1 truncate text-xs font-medium text-ink">
              {note.title}
            </p>
          )}

          <p className="line-clamp-3 whitespace-pre-wrap text-xs leading-5 text-ink-soft">
            {note.content}
          </p>
        </div>
      </div>
    </div>
  );
}

/* =========================================================
   Color picker
========================================================= */

function ColorPicker({
  value,
  onChange,
}: {
  value: QuickNoteColor;
  onChange: (value: QuickNoteColor) => void;
}) {
  const { dictionary } = useI18n();
  const q = dictionary.quickNotes;

  return (
    <div className="flex items-center gap-1.5" aria-label={q.noteColor}>
      {COLOR_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className={`h-5 w-5 rounded-full border transition ${
            option.dotClass
          } ${
            value === option.value
              ? "border-sage-700 ring-2 ring-sage-100"
              : "border-black/5 hover:scale-110"
          }`}
          title={q.colors[option.value]}
          aria-label={q.colors[option.value]}
        />
      ))}
    </div>
  );
}
