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
  expect(rebaser.rebase(5, base, 10, input)).toEqual(base);
  rebaser.accept(5, base, input, 20);
  expect(rebaser.rebase(5, base, 10, input)).toEqual({ ...base, quantity: 2 });
  expect(rebaser.rebase(5, base, 30, input)).toEqual(base);
  expect(rebaser.rebase(6, base, 10, input)).toEqual(base);
  expect(rebaser.rebase(5, { ...base, quantity: 9 }, 10, input).quantity).toBe(
    9,
  );
});

it("先の保存中に開いた画面で片方だけ直した時は、もう片方を元に戻さない", () => {
  const rebaser = createRecordRebaser();
  const later = { ...input, consumedAt: "2026/01/01 10:00" };
  rebaser.accept(5, base, later, 20);
  expect(rebaser.rebase(5, base, 10, { ...later, quantity: 1 })).toEqual({
    ...base,
    consumedAt: "2026-01-01T01:00:00.000Z",
  });
  expect(rebaser.rebase(5, base, 10, input)).toEqual({ ...base, quantity: 2 });
});

it("有界網羅: 受け付け前後と編集対象の組み合わせで比較元を選ぶ", () => {
  let count = 0;
  for (const accepted of [false, true])
    for (const opened of [10, 30])
      for (const id of [5, 6])
        for (const time of [false, true])
          for (const quantity of [1, 3]) {
            const rebaser = createRecordRebaser();
            if (accepted)
              rebaser.accept(
                5,
                base,
                { ...input, consumedAt: "2026/01/01 10:00" },
                20,
              );
            const previous = accepted && id === 5 && opened === 10;
            expect(
              rebaser.rebase(id, base, opened, {
                ...input,
                quantity,
                consumedAt: time ? "2026/01/01 11:00" : input.consumedAt,
              }),
            ).toEqual({
              ...base,
              consumedAt:
                previous && time ? "2026-01-01T01:00:00.000Z" : base.consumedAt,
              quantity: previous && quantity === 3 ? 2 : 1,
            });
            count++;
          }
  expect(count).toBe(32);
  console.info("比較元: 受付2 × 開始2 × 対象2 × 日時2 × 数量2 =", count);
});
