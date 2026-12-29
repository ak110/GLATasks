import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { ApiError } from "./api-errors";
import { extractErrorMessage } from "#lib/client/ui/extract-error-message.ts";

import { SSE_EVENTS } from "#lib/sse-events.ts";

vi.mock("#lib/server/api/tasks.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#lib/server/api/tasks.ts")>();
  return { ...actual, restoreTask: vi.fn().mockResolvedValue(undefined) };
});

vi.mock("#lib/server/api/attachments.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#lib/server/api/attachments.ts")>();
  return {
    ...actual,
    createAttachment: vi.fn().mockResolvedValue({ attachmentId: 1 }),
    deleteAttachment: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("#lib/server/api/calories-crud.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#lib/server/api/calories-crud.ts")>();
  return {
    ...actual,
    getCalorieItems: vi
      .fn<typeof actual.getCalorieItems>()
      .mockResolvedValue([]),
    createCalorieItem: vi.fn().mockResolvedValue(undefined),
    getCalorieRecords: vi
      .fn<typeof actual.getCalorieRecords>()
      .mockResolvedValue({
        records: [],
        windowOffset: 2,
        range: {
          start: new Date("2026-10-11T15:00:00.000Z"),
          endExclusive: new Date("2026-11-10T15:00:00.000Z"),
        },
      }),
  };
});

vi.mock("#lib/server/sse.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#lib/server/sse.ts")>();
  return {
    ...actual,
    sendEvent: vi.fn(),
  };
});

vi.mock("#lib/server/crypto.ts", () => ({
  encryptObject: vi
    .fn()
    .mockImplementation(async (data: unknown) => JSON.stringify(data)),
  decryptToString: vi.fn().mockImplementation(async (s: string) => s),
}));

const { appRouter } = await import("./trpc");
const { restoreTask } = await import("#lib/server/api/tasks.ts");
const { createAttachment, deleteAttachment } =
  await import("#lib/server/api/attachments.ts");
const { createCalorieItem, getCalorieRecords } =
  await import("#lib/server/api/calories-crud.ts");
const { sendEvent } = await import("#lib/server/sse.ts");
const { encryptObject } = await import("#lib/server/crypto.ts");

function makeCtx(userId: number, tabId: string | null) {
  return {
    userId,
    tabId,
  };
}

describe("tasks.restore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("復元成功時にだけ呼び出し元のタブを付けて通知する", async () => {
    const caller = appRouter.createCaller(makeCtx(42, "tab-1"));
    await expect(
      caller.tasks.restore({ listId: 5, taskId: 0 }),
    ).rejects.toThrow();
    expect(restoreTask).not.toHaveBeenCalled();
    vi.mocked(restoreTask).mockRejectedValueOnce(
      new ApiError("task_not_found"),
    );
    await expect(
      caller.tasks.restore({ listId: 5, taskId: 7 }),
    ).rejects.toThrow();
    expect(sendEvent).not.toHaveBeenCalled();
    await caller.tasks.restore({ listId: 5, taskId: 7 });
    expect(restoreTask).toHaveBeenLastCalledWith(42, 5, 7);
    expect(sendEvent).toHaveBeenCalledWith(
      42,
      SSE_EVENTS.tasksUpdated,
      "tab-1",
    );
  });
});

