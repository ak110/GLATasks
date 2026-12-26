import { render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { expect, it, vi } from "vitest";
import { setServerOffset } from "#lib/client/timers/time-sync.ts";
import TimerAlarmMonitor from "./TimerAlarmMonitor.svelte";

const mocks = vi.hoisted(() => ({
  stop: vi.fn().mockResolvedValue(undefined),
  refetch: vi.fn(),
  data: {
    timers: [
      {
        id: 1,
        name: "作業",
        startedAt: "2026-01-01T00:00:00.000Z",
        running: true,
        expired: false,
        remainingSeconds: 2,
        ringSeconds: 2,
      },
    ],
  },
}));

vi.mock("@tanstack/svelte-query", () => ({
  createQuery: () => ({ data: mocks.data, dataUpdatedAt: Date.now() }),
  useQueryClient: () => ({
    getQueryData: () => mocks.data,
    refetchQueries: mocks.refetch,
    invalidateQueries: vi.fn(),
  }),
}));
vi.mock("#lib/client/trpc.ts", () => ({
  trpc: { timers: { stop: { mutate: mocks.stop } } },
}));
vi.mock("#lib/client/sse/sse-subscribe.ts", () => ({
  subscribeOnMount: vi.fn(),
}));
vi.mock("#lib/client/ui/notification-layer.ts", () => ({
  notificationLayer: vi.fn(),
}));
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
  mocks.refetch.mockImplementation(async () => setServerOffset(0));
  try {
    const { unmount } = render(TimerAlarmMonitor);
    await vi.advanceTimersByTimeAsync(1900);
    expect(mocks.refetch).toHaveBeenCalledOnce();
    expect(mocks.stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(screen.getByText("作業 完了")).toBeInTheDocument();
    expect(mocks.stop).toHaveBeenCalledExactlyOnceWith({
      timerId: 1,
      startedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(mocks.refetch).toHaveBeenCalledTimes(2);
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
  const timers = mocks.data.timers;
  mocks.data.timers = [{ ...timers[0]!, running: false, expired: true }];
  try {
    const { unmount } = render(TimerAlarmMonitor);
    await tick();
    expect(link.getAttribute("href")).toBe("/img/favicon-32.png");
    expect(images).toHaveLength(1);
    images[0]!.onload!();
    await tick();
    expect(link.getAttribute("href")).toBe(badge);
    unmount();
  } finally {
    mocks.data.timers = timers;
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
  mocks.refetch.mockResolvedValue(undefined);
  const timers = mocks.data.timers;
  mocks.data.timers = [
    timers[0]!,
    { ...timers[0]!, id: 2, name: "休憩", remainingSeconds: 3 },
  ];
  try {
    const { unmount } = render(TimerAlarmMonitor);
    await vi.advanceTimersByTimeAsync(3000);
    expect(notify.mock.calls.map(([title]) => title)).toEqual([
      "作業 完了",
      "休憩 完了",
    ]);
    expect(new Set(notify.mock.calls.map(([, tag]) => tag)).size).toBe(2);
    unmount();
  } finally {
    mocks.data.timers = timers;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
