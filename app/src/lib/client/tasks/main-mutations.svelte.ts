import { SvelteMap, SvelteDate } from "svelte/reactivity";
import { invalidateEventQueries } from "#lib/client/query-sync.ts";
import { SSE_EVENTS } from "#lib/sse-events.ts";
import { queryKeys } from "#lib/client/query-options.ts";
import { createMutation, type QueryClient } from "@tanstack/svelte-query";
import { trpc, type RouterInputs } from "#lib/client/trpc.ts";
import {
  rewindServerTime,
  trackTaskWrite,
  type ActiveTasksCache,
} from "#lib/client/tasks/task-cache.ts";
import { outbox } from "#lib/client/outbox/index.ts";
import type { OperationDraft } from "#lib/client/outbox/operations.ts";
import type { DraftSubmission } from "#lib/client/ui/drafts.svelte.ts";
import type { MainState } from "./main-state.svelte.ts";

type TaskCreateRequest = Pick<
  Extract<OperationDraft, { kind: "task.create" }>,
  "localId" | "afterId" | "input" | "requestId"
> & { queueable: boolean; draft: DraftSubmission };
type TaskUpdateRequest = Pick<
  Extract<OperationDraft, { kind: "task.update" }>,
  "input" | "base" | "moveToTitle"
> & { taskId: number; draft?: DraftSubmission };

export function createMainMutations(
  queryClient: QueryClient,
  state: MainState,
  resetActiveTasks: () => Promise<void>,
) {
  const refreshTasks = () =>
    invalidateEventQueries(queryClient, SSE_EVENTS.tasksUpdated);
  // pyfltr: allow-comment — リストの構成や状態の変更ではタスクの更新日時が変わらず、差分の取得に現れないため、全件を取り直す。
  const refreshAfterListChange = async () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.lists });
    await resetActiveTasks();
    await refreshTasks();
  };
  const restoreTaskMutation = createMutation(() => ({
    mutationFn: (input: RouterInputs["tasks"]["restore"]) =>
      trpc.tasks.restore.mutate(input),
    onSettled: refreshTasks,
  }));
  const reorderArchivePageMutation = createMutation(() => ({
    mutationFn: (input: RouterInputs["tasks"]["reorderArchivePage"]) =>
      trpc.tasks.reorderArchivePage.mutate(input),
    onSettled: refreshTasks,
  }));

  const createListMutation = createMutation(() => ({
    mutationFn: (title: RouterInputs["lists"]["create"]["title"]) =>
      trpc.lists.create.mutate({ title }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.lists });
      state.addListTitle = "";
    },
  }));

  const createTaskMutation = createMutation(() => ({
    networkMode: "always" as const,
    mutationFn: ({
      localId,
      afterId,
      input,
      queueable,
      draft,
      requestId,
    }: TaskCreateRequest) =>
      outbox.submit({
        kind: "task.create",
        localId,
        afterId,
        input,
        draft,
        ...(requestId && { requestId }),
        ...(queueable ? {} : { directOnly: true as const }),
      }),
  }));

  const updateTaskMutation = createMutation(() => ({
    networkMode: "always" as const,
    mutationFn: ({
      taskId,
      input,
      base,
      draft,
      moveToTitle,
    }: TaskUpdateRequest) =>
      outbox.submit({
        kind: "task.update",
        target: taskId,
        moveToTitle,
        input,
        base,
        draft,
      }),
    onError: () => {
      void refreshTasks();
    },
    onSuccess: ({ conflict }) => {
      if (conflict) void resetActiveTasks();
    },
  }));

  const deleteListMutation = createMutation(() => ({
    mutationFn: (listId: RouterInputs["lists"]["delete"]["listId"]) =>
      trpc.lists.delete.mutate({ listId }),
    onSuccess: refreshAfterListChange,
  }));

  const renameListMutation = createMutation(() => ({
    mutationFn: ({ listId, title }: RouterInputs["lists"]["rename"]) =>
      trpc.lists.rename.mutate({ listId, title }),
    onSuccess: refreshTasks,
  }));

  const archiveListMutation = createMutation(() => ({
    mutationFn: (listId: RouterInputs["lists"]["archive"]["listId"]) =>
      trpc.lists.archive.mutate({ listId }),
    onSuccess: refreshAfterListChange,
  }));

  const unarchiveListMutation = createMutation(() => ({
    mutationFn: (listId: RouterInputs["lists"]["unarchive"]["listId"]) =>
      trpc.lists.unarchive.mutate({ listId }),
    onSuccess: refreshAfterListChange,
  }));

  const clearListMutation = createMutation(() => ({
    mutationFn: (listId: RouterInputs["lists"]["clear"]["listId"]) =>
      trpc.lists.clear.mutate({ listId }),
    onSuccess: () => {
      void refreshTasks();
    },
  }));

  const mergeListMutation = createMutation(() => ({
    mutationFn: (input: RouterInputs["lists"]["merge"]) =>
      trpc.lists.merge.mutate(input),
    onSuccess: async () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.schedules });
      await refreshAfterListChange();
    },
  }));

  const reorderTasksMutation = createMutation(() => ({
    mutationFn: (input: RouterInputs["tasks"]["reorder"]) =>
      trackTaskWrite(input.taskIds, () => trpc.tasks.reorder.mutate(input)),
    onMutate: async (input: RouterInputs["tasks"]["reorder"]) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.activeTasks });
      const previousUpdated: string[] = [];
      const now = new SvelteDate().toISOString();
      const idxMap = new SvelteMap(input.taskIds.map((id, i) => [id, i]));
      const updatedAt = queryClient.getQueryState(
        queryKeys.activeTasks,
      )?.dataUpdatedAt;
      queryClient.setQueryData<ActiveTasksCache>(
        queryKeys.activeTasks,
        (old) => {
          if (!old) return old;
          return {
            ...old,
            tasks: old.tasks.map((task) => {
              const newOrder = idxMap.get(task.id);
              if (newOrder === undefined) return task;
              previousUpdated.push(task.updated);
              return {
                ...task,
                sortOrder: newOrder,
                updated: now,
              };
            }),
          };
        },
        { updatedAt },
      );
      return { previousUpdated };
    },
    onError: (_error, _input, context) => {
      const oldestUpdated = context?.previousUpdated.reduce<string | undefined>(
        (oldest, updated) =>
          oldest === undefined || updated < oldest ? updated : oldest,
        undefined,
      );
      if (oldestUpdated === undefined) return;
      queryClient.setQueryData<ActiveTasksCache>(queryKeys.activeTasks, (old) =>
        rewindServerTime(old, oldestUpdated),
      );
    },
    onSettled: async () => {
      await refreshTasks();
    },
  }));

  return {
    createListMutation,
    createTaskMutation,
    updateTaskMutation,
    deleteListMutation,
    renameListMutation,
    archiveListMutation,
    unarchiveListMutation,
    clearListMutation,
    mergeListMutation,
    reorderTasksMutation,
    restoreTaskMutation,
    reorderArchivePageMutation,
  };
}
