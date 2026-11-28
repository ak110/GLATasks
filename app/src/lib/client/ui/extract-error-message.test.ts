import { describe, expect, it } from "vitest";
import { extractErrorMessage } from "./extract-error-message.ts";

describe("extractErrorMessage", () => {
  it.each([
    ["fetchの失敗", new TypeError("Failed to fetch")],
    [
      "通信の失敗を原因に持つ例外",
      new Error("Failed to fetch", { cause: new TypeError("Failed to fetch") }),
    ],
  ])("%sは日本語の通信失敗の案内にする", (_, error) => {
    expect(extractErrorMessage(error)).toBe(
      "通信に失敗しました。反映されたかを確かめてから操作をやり直してください",
    );
  });

  it("サーバーが返した文はそのまま使う", () => {
    expect(extractErrorMessage(new Error("品目名が重複しています"))).toBe(
      "品目名が重複しています",
    );
  });
});
