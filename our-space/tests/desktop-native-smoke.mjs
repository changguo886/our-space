import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const todoId = "00000000-0000-4000-8000-000000000001";
const focus = "/desktop/focus-timer/" + todoId;
const hits = [];
const results = new Map();
const page = (test) => `<!doctype html><title>Desktop smoke fixture</title><script>
(async () => {
  const invoke = window.__TAURI__?.core.invoke;
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const rejects = async (command, args) => {
    try { await invoke(command, args); } catch { return true; }
    return false;
  };
  try {
    assert(invoke, "native IPC unavailable");
    ${test}
    await fetch("/__result?path=" + encodeURIComponent(location.pathname) + "&ok=1");
  } catch (error) {
    await fetch("/__result?path=" + encodeURIComponent(location.pathname) + "&error=" + encodeURIComponent(String(error)));
  }
})();
</script>`;

const server = createServer((request, response) => {
  const url = new URL(request.url, "http://localhost:3000");
  if (url.pathname === "/__result") {
    results.set(url.searchParams.get("path"), url.searchParams.get("error"));
    response.end();
    return;
  }
  hits.push([request.method, url.pathname]);
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  if (url.pathname === "/desktop/task-list") {
    response.setHeader("Set-Cookie", "desktopSmoke=1; Path=/; SameSite=Lax");
    response.end(page(`
      const old = await invoke("get_current_window_state");
      const pinned = await invoke("set_current_window_pinned", { pinned: !old.pinned });
      assert(pinned.pinned === !old.pinned, "task pin did not change");
      assert(await rejects("open_account"), "task list could invoke launcher-only command");
      assert(await rejects("open_focus_timer", { todoId: "invalid" }), "invalid task ID accepted");
      const args = { todoId: ${JSON.stringify(todoId)} };
      await Promise.all([invoke("open_focus_timer", args), invoke("open_focus_timer", args)]);
    `));
  } else if (url.pathname === focus) {
    response.end(page(`
      const state = await invoke("get_current_window_state");
      assert(state.pinned, "focus did not retain independent default pin");
      assert(document.cookie.includes("desktopSmoke=1"), "profile cookie not shared");
      assert(await rejects("open_task_list"), "focus could invoke launcher-only command");
      assert(await rejects("open_focus_timer", { todoId: ${JSON.stringify(todoId)} }), "focus could open a timer");
    `));
  } else {
    response.end("<!doctype html><title>Desktop smoke</title>");
  }
});

server.listen(3000);
await once(server, "listening");
const executable = resolve(process.argv[2] ?? "src-tauri/target/debug/app.exe");
const app = spawn(executable, { windowsHide: true, stdio: "inherit" });
try {
  for (let attempt = 0; attempt < 120 && results.size < 2 && app.exitCode === null; attempt++) {
    await delay(250);
  }
  assert.deepEqual([...results.entries()].sort(), [[focus, null], ["/desktop/task-list", null]].sort(),
    `Unexpected results. HTTP requests: ${JSON.stringify(hits)}`);
  assert.equal(hits.filter(([method, route]) => method === "GET" && route === focus).length, 1);
  console.log("Native smoke passed: distinct Task List and Focus windows, one timer on concurrent open, pin isolation, shared profile cookies and scoped IPC.");
} finally {
  if (app.exitCode === null) app.kill();
  server.closeAllConnections();
  server.close();
}
