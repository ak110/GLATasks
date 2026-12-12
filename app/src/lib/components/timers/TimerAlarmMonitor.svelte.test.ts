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
        ringSeconds: 1,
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
vi.mock("#lib/client/timers/beep.ts", () => ({
  startLoopBeep: vi.fn(),
  stopLoopBeep: vi.fn(),
}));

it("満了確認で時刻差が縮んだら残り時間後に一度だけ通知する", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  setServerOffset(100);
  mocks.refetch.mockImplementation(async () => setServerOffset(0));
  try {
    const { unmount } = render(TimerAlarmMonitor);
    await vi.advanceTimersByTimeAsync(1900);
    expect(mocks.refetch).toHaveBeenCalledOnce();
    expect(mocks.stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(screen.getByText("作業 完了")).toBeInTheDocument();
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(mocks.refetch).toHaveBeenCalledTimes(2);
    unmount();
  } finally {
    setServerOffset(0);
    vi.useRealTimers();
  }
});
