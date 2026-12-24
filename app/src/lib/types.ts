import type { RouterOutputs } from "#lib/client/trpc.ts";

export { TAG_COLOR_KEYS } from "./schemas";
export type { TagColorKey, TagInfo, TaskKind } from "./schemas";

export type ListInfo = RouterOutputs["lists"]["list"][number];
export type GetTasksResult = RouterOutputs["tasks"]["list"];
export type TaskInfo = Extract<GetTasksResult, { status: 200 }>["data"][number];
export type AttachmentMeta = TaskInfo["attachments"][number];
export type SearchTaskResult = RouterOutputs["tasks"]["search"][number];
export type GetActiveTasksResult = RouterOutputs["tasks"]["listActive"];
export type TaskListItem = GetActiveTasksResult["tasks"][number] & {
  _key: number;
  // pyfltr: allow-comment — 仮の行だけが持つ、追加した時の内容と、その時に一覧にあった最大のID。
  _added?: { afterId: number; listId: number; title: string; notes: string };
};
export type TimersResult = RouterOutputs["timers"]["list"];
export type TimerInfo = TimersResult["timers"][number];
export type ScheduleInfo = RouterOutputs["schedules"]["list"][number];
