import {
  calculateWindow,
  createZonedClock,
  resolveTimeZone,
} from "#lib/zoned-clock.ts";
import { localMinuteToUtc, parseLocalDate } from "#lib/calorie-date.ts";
import { recordTotalKcal } from "#lib/calorie-summary.ts";
import {
  applyTaskCreate,
  applyTaskUpdate,
  hideUnconfirmedDuplicates,
} from "#lib/client/tasks/task-cache.ts";
import type { RouterOutputs } from "#lib/client/trpc.ts";
import { formatLocalMinute } from "#lib/date-time.ts";
import type { TaskListItem } from "#lib/types.ts";
import {
  recordBase,
  taskText,
  type CalorieRecordRow,
  type Operation,
} from "./operations.ts";
import type { OutboxEntry } from "./outbox.svelte.ts";

type Overlay<T> = { rows: T[]; unsentIds: Set<number> };

function visibleEntries(entries: readonly OutboxEntry[]): OutboxEntry[] {
  return entries.filter(({ operation }) => operation.state !== "failed");
}

// pyfltr: allow-comment — サーバーから得た一覧に、まだ反映されていない操作を順に重ねる。
export function overlayTasks(
  tasks: readonly TaskListItem[],
  entries: readonly OutboxEntry[],
  createdBy?: ReadonlyMap<number, number>,
): Overlay<TaskListItem> {
  const unsentIds = new Set<number>();
  const sentLocalIds = new Map<number, number>();
  let rows = [...tasks];
  for (const { operation, sentId } of visibleEntries(entries)) {
    let id: number;
    if (operation.kind === "task.create") {
      const { localId, afterId } = operation;
      id = sentId ?? localId;
      if (sentId !== undefined) sentLocalIds.set(localId, sentId);
      if (!rows.some((task) => task.id === id || task._key === localId))
        rows = applyTaskCreate(rows, operation.input, id, localId, afterId);
    } else if (operation.kind === "task.update") {
      id = sentLocalIds.get(operation.target) ?? operation.target;
      rows = applyTaskUpdate(rows, { ...operation.input, taskId: id });
    } else continue;
    if (sentId === undefined && operation.state === "queued") unsentIds.add(id);
  }
  const deduplicated = hideUnconfirmedDuplicates(rows, createdBy);
  return {
    rows: createdBy
      ? deduplicated.map((task) => {
          const key = createdBy.get(task.id);
          return key !== undefined && key !== task._key
            ? { ...task, _key: key }
            : task;
        })
      : deduplicated,
    unsentIds,
  };
}

type RecordOperation = Extract<
  Operation,
  { kind: "record.create" | "record.update" }
>;

function toRecordRow(
  { input, view }: RecordOperation,
  id: number,
): CalorieRecordRow {
  const temporaryName = input.temporaryName ?? null;
  return {
    id,
    itemId: input.itemId ?? null,
    itemName: view.itemName,
    itemKcal: view.itemKcal,
    consumedAt: localMinuteToUtc(
      input.consumedAt,
      input.tzOffsetMinutes,
    ).toISOString(),
    quantity: input.quantity,
    totalKcal: recordTotalKcal({
      temporaryName,
      itemKcal: view.itemKcal,
      quantity: input.quantity,
    }),
    temporary: temporaryName !== null,
  };
}

function periodRange(
  period: { startDate: string; endDate: string },
  zone: { tzOffsetMinutes: number; timeZone?: string },
) {
  const clock = createZonedClock(resolveTimeZone(zone));
  const end = parseLocalDate(period.endDate);
  const midnight = { hour: 0, minute: 0 };
  return {
    start: clock.toUtc(parseLocalDate(period.startDate), midnight),
    endExclusive: clock.toUtc({ ...end, day: end.day + 1 }, midnight),
  };
}

