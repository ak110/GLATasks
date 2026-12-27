import { describe, expect, it } from "vitest";
import { computeFallbackMenuPosition } from "./menu-position.ts";

describe("anchor positioning 非対応時のメニュー位置計算", () => {
  const viewport = { width: 400, height: 600 };

  it("下に収まる時はトリガーの下・右揃えで開く", () => {
    const pos = computeFallbackMenuPosition(
      { top: 100, bottom: 132, left: 340, right: 372, width: 32, height: 32 },
      { width: 140, height: 120 },
      viewport,
    );
    expect(pos).toEqual({ left: 232, top: 132 });
  });

  it("下端に収まらない時は上向きに開く", () => {
    const pos = computeFallbackMenuPosition(
      { top: 540, bottom: 572, left: 340, right: 372, width: 32, height: 32 },
      { width: 140, height: 120 },
      viewport,
    );
    expect(pos).toEqual({ left: 232, top: 420 });
  });

  it("左端や右端をはみ出す時は画面内に収める", () => {
    const nearLeft = computeFallbackMenuPosition(
      { top: 100, bottom: 132, left: 10, right: 42, width: 32, height: 32 },
      { width: 140, height: 120 },
      viewport,
    );
    expect(nearLeft.left).toBe(8);

    const nearRight = computeFallbackMenuPosition(
      { top: 100, bottom: 132, left: 380, right: 412, width: 32, height: 32 },
      { width: 140, height: 120 },
      viewport,
    );
    expect(nearRight.left).toBe(252);
  });
});
