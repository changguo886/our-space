import { test } from "node:test";
import assert from "node:assert/strict";
import { desktopReturnPath } from "../lib/desktop-routes.ts";
import { isUnscheduled, taskEligibility } from "../lib/task-board-eligibility.ts";

const today = "2026-02-04";
const todo = { id: "task", status: "pending" };

test("unscheduled excludes valid dates and execution, including past dates", () => {
  assert.equal(isUnscheduled(todo, false), true);
  assert.equal(isUnscheduled({ ...todo, task_date: "2026-02-30" }, false), true);
  assert.equal(isUnscheduled({ ...todo, task_date: "2020-02-29" }, false), false);
  assert.equal(isUnscheduled({ ...todo, plan_start_date: today }, false), false);
  assert.equal(isUnscheduled({ ...todo, status: "completed" }, false), false);
  assert.equal(isUnscheduled(todo, true), false);
});

test("scheduled dates take precedence over a task date and projects can span today", () => {
  assert.deepEqual(taskEligibility({ ...todo, task_date: today }, today, undefined, [], ["2026-02-05"], 1),
    { today: false, upcoming: true, hasExecution: true });
  assert.equal(taskEligibility({
    ...todo, task_type: "project", plan_start_date: "2026-02-01", target_finish_date: "2026-02-08",
  }, today, undefined, [], [], 0).today, true);
});

test("the login return path accepts only known Desktop routes", () => {
  const focus = "/desktop/focus-timer/c090eb1b-ec95-4080-a28a-d4bb67f91b80";
  assert.equal(desktopReturnPath(focus), focus);
  assert.equal(desktopReturnPath("/desktop/task-list"), "/desktop/task-list");
  for (const url of ["//example.org", "/\\example.org", "/desktop/task-list?next=/other", "/desktop/focus-timer/not-an-id"]) {
    assert.equal(desktopReturnPath(url), null);
  }
});
