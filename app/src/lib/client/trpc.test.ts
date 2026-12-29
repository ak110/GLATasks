import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { MAX_TASK_TEXT_BYTES } from "#lib/schemas.ts";

const ENCRYPT_KEY = Buffer.from(
  Uint8Array.from({ length: 32 }, (_, index) => index + 1),
).toString("base64");

vi.mock("#lib/server/env.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#lib/server/env.ts")>();
  return { ...actual, getEncryptKey: () => ENCRYPT_KEY };
});

vi.mock("#lib/server/api/tasks.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#lib/server/api/tasks.ts")>();
  return {
    ...actual,
    restoreTask: vi.fn().mockResolvedValue(undefined),
    updateTaskFromBase: vi.fn().mockResolvedValue(undefined),
    reorderArchivePage: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("#lib/server/api/attachments.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#lib/server/api/attachments.ts")>();
  return {
    ...actual,
    createAttachment: vi.fn().mockResolvedValue({ attachmentId: 1 }),
  };
});

vi.mock("#lib/server/api/calories-crud.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#lib/server/api/calories-crud.ts")>();
  return {
    ...actual,
    createCalorieItem: vi.fn().mockResolvedValue(undefined),
  };
});

const summary = vi.hoisted(
  (): Awaited<ReturnType<typeof api.getCalorieSummary>> => ({
    goalKcal: 1615,
    periods: [],
    achievement: {
      days: [],
      streakDays: 0,
      latestAverageKcal: null,
      todayRemainingKcal: 1615,
      weeklyChangeKcal: null,
    },
  }),
);

vi.mock("#lib/server/api/calories-summary.ts", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("#lib/server/api/calories-summary.ts")
    >();
  return {
    ...actual,
    getCalorieSummary: vi
      .fn<typeof actual.getCalorieSummary>()
      .mockResolvedValue(summary),
  };
});

vi.mock("#lib/server/sse.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#lib/server/sse.ts")>();
  return { ...actual, sendEvent: vi.fn() };
});

const { appRouter } = await import("#lib/server/trpc.ts");
const api = {
  ...(await import("#lib/server/api/tasks.ts")),
  ...(await import("#lib/server/api/attachments.ts")),
  ...(await import("#lib/server/api/calories-crud.ts")),
  ...(await import("#lib/server/api/calories-summary.ts")),
};
const { decrypt } = await import("#lib/crypto.ts");
const { trpc, setEncryptKey, ResponseDecryptionError } =
  await import("#lib/client/trpc.ts");

const sent: { url: string; body: string | undefined }[] = [];

async function serve(
  url: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const requestUrl = new URL(String(url), "http://localhost");
  sent.push({
    url: requestUrl.toString(),
    body: init?.body as string | undefined,
  });
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    router: appRouter,
    createContext: () => ({ userId: 42, tabId: null }),
    req: new Request(requestUrl, init),
  });
}

const attachmentInput = {
  taskId: 1,
  filename: "memo.txt",
  mimeType: "text/plain",
  data: "aGVsbG8=",
};
const calorieInput = { name: "食品", kcal: 100, note: "備考" };