describe("attachmentsルーターのSSE通知", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(["!!!!", "QQ==Qg==", "Q==="])(
    "壊れた添付%sを保存も通知もせず拒否する",
    async (data) => {
      const caller = appRouter.createCaller(makeCtx(42, null));
      await expect(
        caller.attachments.create({
          taskId: 1,
          filename: "memo",
          mimeType: "text/plain",
          data,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(createAttachment).not.toHaveBeenCalled();
      expect(sendEvent).not.toHaveBeenCalled();
    },
  );
  it("createで対象userIdへtasksUpdatedイベントが送出される", async () => {
    const caller = appRouter.createCaller(makeCtx(42, "tab-1"));

    await caller.attachments.create({
      taskId: 1,
      filename: "memo.txt",
      mimeType: "text/plain",
      data: "aGVsbG8=",
    });

    expect(createAttachment).toHaveBeenCalledWith({
      userId: 42,
      taskId: 1,
      filename: "memo.txt",
      mimeType: "text/plain",
      data: "aGVsbG8=",
    });
    expect(sendEvent).toHaveBeenCalledWith(
      42,
      SSE_EVENTS.tasksUpdated,
      "tab-1",
    );
  });

  it("deleteで対象userIdへtasksUpdatedイベントが送出される", async () => {
    const caller = appRouter.createCaller(makeCtx(7, null));

    await caller.attachments.delete({ attachmentId: 5 });

    expect(deleteAttachment).toHaveBeenCalledWith({
      userId: 7,
      attachmentId: 5,
    });
    expect(sendEvent).toHaveBeenCalledWith(7, SSE_EVENTS.tasksUpdated, null);
  });
});

describe("withApiErrorsのエラーマッピング", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("attachment_too_largeがBAD_REQUESTへマッピングされる", async () => {
    vi.mocked(createAttachment).mockRejectedValueOnce(
      new ApiError("attachment_too_large"),
    );
    const caller = appRouter.createCaller(makeCtx(42, "tab-1"));

    const result = caller.attachments.create({
      taskId: 1,
      filename: "large.bin",
      mimeType: "application/octet-stream",
      data: "aGVsbG8=",
    });

    await expect(result).rejects.toThrow(
      "ファイルサイズが上限（10 MiB）を超えています。10 MiB以下のファイルを選んでください。",
    );
    await expect(result).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("未知の例外はログへ残し、内部の詳細を応答へ含めない", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.mocked(createAttachment).mockRejectedValueOnce(
        new Error("database private detail"),
      );
      const caller = appRouter.createCaller(makeCtx(42, null));
      await expect(
        caller.attachments.create({
          taskId: 1,
          filename: "memo",
          mimeType: "text/plain",
          data: "",
        }),
      ).rejects.toThrow("処理に失敗しました。時間をおいて再試行してください。");
      expect(log.mock.calls).toEqual([
        [expect.stringContaining(" ERROR operation=api ")],
      ]);
      expect(log.mock.calls[0][0]).not.toContain("database private detail");
    } finally {
      log.mockRestore();
    }
  });

  it("HTTPの入力不正は構造化した検証結果から表示文言を取得できる", async () => {
    const response = await fetchRequestHandler({
      endpoint: "/api/trpc",
      router: appRouter,
      createContext: () => makeCtx(42, null),
      req: new Request("http://localhost/api/trpc/tasks.create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listId: 1, text: "" }),
      }),
    });
    const body = await response.json();
    expect(response.status).toBe(400);
    const error = Object.assign(new Error(body.error.message), {
      data: body.error.data,
    });
    expect(extractErrorMessage(error)).toBe("タスク内容は必須です");
  });
});

describe("caloriesルーター", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("夏時間の終了をまたぐ期間を端末の日付で返す", async () => {
    const caller = appRouter.createCaller(makeCtx(42, null));
    vi.mocked(getCalorieRecords).mockResolvedValueOnce({
      records: [],
      windowOffset: 0,
      range: {
        start: new Date("2026-10-22T04:00Z"),
        endExclusive: new Date("2026-11-21T05:00Z"),
      },
    });
    const input = {
      windowOffset: 0,
      timeZone: "America/New_York",
      tzOffsetMinutes: -300,
    };
    await caller.calories.records(input);
    expect(getCalorieRecords).toHaveBeenCalledWith(42, input);
    expect(encryptObject).toHaveBeenCalledWith({
      records: [],
      windowOffset: 0,
      period: { startDate: "2026/10/22", endDate: "2026/11/20" },
    });
  });
  it("30日窓入力をAPIへ渡し、caloriesUpdatedを送出する", async () => {
    const caller = appRouter.createCaller(makeCtx(42, "tab-calorie"));

    await caller.calories.records({
      windowOffset: 2,
      tzOffsetMinutes: 540,
    });
    expect(encryptObject).toHaveBeenCalledExactlyOnceWith({
      records: [],
      windowOffset: 2,
      period: { startDate: "2026/10/12", endDate: "2026/11/10" },
    });
    await caller.calories.createItem({
      name: "食品",
      kcal: 100,
      note: "備考",
    });

    expect(getCalorieRecords).toHaveBeenCalledWith(42, {
      windowOffset: 2,
      tzOffsetMinutes: 540,
    });
    expect(createCalorieItem).toHaveBeenCalledWith(42, {
      name: "食品",
      kcal: 100,
      note: "備考",
    });
    expect(sendEvent).toHaveBeenCalledWith(
      42,
      SSE_EVENTS.caloriesUpdated,
      "tab-calorie",
    );
  });

  it("品目名衝突をBAD_REQUESTへ変換する", async () => {
    vi.mocked(createCalorieItem).mockRejectedValueOnce(
      new ApiError("calorie_item_name_conflict"),
    );
    const caller = appRouter.createCaller(makeCtx(42, null));

    const result = caller.calories.createItem({
      name: "食品",
      kcal: 100,
      note: "",
    });

    await expect(result).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(result).rejects.toThrow("同じ名前の品目が既にあります");
  });
});
