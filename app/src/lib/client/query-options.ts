import type { QueryClient } from "@tanstack/svelte-query";
import { TRPCClientError } from "@trpc/client";
import { trpc, type RouterInputs } from "#lib/client/trpc.ts";
import {
  mergeActiveTasks,
  writingTaskIds,
  type ActiveTasksCache,
} from "#lib/client/tasks/task-cache.ts";
import { collectTagCandidates } from "#lib/tag-sort.ts";
import { setServerOffset } from "#lib/client/timers/time-sync.ts";

type ShowType = RouterInputs["lists"]["list"];
export const queryKeys = {
  lists: ["lists"] as const,
  list: (showType: ShowType) => ["lists", showType] as const,
  activeTasks: ["activeTasks"] as const,
  tasks: ["tasks"] as const,
  archivedTasks: (listId: RouterInputs["tasks"]["list"]["listId"] | null) =>
    ["tasks", listId, "archived"] as const,
  search: ["search"] as const,
  searchResults: (
    query: RouterInputs["tasks"]["search"]["query"],
    showType: ShowType,
  ) => ["search", query, showType] as const,
  schedules: ["schedules"] as const,
  listSchedules: (listId: RouterInputs["schedules"]["list"]["listId"] | null) =>
    ["schedules", listId] as const,
  timers: ["timers"] as const,
  passkeys: ["passkeys"] as const,
  preferences: ["user-preferences"] as const,
  calories: ["calories"] as const,
  calorieItems: ["calories", "items"] as const,
  calorieAutoRecords: ["calories", "auto-records"] as const,
  calorieRecords: (input: RouterInputs["calories"]["records"]) =>
    ["calories", "records", input] as const,
  calorieSummary: ["calories", "summary"] as const,
  calorieSummaryAt: (
    tzOffset: NonNullable<
      RouterInputs["calories"]["summary"]["tzOffsetMinutes"]
    >,
  ) => ["calories", "summary", tzOffset] as const,
};

export const listsOptions = (showType: ShowType) => ({
  queryKey: queryKeys.list(showType),
  queryFn: () => trpc.lists.list.query(showType),
});
export const activeTasksOptions = (
  client: QueryClient,
  getArchiveListId: () => number | undefined = () => undefined,
  getRetainedIds?: () => ReadonlySet<number>,
) => ({
  queryKey: queryKeys.activeTasks,
  queryFn: async () => {
    const previous = client.getQueryData<ActiveTasksCache>(
      queryKeys.activeTasks,
    );
    const archiveListId = getArchiveListId() ?? previous?.archiveListId;
    const response = await trpc.tasks.listActive.query({
      since:
        archiveListId !== previous?.archiveListId
          ? undefined
          : previous?.serverTime,
      archiveListId,
    });
    const data = mergeActiveTasks(
      client.getQueryData<ActiveTasksCache>(queryKeys.activeTasks),
      response,
      writingTaskIds(),
      getRetainedIds?.(),
    );
    return archiveListId === undefined ? data : { ...data, archiveListId };
  },
  staleTime: Infinity,
});
export const activeTagCandidatesOptions = (listId: number | null) => ({
  queryKey: [...queryKeys.tasks, listId, "active", "tag-candidates"] as const,
  enabled: listId !== null,
  meta: { dismissToastOnDeactivate: true },
  queryFn: async () => {
    const result = await trpc.tasks.list.query({
      listId: listId!,
      showType: "active",
    });
    return result.status === 200 ? collectTagCandidates(result.data) : [];
  },
});
export const archiveTagCandidatesOptions = (listId: number | null) => ({
  queryKey: [...queryKeys.archivedTasks(listId), "tag-candidates"] as const,
  queryFn: () => trpc.tasks.archiveTagCandidates.query({ listId: listId! }),
});
export const archivedTasksOptions = (listId: number | null, page: number) => ({
  queryKey: [...queryKeys.archivedTasks(listId), page] as const,
  meta: { dismissToastOnDeactivate: true },
  queryFn: () => trpc.tasks.listPage.query({ listId: listId!, page }),
});
export const searchOptions = (
  query: string,
  showType: ShowType,
  selectedListId: number | null,
  page: number,
) => ({
  queryKey: [
    ...queryKeys.searchResults(query, showType),
    selectedListId,
    page,
  ] as const,
  meta: { dismissToastOnDeactivate: true },
  queryFn: () =>
    trpc.tasks.searchPage.query({ query, showType, selectedListId, page }),
});
export const currentTaskOptions = (taskId: number) => ({
  queryKey: [...queryKeys.tasks, "current", taskId] as const,
  queryFn: async () => {
    try {
      return await trpc.tasks.get.query({ taskId });
    } catch (error) {
      if (error instanceof TRPCClientError && error.data?.code === "NOT_FOUND")
        return null;
      throw error;
    }
  },
  staleTime: 0,
});
export const currentRecordOptions = (recordId: number) => ({
  queryKey: [...queryKeys.calories, "current-record", recordId] as const,
  queryFn: async () =>
    (await trpc.calories.allRecords.query()).find(
      ({ id }) => id === recordId,
    ) ?? null,
  staleTime: 0,
});
export const schedulesOptions = (
  listId: RouterInputs["schedules"]["list"]["listId"] | null,
) => ({
  queryKey: queryKeys.listSchedules(listId),
  queryFn: () => trpc.schedules.list.query({ listId: listId! }),
  enabled: listId !== null,
});
export const preferencesOptions = () => ({
  queryKey: queryKeys.preferences,
  queryFn: () => trpc.users.getPreferences.query(),
});
export const passkeysOptions = (userId: number | undefined) => ({
  queryKey: [...queryKeys.passkeys, userId] as const,
  queryFn: async () => (await trpc.security.list.query()).passkeys,
  refetchOnMount: "always" as const,
});
export const timersOptions = () => ({
  queryKey: queryKeys.timers,
  queryFn: async () => {
    const started = Date.now();
    const result = await trpc.timers.list.query();
    const received = Date.now();
    const serverTime = Date.parse(result.serverTime);
    // pyfltr: allow-comment — 往路が遅いと往復の中点はサーバー時計を進めすぎる。満了判定用に受信時点の時刻差の下限も残す。
    setServerOffset(
      serverTime - (started + received) / 2,
      serverTime - received,
    );
    return result;
  },
});
export const calorieItemsOptions = () => ({
  queryKey: queryKeys.calorieItems,
  queryFn: () => trpc.calories.items.query(),
});
export const calorieAutoRecordsOptions = () => ({
  queryKey: queryKeys.calorieAutoRecords,
  queryFn: () => trpc.calories.autoRecords.query(),
});
export const calorieRecordsOptions = (
  input: RouterInputs["calories"]["records"],
) => ({
  queryKey: queryKeys.calorieRecords(input),
  queryFn: () => trpc.calories.records.query(input),
});
export const calorieSummaryOptions = (
  tzOffset: NonNullable<RouterInputs["calories"]["summary"]["tzOffsetMinutes"]>,
) => ({
  queryKey: queryKeys.calorieSummaryAt(tzOffset),
  queryFn: () => trpc.calories.summary.query({ tzOffsetMinutes: tzOffset }),
});
