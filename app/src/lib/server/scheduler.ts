import { logFailure } from "#lib/server/service-log.ts";
import { and, eq } from "drizzle-orm";
import { formatLocalIso } from "#lib/date-time.ts";

import { getDb } from "./db";
import { processInterval, processState } from "./process-state";
import { lists, schedules } from "./schema";
import { processCalorieAutoRecords } from "./calorie-scheduler";
import { parseTags } from "./api/common";
import { createTask } from "./api/tasks";
import { listOccurrences, parseScheduleRule } from "./schedule-rule";
import {
  notifyScheduleExecution,
  notifyCalorieExecution,
} from "./operations/scheduler";

const POLL_INTERVAL_MS = 60 * 1000;

const FILL_FORWARD_LIMIT = 30;

interface SchedulerState {
  started: boolean;
  processing: boolean;
  lastSuccessAt: Date | undefined;
  lastFinishedAt: Date | undefined;
  lastRunFailed: boolean;
}

const state = processState<SchedulerState>("scheduler", () => ({
  started: false,
  processing: false,
  lastSuccessAt: undefined,
  lastFinishedAt: undefined,
  lastRunFailed: false,
}));

const poll = processInterval("scheduler.poll", POLL_INTERVAL_MS, () => {
  void tick();
});

export function getSchedulerHealth(now = new Date()) {
  const { lastSuccessAt, lastFinishedAt, lastRunFailed } = state;
  let status: "ok" | "starting" | "error" | "stale";
  if (lastRunFailed) {
    status = "error";
  } else if (!lastSuccessAt) {
    status = "starting";
  } else {
    status =
      now.getTime() - lastSuccessAt.getTime() > POLL_INTERVAL_MS * 2
        ? "stale"
        : "ok";
  }
  return {
    status,
    last_success_at: lastSuccessAt ? formatLocalIso(lastSuccessAt) : null,
    last_finished_at: lastFinishedAt ? formatLocalIso(lastFinishedAt) : null,
  };
}

function collectDueRun(schedule: typeof schedules.$inferSelect, now: Date) {
  // pyfltr: allow-comment — 以前の画面は、月や日を空欄のまま保存できた。発火する日がない予定として扱い、定期処理の失敗にしない。
  if (/;BYMONTH(DAY)?=null(;|$)/.test(schedule.rrule)) return undefined;
  const rule = parseScheduleRule(schedule.rrule);
  if (!rule) throw new Error("unsupported recurrence rule");
  const occurrences = listOccurrences(
    rule,
    schedule.last_fired ?? schedule.created,
    now,
    schedule.last_fired === null,
  );
  const lastFired = occurrences.at(-1);
  if (!lastFired) return undefined;
  return {
    count: Math.min(occurrences.length, FILL_FORWARD_LIMIT),
    lastFired,
  };
}

export async function processSchedules(now: Date): Promise<boolean> {
  const db = getDb();
  const candidates = await db
    .select({ schedule: schedules, userId: lists.user_id })
    .from(schedules)
    .innerJoin(lists, eq(schedules.list_id, lists.id))
    .where(eq(schedules.enabled, 1));

  let succeeded = true;
  for (const { schedule: candidate, userId } of candidates) {
    try {
      if (!collectDueRun(candidate, now)) continue;

      const executed = await db.transaction(async (tx) => {
        // pyfltr: allow-comment — 候補を読んだ後に削除・無効化・変更された予定を古い内容で実行しないよう、行を確保して読み直す。
        // pyfltr: allow-comment — リストの削除・統合と同じく、予定よりリストを先にロックする。統合で別のリストへ移った予定は、次の走査で実行する。
        const [list] = await tx
          .select({ id: lists.id })
          .from(lists, { forceIndex: "PRIMARY" })
          .where(eq(lists.id, candidate.list_id))
          .for("update");
        if (!list) return false;
        const [schedule] = await tx
          .select()
          .from(schedules, { forceIndex: "PRIMARY" })
          .where(
            and(
              eq(schedules.id, candidate.id),
              eq(schedules.list_id, list.id),
              eq(schedules.enabled, 1),
            ),
          )
          .for("update");
        const run = schedule && collectDueRun(schedule, now);
        if (!run) return false;

        const tagList = parseTags(schedule.tags);
        for (let i = 0; i < run.count; i++) {
          await createTask(
            userId,
            schedule.list_id,
            schedule.title,
            tagList,
            "todo",
            tx,
          );
        }
        await tx
          .update(schedules)
          .set({ last_fired: run.lastFired, updated: now })
          .where(eq(schedules.id, schedule.id));
        return true;
      });

      if (executed) notifyScheduleExecution(userId);
    } catch {
      succeeded = false;
      logFailure("schedule", candidate.id);
    }
  }
  return succeeded;
}

async function tick(): Promise<void> {
  if (state.processing) return;
  state.processing = true;
  try {
    const now = new Date();
    const schedulesSucceeded = await processSchedules(now);
    const caloriesResult = await processCalorieAutoRecords(now);
    for (const userId of caloriesResult.userIds) {
      notifyCalorieExecution(userId);
    }
    state.lastRunFailed = !schedulesSucceeded || !caloriesResult.succeeded;
    if (!state.lastRunFailed) state.lastSuccessAt = new Date();
  } catch {
    state.lastRunFailed = true;
    logFailure("poll");
  } finally {
    state.lastFinishedAt = new Date();
    state.processing = false;
  }
}

export function startScheduler(): void {
  if (state.started) return;
  state.started = true;
  void tick();
  poll.start();
}

export function stopScheduler(): void {
  poll.stop();
  state.started = false;
}
