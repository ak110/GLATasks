import { TRPCClientError } from "@trpc/client";
import {
  HttpFailureError,
  trpc,
  type RouterInputs,
  type RouterOutputs,
} from "#lib/client/trpc.ts";
import type { CalorieRecordBase, TaskBase } from "#lib/schemas.ts";
import type { DraftSubmission } from "#lib/client/ui/drafts.svelte.ts";
import type { TaskListItem } from "#lib/types.ts";

export type CalorieRecordRow =
  RouterOutputs["calories"]["records"]["records"][number];
type SendFields = "requestId" | "base" | "overwrite";
type RecordView = Pick<CalorieRecordRow, "itemName" | "itemKcal">;

export type TaskSnapshot = TaskBase & Pick<TaskListItem, "status">;

export type OperationDraft =
  | {
      kind: "task.create";
      localId: number;
      afterId?: number;
      input: Omit<RouterInputs["tasks"]["create"], SendFields>;
      requestId?: string;
    }
  | {
      kind: "task.update";
      target: number;
      moveToTitle?: string;
      input: Omit<RouterInputs["tasks"]["update"], SendFields | "taskId">;
      base: TaskSnapshot;
    }
  | {
      kind: "record.create";
      afterId?: number;
      localId: number;
      input: Omit<RouterInputs["calories"]["createRecord"], SendFields>;
      requestId?: string;
      view: RecordView;
    }
  | {
      kind: "record.update";
      target: number;
      input: Omit<
        RouterInputs["calories"]["updateRecord"],
        SendFields | "recordId"
      >;
      base: CalorieRecordBase;
      view: RecordView;
    };

// pyfltr: allow-comment — `draft`は、送る元になった画面の書きかけ。応答の前に画面を閉じても、送信を引き継いだ時に消せるように一緒に保存する。
export type SubmittedOperation = OperationDraft & { draft?: DraftSubmission };

export type Operation = SubmittedOperation & {
  seq?: number;
  requestId: string;
  userId: number;
  createdAt: string;
  state: "sending" | "queued" | "failed";
  attempts: number;
  overwrite?: boolean;
  failure?: { conflict: boolean; message: string };
};
export type StoredOperation = Operation & { seq: number };

// pyfltr: allow-comment — 操作をサーバーへ送り、対象のIDを返す
// pyfltr: allow-comment — 後から送る時だけ、送信時刻の代わりに操作時刻を完了日時に使う。
export async function sendOperation(
  operation: Operation,
  target: number,
  late: boolean,
): Promise<number> {
  const { requestId, overwrite } = operation;
  switch (operation.kind) {
    case "task.create":
      return (await trpc.tasks.create.mutate({ ...operation.input, requestId }))
        .taskId;
    case "record.create":
      return (
        await trpc.calories.createRecord.mutate({
          ...operation.input,
          requestId,
        })
      ).recordId;
    case "task.update": {
      const { input, base, createdAt } = operation;
      await trpc.tasks.update.mutate({
        ...input,
        taskId: target,
        requestId,
        base,
        overwrite,
        ...(late && input.status === "completed" && { completed: createdAt }),
      });
      return target;
    }
    case "record.update":
      await trpc.calories.updateRecord.mutate({
        ...operation.input,
        recordId: target,
        requestId,
        base: operation.base,
        overwrite,
      });
      return target;
  }
}

export class SendTimeoutError extends Error {}

export type SendFailure = "retry" | "server" | "conflict" | "rejected";

// pyfltr: allow-comment — 送信の失敗を、後で送り直すか、利用者へ知らせるかに分ける
// pyfltr: allow-comment — サーバーのtRPCが返した拒否だけを確定した失敗とする。
// pyfltr: allow-comment — 通信エラー、中継の502など、応答の横取り、ログインの期限切れは`retry`とし、操作を残す。
export function classifySendError(error: unknown): SendFailure {
  if (error instanceof SendTimeoutError) return "retry";
  if (!(error instanceof TRPCClientError)) return "rejected";
  if (error.cause instanceof HttpFailureError)
    return error.cause.status === 500 ? "server" : "rejected";
  const data: unknown = error.data;
  if (typeof data !== "object" || data === null || !("code" in data))
    return "retry";
  switch (data.code) {
    case "UNAUTHORIZED":
    case "TIMEOUT":
    case "TOO_MANY_REQUESTS":
      return "retry";
    case "INTERNAL_SERVER_ERROR":
      return "server";
    case "CONFLICT":
      return "conflict";
    default:
      return "rejected";
  }
}

export function taskText(task: Pick<TaskListItem, "title" | "notes">): string {
  return task.notes ? `${task.title}\n\n${task.notes}` : task.title;
}

export function taskBase(task: TaskListItem): TaskSnapshot {
  return {
    text: taskText(task),
    status: task.status,
    tags: task.tags,
    kind: task.kind,
  };
}

export function recordBase(record: CalorieRecordRow): CalorieRecordBase {
  return {
    consumedAt: record.consumedAt,
    itemId: record.itemId,
    temporaryName: record.temporary ? record.itemName : null,
    quantity: record.quantity,
  };
}
