import { describe, expect, it } from "vitest";

import { readCalorieWindow } from "#lib/client/calorie-window.ts";

describe("カロリー記録のURLの期間", () => {
  it.each([
    ["", 0],
    ["window=0", 0],
    ["window=1", 1],
    ["window=120", 120],
    ["window=121", 0],
    ["window=-1", 0],
    ["window=1.5", 0],
    ["window=1e2", 0],
    ["window=abc", 0],
    ["window=1&window=2", 0],
    ["window=99999999999999999999999999", 0],
  ])("%sを期間%sとして扱う", (query, expected) => {
    expect(readCalorieWindow(new URLSearchParams(query))).toBe(expected);
  });
});
