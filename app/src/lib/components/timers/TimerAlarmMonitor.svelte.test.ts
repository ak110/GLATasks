import type { RouterOutputs } from "#lib/client/trpc.ts";
import { fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, expect, it, vi } from "vitest";
import { setServerOffset } from "#lib/client/timers/time-sync.ts";
import { QueryClient, onlineManager } from "@tanstack/svelte-query";
import { queryKeys } from "#lib/client/query-options.ts";
import TimerAlarmMonitor from "./TimerAlarmMonitor.test-fixture.svelte";

type TimerList = RouterOutputs["timers"]["list"];
const mocks = vi.hoisted(() => ({
  stop: vi
    .fn<() => Promise<RouterOutputs["timers"]["stop"]>>()
    .mockResolvedValue({ success: true }),
  list: vi.fn<() => Promise<TimerList>>(),
}));
const timer = {
  id: 1,
  name: "作業",
  mode: "countdown",
  targetMinutes: null,
  baseSeconds: 2,
  adjustMinutes: 1,
  ephemeral: false,
  sortOrder: 0,
  runNumber: 1,
  startedHere: false,
  startedAt: "2026-01-01T00:00:00.000Z",
  running: true,
  expired: false,
  remainingSeconds: 2,
  ringSeconds: 2,
} satisfies TimerList["timers"][number];
const expired = {
  ...timer,
  startedAt: null,
  running: false,
  expired: true,
  remainingSeconds: 0,
};

function open(timers: (typeof timer | typeof expired)[] = [timer]) {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: Infinity,
        retry: 1,
        retryDelay: 0,
        notifyOnChangeProps: "all",
      },
    },
  });
  const result = (): TimerList => ({
    timers,
    serverTime: new Date().toISOString(),
  });
  client.setQueryData(queryKeys.timers, result());
  mocks.list.mockImplementation(async () => result());
  const view = render(TimerAlarmMonitor, { client });
  return {
    client,
    unmount() {
      view.unmount();
      client.clear();
    },
  };
}

vi.mock("#lib/client/trpc.ts", () => ({
  trpc: {
    timers: { list: { query: mocks.list }, stop: { mutate: mocks.stop } },
  },
}));
vi.mock("#lib/client/sse/sse-subscribe.ts", () => ({
  subscribeOnMount: vi.fn(),
}));
vi.mock("#lib/client/ui/notification-layer.ts", () => ({
  notificationLayer: vi.fn(),
}));
beforeEach(() => {
  vi.clearAllMocks();
});
const silence = vi.fn(async () => undefined);
const sound = vi.fn();
class FakeAudioContext {
  currentTime = 0;
  destination = {};
  close = silence;
  createOscillator = () => ({
    frequency: { value: 0 },
    connect: vi.fn(),
    start: sound,
    stop: vi.fn(),
  });
  createGain = () => ({ gain: { value: 0 }, connect: vi.fn() });
}