export function overlayRecords(
  records: readonly CalorieRecordRow[],
  entries: readonly OutboxEntry[],
  window: {
    offset: number;
    tzOffsetMinutes: number;
    timeZone?: string;
    now: Date;
    period?: { startDate: string; endDate: string };
  },
  createdBy: ReadonlyMap<number, number> = new Map(),
): Overlay<CalorieRecordRow & { _key?: number }> & {
  // pyfltr: allow-comment — 表示中の集計にまだ入っていない操作があるか。
  uncounted: boolean;
} {
  const unsentIds = new Set<number>();
  const { start, endExclusive } = window.period
    ? periodRange(window.period, window)
    : calculateWindow(window.offset, window, window.now);
  const sentLocalIds = new Map<number, number>();
  let changed = false;
  let uncounted = false;
  let rows = [...records];
  for (const { operation, sentId } of visibleEntries(entries)) {
    let id: number;
    if (operation.kind === "record.create") {
      id = sentId ?? operation.localId;
      if (sentId !== undefined) sentLocalIds.set(operation.localId, sentId);
      if (rows.some((record) => record.id === id)) continue;
    } else if (operation.kind === "record.update") {
      id = sentLocalIds.get(operation.target) ?? operation.target;
      rows = rows.filter((record) => record.id !== id);
    } else continue;
    changed = true;
    let arrived = false;
    const row = toRecordRow(operation, id);
    // pyfltr: allow-comment — 追加の応答より早く届いた一覧では、追加時より新しく、同じ内容の1件だけを仮の行で示す。
    if (
      operation.kind === "record.create" &&
      sentId === undefined &&
      operation.afterId !== undefined
    ) {
      const afterId = operation.afterId;
      const content = JSON.stringify(recordBase(row));
      const index = rows.findIndex(
        (candidate) =>
          candidate.id > afterId &&
          !createdBy.has(candidate.id) &&
          JSON.stringify(recordBase(candidate)) === content,
      );
      arrived = index >= 0;
      if (arrived) rows.splice(index, 1);
    }
    const consumedAt = new Date(row.consumedAt);
    if (
      consumedAt >= start &&
      (window.offset === 0 || consumedAt < endExclusive)
    )
      rows.push(row);
    if (sentId === undefined) {
      unsentIds.add(id);
      if (!arrived) uncounted = true;
    }
  }
  if (changed) {
    // pyfltr: allow-comment — 仮のIDは負の値で、新しいほど小さい。送信の前後で行の位置を変えないよう、確定IDより新しいものとして並べる。
    const newerFirst = (a: number, b: number) =>
      a < 0 === b < 0 ? Math.abs(b) - Math.abs(a) : a - b;
    rows.sort(
      (a, b) =>
        Date.parse(b.consumedAt) - Date.parse(a.consumedAt) ||
        newerFirst(a.id, b.id),
    );
  }
  return {
    rows: rows.map((row) => {
      const key = createdBy.get(row.id);
      return key === undefined ? row : { ...row, _key: key };
    }),
    unsentIds,
    uncounted,
  };
}

const CURRENT_STATUS_LABELS = {
  active: "未着手",
  running: "実行中",
  completed: "完了",
  archived: "アーカイブ済み",
} as const;

export function describeTask(
  task: Omit<RouterOutputs["tasks"]["get"], "id" | "attachments">,
): string {
  const details = [
    `リスト: ${task.listTitle}`,
    CURRENT_STATUS_LABELS[task.status],
    ...(task.kind === "todo" ? ["TODO"] : []),
    ...(task.tags.length > 0
      ? [`タグ: ${task.tags.map(({ name }) => name).join("、")}`]
      : []),
  ];
  return `${taskText(task)}\n（${details.join("、")}）`;
}

function recordLine(
  consumedAt: string,
  name: string,
  quantity: number,
  temporary: boolean,
): string {
  return `${consumedAt} ${name} ${quantity}${temporary ? " kcal" : "個"}`;
}

export function describeRecord(record: CalorieRecordRow): string {
  return recordLine(
    formatLocalMinute(record.consumedAt),
    record.itemName,
    record.quantity,
    record.temporary,
  );
}

const STATUS_LABELS = {
  active: "未着手に戻す",
  running: "実行中にする",
  completed: "完了にする",
  archived: "アーカイブする",
} as const;

// pyfltr: allow-comment — 送れなかった操作の内容を、利用者が見分けて書き写せる文にする。
export function describeOperation(
  operation: Operation,
  dependents: readonly Operation[] = [],
): string {
  if (
    operation.kind === "record.create" ||
    operation.kind === "record.update"
  ) {
    const last = dependents.at(-1) ?? operation;
    if (last.kind !== "record.create" && last.kind !== "record.update")
      return "";
    return recordLine(
      last.input.consumedAt,
      last.view.itemName,
      last.input.quantity,
      last.input.temporaryName !== undefined,
    );
  }
  const steps = [operation, ...dependents];
  const text = steps.reduce<string>(
    (current, step) =>
      step.kind === "task.create" || step.kind === "task.update"
        ? (step.input.text ?? current)
        : current,
    operation.kind === "task.update" ? operation.base.text : "",
  );
  const changes = steps.flatMap((step) => {
    if (step.kind !== "task.update") return [];
    const { status, moveTo, tags, kind, listId } = step.input;
    const { base } = step;
    return [
      ...(status !== undefined && status !== base.status
        ? [STATUS_LABELS[status]]
        : []),
      ...(moveTo !== undefined && moveTo !== listId
        ? [`移動先: ${step.moveToTitle || moveTo}`]
        : []),
      ...(tags !== undefined &&
      JSON.stringify(tags) !== JSON.stringify(base.tags)
        ? [`タグ: ${tags.map(({ name }) => name).join("、") || "なし"}`]
        : []),
      ...(kind !== undefined && kind !== base.kind
        ? [kind === "todo" ? "TODOにする" : "TODOを外す"]
        : []),
    ];
  });
  return changes.length > 0 ? `${text}\n（${changes.join("、")}）` : text;
}
