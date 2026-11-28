import { afterEach, describe, expect, it, vi } from "vitest";
import { notifyRequestStarted, waitForRequestStart } from "./request-start.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("waitForRequestStart", () => {
  it("指定した手続きを含む要求の送出で解決する", async () => {
    vi.useFakeTimers();
    let started = false;
    const waiting = waitForRequestStart("calories.createItem").then(() => {
      started = true;
    });
    await Promise.resolve();
    expect(started).toBe(false);
    notifyRequestStarted(
      "/api/trpc/calories.items,calories.createItem?batch=1",
    );
    await waiting;
    expect(started).toBe(true);
  });

  it("別の手続きの送出では解決しない", async () => {
    vi.useFakeTimers();
    let started = false;
    void waitForRequestStart("calories.createItem").then(() => {
      started = true;
    });
    notifyRequestStarted("/api/trpc/calories.items,calories.records?batch=1");
    await Promise.resolve();
    expect(started).toBe(false);
  });

  it("要求が送られなくても上限の時間で解決する", async () => {
    vi.useFakeTimers();
    const waiting = waitForRequestStart("calories.createItem", 100);
    vi.advanceTimersByTime(100);
    await expect(waiting).resolves.toBeUndefined();
  });
});
