import { describe, expect, it } from "vitest";
import { safeReturnTo } from "#lib/return-to.ts";

describe("returnToの検証", () => {
  it.each([
    ["/share/ingest?in_popup=1", "/share/ingest?in_popup=1"],
    [null, "/"],
    ["https://evil.example/", "/"],
    ["//evil.example/", "/"],
    ["/\\evil.example/", "/"],
    ["/\n/evil.example/", "/"],
    ["/\t/evil.example/", "/"],
    ["/\x7fevil.example/", "/"],
  ])("returnTo=%sは%sへ戻す", (value, expected) => {
    expect(safeReturnTo(value)).toBe(expected);
  });
});
