import { formatLocalIso } from "#lib/date-time.ts";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { forgetProcessState } from "./process-state.test-support";

const database = vi.hoisted(() => ({
  execute: vi.fn(),
  rows: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("./db", () => ({
  getDb: () => ({
    execute: database.execute,
    transaction: database.transaction,
    select: () => ({
      from: () => ({
        where: database.rows,
        innerJoin: () => ({ where: database.rows }),
      }),
    }),
  }),
}));

beforeAll(async () => {
  await import("./scheduler");
  await import("../../routes/healthcheck/ready/+server");
}, 60_000);

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  database.execute.mockReset().mockResolvedValue([]);
  database.rows.mockReset().mockResolvedValue([]);
  database.transaction.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllTimers();
  forgetProcessState("scheduler", "interval.scheduler.poll");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function start() {
  const { startScheduler } = await import("./scheduler");
  startScheduler();
  await vi.advanceTimersByTimeAsync(0);
}

describe("GET /healthcheck/ready", () => {
  it("日付境界でも成功・終了をホスト現地の時差付きで返す", async () => {
    const now = new Date("2026-01-01T16:05:06.789Z");
    vi.setSystemTime(now);
    await start();
    const { GET } = await import("../../routes/healthcheck/ready/+server");
    const { scheduler } = await (await GET()).json();
    for (const value of [
      scheduler.last_success_at,
      scheduler.last_finished_at,
    ]) {
      expect(value).toMatch(/[+-]\d{2}:\d{2}$/);
      expect(Date.parse(value)).toBe(now.getTime());
      expect(Number(value.slice(8, 10))).toBe(now.getDate());
      expect(Number(value.slice(11, 13))).toBe(now.getHours());
      expect(Number(value.slice(14, 16))).toBe(now.getMinutes());
    }
  });

  it("時間帯と重大度と予定IDで失敗を集約でき、例外の詳細は出力しない", async () => {
    const row = (id: number) => ({
      userId: 123,
      schedule: {
        id,
        rrule: "DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:FREQ=DAILY",
        created: new Date("2025-12-31T00:00:00Z"),
        last_fired: null,
      },
    });
    database.transaction.mockRejectedValue(new Error("模擬の秘密"));
    for (let i = 0; i < 3; i++) {
      database.rows
        .mockResolvedValueOnce([row(1), row(12)])
        .mockResolvedValueOnce([]);
    }
    await start();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(database.transaction).toHaveBeenCalledTimes(6);
    const calls = vi.mocked(console.error).mock.calls;
    expect(calls).toHaveLength(6);
    const lines = calls.map((args) => {
      expect(args).toHaveLength(1);
      expect(args[0]).not.toContain("模擬の秘密");
      return String(args[0]);
    });
    const selected = lines.filter((line) => {
      const timestamp = Date.parse(line.split(" ")[0]!);
      return (
        timestamp > Date.now() - 120_000 &&
        timestamp <= Date.now() &&
        line.includes(" ERROR operation=schedule id=1 [scheduler]")
      );
    });
    expect(selected).toHaveLength(2);
  });

  it("不健全な応答は状態ごとの確認先をnext_actionで返し、健全な応答は返さない", async () => {
    const { GET } = await import("../../routes/healthcheck/ready/+server");
    let body = await (await GET()).json();
    expect(body.scheduler.status).toBe("starting");
    expect(body.next_action).toContain("make logs-app");

    await start();
    body = await (await GET()).json();
    expect(body.status).toBe("ok");
    expect(body).not.toHaveProperty("next_action");

    database.execute.mockRejectedValueOnce(new Error("接続できません"));
    body = await (await GET()).json();
    expect(body.database).toBe("error");
    expect(body.next_action).toContain("make ps");

    vi.setSystemTime(new Date("2026-01-01T00:02:01Z"));
    body = await (await GET()).json();
    expect(body.scheduler.status).toBe("stale");
    expect(body.next_action).toContain("make restart-app");
  });

  it("起動直後は503、正常実行後は200となり、停滞後は503になる", async () => {
    const { GET } = await import("../../routes/healthcheck/ready/+server");
    let response = await GET();
    expect(response.status).toBe(503);
    expect((await response.json()).scheduler.status).toBe("starting");

    await start();
    response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      status: "ok",
      database: "ok",
      scheduler: {
        status: "ok",
        last_success_at: formatLocalIso(new Date("2026-01-01T00:00:00.000Z")),
        last_finished_at: formatLocalIso(new Date("2026-01-01T00:00:00.000Z")),
      },
    });

    vi.setSystemTime(new Date("2026-01-01T00:02:01Z"));
    response = await GET();
    expect(response.status).toBe(503);
    expect((await response.json()).scheduler.status).toBe("stale");
  });

  it("DB障害を503で返し、例外詳細を公開せず復旧後に200となる", async () => {
    await start();
    const { GET } = await import("../../routes/healthcheck/ready/+server");
    database.execute.mockRejectedValueOnce(new Error("秘密の接続情報"));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ database: "error" });
    expect((await GET()).status).toBe(200);
  });

  it("DBが応答しなくても時間切れで503を返す", async () => {
    await start();
    const { GET } = await import("../../routes/healthcheck/ready/+server");
    database.execute.mockImplementationOnce(() => new Promise(() => {}));
    const pending = GET();
    await vi.advanceTimersByTimeAsync(2000);
    const response = await pending;
    expect(response.status).toBe(503);
    expect((await response.json()).database).toBe("error");
  });

  it.each(["todo", "calories"])(
    "%sの定期処理に失敗しても次の周期で回復する",
    async (domain) => {
      if (domain === "calories") database.rows.mockResolvedValueOnce([]);
      database.rows.mockRejectedValueOnce(new Error("DB不通"));
      await start();
      const { GET } = await import("../../routes/healthcheck/ready/+server");
      let response = await GET();
      expect(response.status).toBe(503);
      expect((await response.json()).scheduler.status).toBe("error");

      await vi.advanceTimersByTimeAsync(60_000);
      response = await GET();
      expect(response.status).toBe(200);
      expect((await response.json()).scheduler.last_success_at).toBe(
        formatLocalIso(new Date("2026-01-01T00:01:00.000Z")),
      );
    },
  );

  it.each(["todo", "calories"])(
    "%sの個別予定が失敗した周期を成功と扱わず、修復後に回復する",
    async (domain) => {
      if (domain === "todo") {
        database.rows.mockResolvedValueOnce([
          {
            userId: 123,
            schedule: {
              id: 1,
              rrule: "DTSTART:INVALID\nRRULE:FREQ=DAILY",
              created: new Date("2025-12-31T00:00:00Z"),
              last_fired: null,
            },
          },
        ]);
      } else {
        database.rows
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            { id: 1, next_run_at: new Date("2025-12-31T00:00:00Z") },
          ]);
        database.transaction.mockRejectedValueOnce(new Error("記録に失敗"));
      }
      await start();
      const { GET } = await import("../../routes/healthcheck/ready/+server");
      const response = await GET();
      expect(response.status).toBe(503);
      expect((await response.json()).scheduler.status).toBe("error");
      await vi.advanceTimersByTimeAsync(60_000);
      expect((await GET()).status).toBe(200);
    },
  );
});
