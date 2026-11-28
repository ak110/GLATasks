import { afterEach, describe, expect, it, vi } from "vitest";
import { notifyRequestStarted, waitForRequestStart } from "./request-start.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("waitForRequestStart", () => {
  it("次の要求の送出で解決する", async () => {
    vi.useFakeTimers();
    let started = false;
    const waiting = waitForRequestStart().then(() => {
      started = true;
    });
    await Promise.resolve();
    expect(started).toBe(false);
    notifyRequestStarted();
    await waiting;
    expect(started).toBe(true);
  });

  it("要求が送られなくても上限の時間で解決する", async () => {
    vi.useFakeTimers();
    const waiting = waitForRequestStart(100);
    vi.advanceTimersByTime(100);
    await expect(waiting).resolves.toBeUndefined();
  });
});
