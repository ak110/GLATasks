import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";

import type { TimerInfo } from "#lib/types.ts";
import TimerCard from "./TimerCard.svelte";

function makeTimer(overrides?: Partial<TimerInfo>): TimerInfo {
  return {
    id: 1,
    name: "テストタイマー",
    mode: "countdown",
    targetMinutes: null,
    baseSeconds: 1800,
    adjustMinutes: 10,
    running: false,
    expired: false,
    ephemeral: false,
    ringSeconds: 3,
    remainingSeconds: 1800,
    startedAt: null,
    runNumber: 0,
    startedHere: false,
    sortOrder: 1000,
    ...overrides,
  };
}

function makeDefaultProps(overrides?: Partial<TimerInfo>) {
  return {
    timer: makeTimer(overrides),
    onStart: vi.fn(),
    onPause: vi.fn(),
    onReset: vi.fn(),
    onAdjust: vi.fn(),
    onSetTime: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
  };
}

describe("TimerCard", () => {
  it("指定したタイマー名を表示する", () => {
    render(TimerCard, { props: makeDefaultProps({ name: "集中タイマー" }) });
    expect(screen.getByText("集中タイマー")).toBeInTheDocument();
  });

  it("停止中は開始とリセットを表示し、実行中は開始を隠す", async () => {
    const props = makeDefaultProps();
    const { rerender } = render(TimerCard, { props });
    expect(screen.getByTestId("timer-reset-btn")).toBeInTheDocument();
    expect(screen.getByTestId("timer-start-btn")).toBeInTheDocument();
    expect(screen.queryByTestId("timer-pause-btn")).not.toBeInTheDocument();

    await rerender({
      timer: {
        ...props.timer,
        running: true,
        startedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    expect(screen.getByTestId("timer-pause-btn")).toBeInTheDocument();
    expect(screen.queryByTestId("timer-start-btn")).not.toBeInTheDocument();
  });

  it("残り時間を押すとすぐ入力でき、Enterで1回だけ保存し、Escapeでは保存しない", async () => {
    const props = makeDefaultProps();
    render(TimerCard, { props });
    const open = async () => {
      await fireEvent.click(screen.getByRole("button", { name: "00:30:00" }));
      const input = screen.getByTestId("timer-time-input");
      expect(input).toHaveFocus();
      await fireEvent.input(input, { target: { value: "00:05:00" } });
      return input;
    };

    const canceled = await open();
    await fireEvent.keyDown(canceled, { key: "Escape" });
    expect(screen.getByRole("button", { name: "00:30:00" })).toHaveFocus();
    await fireEvent.blur(canceled);
    expect(props.onSetTime).not.toHaveBeenCalled();

    const saved = await open();
    await fireEvent.keyDown(saved, { key: "Enter" });
    expect(screen.getByRole("button", { name: "00:30:00" })).toHaveFocus();
    await fireEvent.blur(saved);
    expect(props.onSetTime).toHaveBeenCalledExactlyOnceWith(1, 300);
  });
});
