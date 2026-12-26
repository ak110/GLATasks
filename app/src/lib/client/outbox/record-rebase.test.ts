import { expect, it } from "vitest";
import { createRecordRebaser } from "./record-rebase.ts";

const base = {
  consumedAt: "2026-01-01T00:00:00.000Z",
  itemId: 3,
  temporaryName: null,
  quantity: 1,
};
const input = {
  consumedAt: "2026/01/01 09:00",
  itemId: 3,
  quantity: 2,
  tzOffsetMinutes: 540,
};

it("先の変更が受け付けられる前に開いた編集だけ、編集前の値を先の変更の後の値へ直す", () => {
  const rebaser = createRecordRebaser();
  expect(rebaser.rebase(5, base, 10)).toEqual(base);
  rebaser.accept(5, base, input, 20);
  expect(rebaser.rebase(5, base, 10)).toEqual({ ...base, quantity: 2 });
  expect(rebaser.rebase(5, base, 30)).toEqual(base);
  expect(rebaser.rebase(6, base, 10)).toEqual(base);
  expect(rebaser.rebase(5, { ...base, quantity: 9 }, 10).quantity).toBe(9);
});
