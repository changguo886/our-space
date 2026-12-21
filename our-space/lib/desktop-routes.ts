const todoRoute = /^\/desktop\/(focus-timer|focus-workspace|subtasks|quick-notes)\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function desktopReturnPath(path: unknown) {
  return typeof path === "string" && (path === "/desktop/task-list" || todoRoute.test(path)) ? path : null;
}
