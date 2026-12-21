type TauriCore = {
  invoke<T = unknown>(command: string, args?: Record<string, unknown>): Promise<T>;
};

declare global {
  interface Window {
    __TAURI__?: { core?: TauriCore };
  }
}

function tauriCore() {
  return typeof window === "undefined" ? undefined : window.__TAURI__?.core;
}

export function isTauriDesktop() {
  return Boolean(tauriCore());
}

export async function openDesktopFocusTimer(todoId: string) {
  const core = tauriCore();
  if (!core) return false;
  await core.invoke("open_focus_timer", { todoId });
  return true;
}

export async function openDesktopFocusWorkspace(todoId: string) {
  const core = tauriCore();
  if (!core) return false;
  await core.invoke("open_focus_workspace", { todoId });
  return true;
}

export async function openDesktopTaskPanel(kind: "subtasks" | "notes", todoId: string) {
  const core = tauriCore();
  if (!core) return false;
  await core.invoke(kind === "subtasks" ? "open_subtasks" : "open_quick_notes", { todoId });
  return true;
}

export function getDesktopWindowState() {
  return tauriCore()?.invoke<{ pinned: boolean }>("get_current_window_state");
}

export function setDesktopWindowPinned(pinned: boolean) {
  return tauriCore()?.invoke<{ pinned: boolean }>("set_current_window_pinned", { pinned });
}
