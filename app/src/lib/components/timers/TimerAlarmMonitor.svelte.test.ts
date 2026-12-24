import { render, screen } from "@testing-library/svelte";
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