describe("tRPCクライアントの送信本文の暗号化", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sent.length = 0;
    vi.stubGlobal("fetch", serve);
    setEncryptKey(ENCRYPT_KEY);
  });

  it("アーカイブから戻したタスクの成功応答を復号できる", async () => {
    const result = await trpc.tasks.restore.mutate({ listId: 5, taskId: 7 });
    expect(result).toEqual({ success: true });
    expect(api.restoreTask).toHaveBeenCalledWith(42, 5, 7);
  });

  it("アーカイブのタスクを前のページへ移したときの成功応答を復号できる", async () => {
    const input = {
      listId: 5,
      page: 1,
      change: { kind: "previous" as const, taskId: 7 },
    };
    const result = await trpc.tasks.reorderArchivePage.mutate(input);
    expect(result).toEqual({ success: true });
    expect(api.reorderArchivePage).toHaveBeenCalledWith(42, input);
  });

  it("単一のmutationの入力を暗号化し、サーバーが元の入力へ復号する", async () => {
    const result = await trpc.attachments.create.mutate(attachmentInput);

    expect(result).toEqual({ success: true });
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0].body!);
    expect(Object.keys(body)).toEqual(["0"]);
    expect(Object.keys(body["0"])).toEqual(["encrypted"]);
    expect(JSON.parse(await decrypt(body["0"].encrypted, ENCRYPT_KEY))).toEqual(
      attachmentInput,
    );
    expect(sent[0].body).not.toContain("memo.txt");
    expect(api.createAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 42, ...attachmentInput }),
    );
  });

  it("同時に呼んだ複数のmutationを1つの要求へまとめ、各入力を暗号化する", async () => {
    const results = await Promise.all([
      trpc.attachments.create.mutate(attachmentInput),
      trpc.calories.createItem.mutate(calorieInput),
    ]);

    expect(results[0]).toEqual({ success: true });
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0].body!);
    expect(Object.keys(body)).toEqual(["0", "1"]);
    expect(JSON.parse(await decrypt(body["0"].encrypted, ENCRYPT_KEY))).toEqual(
      attachmentInput,
    );
    expect(JSON.parse(await decrypt(body["1"].encrypted, ENCRYPT_KEY))).toEqual(
      calorieInput,
    );
    expect(api.createCalorieItem).toHaveBeenCalledWith(42, calorieInput);
  });

  // docs/guide/getting-started.mdの「外部nginxの既定値（1MiB）では元のファイルで約575KiBを超える添付が413で失敗する」と、
  // pyfltr: allow-comment — 10MiBの添付上限が従来の32MiBの設定でも送れることを、実際の送信本文のUTF-8バイト数で裏付ける。
  // 10MiBの添付の暗号化とbase64変換は既定の5秒を超えうるため、時間上限を延ばす。
  it("添付の送信本文の大きさが、文書の目安と本文上限に一致する", async () => {
    const KiB = 1024;
    const MiB = 1024 * KiB;
    const sentBytes = async (fileBytes: number) => {
      sent.length = 0;
      await trpc.attachments.create.mutate({
        ...attachmentInput,
        data: Buffer.alloc(fileBytes, 0x61).toString("base64"),
      });
      return Buffer.byteLength(sent[0].body!, "utf8");
    };

    expect(await sentBytes(575 * KiB)).toBeLessThanOrEqual(MiB);
    expect(await sentBytes(576 * KiB)).toBeGreaterThan(MiB);
    expect(await sentBytes(10 * MiB)).toBeLessThan(32 * MiB);
  }, 60_000);

  it("上限のタスク本文を編集前の値と一緒に64MiB以内で送れる", async () => {
    const text = "a".repeat(MAX_TASK_TEXT_BYTES);
    await trpc.tasks.update.mutate({
      listId: 5,
      taskId: 7,
      text,
      base: {
        text: "b".repeat(MAX_TASK_TEXT_BYTES),
        status: "active",
        tags: [],
        kind: "normal",
      },
    });
    expect(api.updateTaskFromBase).toHaveBeenCalledOnce();
    expect(Buffer.byteLength(sent[0].body!, "utf8")).toBeLessThan(
      64 * 1024 * 1024,
    );
  }, 60_000);

  it("GETのqueryは入力をURLで送り、応答を復号する", async () => {
    const result = await trpc.calories.summary.query({ tzOffsetMinutes: 540 });

    expect(result).toEqual(summary);
    expect(sent[0].body).toBeUndefined();
    expect(sent[0].url).toContain("tzOffsetMinutes");
    expect(api.getCalorieSummary).toHaveBeenCalledWith(42, 540);
  });

  it("応答を復号できないqueryは失敗原因を型で区別できる", async () => {
    const wrongKey = Buffer.alloc(32).toString("base64");
    setEncryptKey(wrongKey);

    await expect(
      trpc.calories.summary.query({ tzOffsetMinutes: 540 }),
    ).rejects.toMatchObject({
      cause: expect.any(ResponseDecryptionError),
      message: expect.stringContaining(
        "ページを再読み込みして暗号鍵を取得し直してください",
      ),
    });
  });
});