it("満了確認で時刻差が縮んだら残り時間後に一度だけ通知し、設定した秒数だけ鳴らす", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  vi.stubGlobal("AudioContext", FakeAudioContext);
  setServerOffset(100);

  try {
    const { unmount } = open();
    await vi.advanceTimersByTimeAsync(1900);
    expect(mocks.list).toHaveBeenCalledOnce();
    expect(mocks.stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(screen.getByText("作業 完了")).toBeInTheDocument();
    expect(mocks.stop).toHaveBeenCalledExactlyOnceWith({
      timerId: 1,
      runNumber: 1,
      startedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(mocks.list.mock.calls.length).toBeGreaterThanOrEqual(2);
    await vi.dynamicImportSettled();
    expect(sound).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1999);
    expect(silence).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(silence).toHaveBeenCalledOnce();
    unmount();
  } finally {
    setServerOffset(0);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("実行中の一覧を受け取れなくてもこの画面で開始した満了だけを一度知らせる", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(timer.startedAt));
  vi.stubGlobal("AudioContext", FakeAudioContext);
  const notify = vi.fn();
  vi.stubGlobal(
    "Notification",
    class {
      static permission = "granted";
      constructor(title: string) {
        notify(title);
      }
    },
  );
  const stopped = { ...expired, expired: false, runNumber: 0 };
  const { client, unmount } = open([stopped]);
  try {
    const mine = { ...expired, startedHere: true };
    const list = [
      mine,
      { ...expired, id: 2, name: "前の画面" },
      { ...mine, id: 3, name: "リセット", expired: false },
    ];
    const receive = async (timers: typeof list) => {
      client.setQueryData(queryKeys.timers, {
        timers,
        serverTime: new Date().toISOString(),
      });
      await tick();
      await vi.dynamicImportSettled();
    };
    await vi.advanceTimersByTimeAsync(2000);
    await receive(list);
    expect(screen.getByRole("alert")).toHaveTextContent("作業 完了");
    await fireEvent.click(
      screen.getByRole("button", { name: "タイマー完了の通知を閉じる: 作業" }),
    );
    await receive([stopped]);
    await receive(list);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(notify).toHaveBeenCalledExactlyOnceWith("作業 完了");
    expect(sound).toHaveBeenCalledOnce();
    await receive([{ ...mine, runNumber: 2 }]);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(sound).toHaveBeenCalledTimes(2);
  } finally {
    unmount();
    await vi.dynamicImportSettled();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("タイマー一覧の後にファビコンの画像が届いても、満了済みのタイマーがあれば通知バッジを付ける", async () => {
  const images: { onload?: () => void }[] = [];
  vi.stubGlobal(
    "Image",
    class {
      onload?: () => void;
      constructor() {
        images.push(this);
      }
    },
  );
  const badge = "data:image/png;base64,badge";
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
  } as unknown as RenderingContext);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(badge);
  const link = document.createElement("link");
  link.rel = "icon";
  link.href = "/img/favicon-32.png";
  document.head.append(link);
  try {
    const { unmount } = open([expired]);
    expect(screen.queryByText("作業 完了")).not.toBeInTheDocument();
    await tick();
    expect(link.getAttribute("href")).toBe("/img/favicon-32.png");
    expect(images).toHaveLength(1);
    images[0]!.onload!();
    await tick();
    expect(link.getAttribute("href")).toBe(badge);
    unmount();
  } finally {
    link.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("2つのタイマーが満了したら、デスクトップ通知を互いに置き換えない別のタグで出す", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  const notify = vi.fn();
  vi.stubGlobal(
    "Notification",
    class {
      static permission = "granted";
      constructor(title: string, options: NotificationOptions) {
        notify(title, options.tag);
      }
    },
  );
  try {
    const { unmount } = open([
      timer,
      { ...timer, id: 2, name: "休憩", remainingSeconds: 3 },
    ]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(notify.mock.calls.map(([title]) => title)).toEqual([
      "作業 完了",
      "休憩 完了",
    ]);
    expect(new Set(notify.mock.calls.map(([, tag]) => tag)).size).toBe(2);
    unmount();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("満了確認が応答待ちでも通知し、同じ開始時刻の延長を止めずに予約し直す", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(timer.startedAt));
  vi.stubGlobal("AudioContext", FakeAudioContext);
  const { unmount } = open();
  try {
    const delayed = Promise.withResolvers<TimerList>();
    mocks.list.mockReturnValueOnce(delayed.promise);
    await vi.advanceTimersByTimeAsync(3001);
    expect(screen.getByRole("alert")).toHaveTextContent("作業 完了");
    expect(mocks.stop).not.toHaveBeenCalled();
    delayed.resolve({
      timers: [{ ...timer, remainingSeconds: 5 }],
      serverTime: new Date().toISOString(),
    });
    await vi.advanceTimersByTimeAsync(10);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mocks.stop).not.toHaveBeenCalled();
    mocks.list.mockImplementation(async (): Promise<TimerList> => ({
      timers: [expired],
      serverTime: new Date().toISOString(),
    }));
    mocks.stop.mockRejectedValueOnce(new Error("offline"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await vi.advanceTimersByTimeAsync(2000);
      expect(screen.getByRole("alert")).toHaveTextContent("作業 完了");
      expect(sound).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("停止"));
    } finally {
      warn.mockRestore();
    }
  } finally {
    unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it.each([false, true])(
  "通信断で満了後、時刻差が戻っても同じ満了を再通知しない（消去済み: %s）",
  async (dismiss) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(timer.startedAt));
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const notify = vi.fn();
    vi.stubGlobal(
      "Notification",
      class {
        static permission = "granted";
        constructor(title: string) {
          notify(title);
        }
      },
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const other = { ...timer, id: 2, remainingSeconds: 60 };
    const { client, unmount } = open([timer, other]);
    try {
      onlineManager.setOnline(false);
      await vi.advanceTimersByTimeAsync(1000);
      client.setQueryData(queryKeys.timers, {
        timers: [other, timer],
        serverTime: timer.startedAt,
      });
      await tick();
      await vi.advanceTimersByTimeAsync(1001);
      expect(screen.getByRole("alert")).toHaveTextContent("作業 完了");
      expect(sound).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalled();
      if (dismiss) await fireEvent.click(screen.getByRole("button"));
      setServerOffset(-500);
      await tick();
      mocks.list.mockImplementation(async (): Promise<TimerList> => ({
        timers: [expired],
        serverTime: new Date().toISOString(),
      }));
      onlineManager.setOnline(true);
      await vi.advanceTimersByTimeAsync(10);
      expect(client.getQueryData(queryKeys.timers)).toMatchObject({
        timers: [expired],
      });
      expect(sound).toHaveBeenCalledOnce();
      expect(notify).toHaveBeenCalledExactlyOnceWith("作業 完了");
      expect(screen.queryAllByRole("alert")).toHaveLength(dismiss ? 0 : 1);
      expect(mocks.stop).not.toHaveBeenCalled();
    } finally {
      onlineManager.setOnline(true);
      unmount();
      setServerOffset(0);
      warn.mockRestore();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);

it.each([
  ["満了", [expired], 1],
  ["改名後の満了", [{ ...expired, name: "休憩" }], 1],
  ["リセット", [{ ...expired, expired: false, remainingSeconds: 2 }], 0],
  ["削除", [], 0],
  ["再開始", [{ ...timer, startedAt: "2026-01-01T00:00:03.000Z" }], 0],
  ["他のタブで再開始した実行の満了", [{ ...expired, runNumber: 2 }], 0],
] as const)(
  "満了確認と再試行の失敗後に%sを受け取る",
  async (_, timers, count) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(timer.startedAt));
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const notify = vi.fn();
    vi.stubGlobal(
      "Notification",
      class {
        static permission = "granted";
        constructor(title: string) {
          notify(title);
        }
      },
    );
    const { client, unmount } = open();
    try {
      mocks.list.mockRejectedValue(new Error("offline"));
      await vi.advanceTimersByTimeAsync(2010);
      expect(mocks.list).toHaveBeenCalledTimes(2);
      expect(client.getQueryState(queryKeys.timers)?.status).toBe("error");
      setServerOffset(1);
      await tick();
      await vi.dynamicImportSettled();
      expect(sound).toHaveBeenCalledOnce();
      expect(notify).toHaveBeenCalledExactlyOnceWith("作業 完了");
      mocks.list.mockImplementation(async (): Promise<TimerList> => ({
        timers: [...timers],
        serverTime: new Date().toISOString(),
      }));
      await client.refetchQueries();
      await tick();
      await vi.dynamicImportSettled();
      expect(screen.queryAllByRole("alert")).toHaveLength(count);
      if (count) {
        const title = timers[0]!.name + " 完了";
        expect(screen.getByRole("alert")).toHaveTextContent(title);
      }
      await client.refetchQueries();
      await tick();
      await vi.dynamicImportSettled();
      expect(sound).toHaveBeenCalledOnce();
      expect(notify).toHaveBeenCalledOnce();
      expect(mocks.stop).not.toHaveBeenCalled();
    } finally {
      unmount();
      await vi.dynamicImportSettled();
      setServerOffset(0);
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);

it.each([false, true])(
  "OS通知を作れなくても2件とも表示して鳴らす（通信失敗: %s）",
  async (offline) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(timer.startedAt));
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal(
      "Notification",
      class {
        static permission = "granted";
        constructor() {
          throw new TypeError("unsupported");
        }
      },
    );
    const second = { id: 2, name: "休憩" };
    const { client, unmount } = open([timer, { ...timer, ...second }]);
    try {
      const result = (): TimerList => ({
        timers: [expired, { ...expired, ...second }],
        serverTime: new Date().toISOString(),
      });
      if (offline) {
        mocks.list.mockRejectedValue(new Error("offline"));
      } else mocks.list.mockImplementation(async () => result());
      await vi.advanceTimersByTimeAsync(2010);
      if (offline) {
        expect(client.getQueryState(queryKeys.timers)?.status).toBe("error");
        mocks.list.mockImplementation(async () => result());
        await client.refetchQueries();
      }
      await tick();
      await vi.dynamicImportSettled();
      expect(screen.getAllByRole("alert")).toHaveLength(2);
      for (const name of [timer.name, second.name]) {
        await fireEvent.click(
          screen.getByRole("button", {
            name: "タイマー完了の通知を閉じる: " + name,
          }),
        );
      }
      await client.refetchQueries();
      await tick();
      await vi.dynamicImportSettled();
      expect(screen.queryAllByRole("alert")).toHaveLength(0);
      expect(sound).toHaveBeenCalledTimes(2);
      expect(silence).toHaveBeenCalledTimes(2);
      expect(mocks.stop).toHaveBeenCalledTimes(offline ? 0 : 2);
    } finally {
      unmount();
      await vi.dynamicImportSettled();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);

function recordNotifications() {
  const notify = vi.fn();
  vi.stubGlobal(
    "Notification",
    class {
      static permission = "granted";
      constructor(title: string) {
        notify(title, Date.now() - Date.parse(timer.startedAt));
      }
    },
  );
  return notify;
}

it.each(["往路", "復路"])(
  "初回の一覧取得で%sに10秒かかっても、満了後に一度だけ通知する",
  async (direction) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(timer.startedAt));
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const notify = recordNotifications();
    const { client, unmount } = open([]);
    try {
      const running = { ...timer, remainingSeconds: 30 };
      const start = Date.now();
      mocks.list.mockImplementation(async (): Promise<TimerList> => {
        const requested = Date.now() - start;
        if (requested === 0 || requested === 25000) {
          await new Promise((resolve) =>
            setTimeout(resolve, requested === 0 ? 10000 : 2000),
          );
        }
        const now =
          direction === "復路" && requested === 0 ? start : Date.now();
        return {
          timers: [now - start < 30000 ? running : expired],
          serverTime: new Date(now).toISOString(),
        };
      });
      const first = client.refetchQueries();
      await vi.advanceTimersByTimeAsync(10000);
      await first;
      await vi.advanceTimersByTimeAsync(16000);
      const close = screen.queryByRole("button");
      if (close) await fireEvent.click(close);
      await vi.advanceTimersByTimeAsync(3999);
      expect.soft(notify).not.toHaveBeenCalled();
      expect.soft(sound).not.toHaveBeenCalled();
      expect.soft(mocks.stop).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(direction === "往路" ? 1 : 5001);
      expect.soft(screen.queryByRole("alert")).toBeInTheDocument();
      await client.refetchQueries();
      await tick();
      expect(notify).toHaveBeenCalledExactlyOnceWith(
        "作業 完了",
        direction === "往路" ? 30000 : expect.any(Number),
      );
    } finally {
      unmount();
      setServerOffset(0);
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);

it("復路で満了した可能性があれば受信後すぐに確認する", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(timer.startedAt));
  vi.stubGlobal("AudioContext", FakeAudioContext);
  const notify = recordNotifications();
  const { client, unmount } = open([]);
  try {
    const delayed = Promise.withResolvers<TimerList>();
    mocks.list
      .mockReturnValueOnce(delayed.promise)
      .mockImplementation(async (): Promise<TimerList> => ({
        timers: [expired],
        serverTime: new Date().toISOString(),
      }));
    const first = client.refetchQueries();
    await vi.advanceTimersByTimeAsync(10000);
    delayed.resolve({ timers: [timer], serverTime: timer.startedAt });
    await first;
    await vi.advanceTimersByTimeAsync(10);
    expect(notify).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert")).toHaveTextContent("作業 完了");
  } finally {
    unmount();
    setServerOffset(0);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it.each(["生成失敗", "未定義"])(
  "AudioContextの%sでも満了を画面とデスクトップに一度表示して停止を同期する",
  async (failure) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(timer.startedAt));
    vi.stubGlobal(
      "AudioContext",
      failure === "未定義"
        ? undefined
        : class {
            constructor() {
              throw new DOMException("limit", "NotSupportedError");
            }
          },
    );
    const notify = recordNotifications();
    const { client, unmount } = open();
    try {
      mocks.list.mockImplementation(async (): Promise<TimerList> => ({
        timers: [expired],
        serverTime: new Date().toISOString(),
      }));
      await vi.advanceTimersByTimeAsync(2010);
      expect.soft(mocks.stop).toHaveBeenCalledOnce();
      expect.soft(mocks.list).toHaveBeenCalledTimes(2);
      await client.refetchQueries();
      await tick();
      expect.soft(notify).toHaveBeenCalledExactlyOnceWith("作業 完了", 2000);
      expect(screen.getByRole("alert")).toHaveTextContent("作業 完了");
    } finally {
      unmount();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);
