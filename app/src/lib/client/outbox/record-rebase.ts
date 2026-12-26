import { localMinuteToUtc } from "#lib/calorie-date.ts";
import type { CalorieRecordBase } from "#lib/schemas.ts";
import type { OperationDraft } from "./operations.ts";

type Input = Extract<OperationDraft, { kind: "record.update" }>["input"];

function content({ itemId, temporaryName, quantity }: CalorieRecordBase) {
  return { itemId, temporaryName, quantity };
}
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

function submitted(input: Input): CalorieRecordBase {
  return {
    consumedAt: localMinuteToUtc(
      input.consumedAt,
      input.tzOffsetMinutes,
    ).toISOString(),
    itemId: input.itemId ?? null,
    temporaryName: input.temporaryName ?? null,
    quantity: input.quantity,
  };
}

// pyfltr: allow-comment — 続けて行った変更の編集前の値を、先の変更の後の値へ直す
// pyfltr: allow-comment — 先の変更が一覧へ反映される前に開いた編集画面は、先の変更の前の値を持つ。
// pyfltr: allow-comment — そのまま送ると、サーバーが自分の先の変更を別の端末の変更と見なすためである。
// pyfltr: allow-comment — 先の変更が受け付けられ、かつ、その前に開いた編集だけを直す。
// pyfltr: allow-comment — 後から開いた編集は表示が最新なので、直すと別の端末の変更を見落とす。
export function createRecordRebaser() {
  const accepted = new Map<
    number,
    { at: number; before: CalorieRecordBase; after: CalorieRecordBase }
  >();
  return {
    rebase(
      recordId: number,
      base: CalorieRecordBase,
      openedAt: number,
      input: Input,
    ): CalorieRecordBase {
      const previous = accepted.get(recordId);
      if (!previous || openedAt > previous.at) return base;
      const { before, after } = previous;
      const next = submitted(input);
      // pyfltr: allow-comment — 今回触らなかった項目の基準まで進めると、古い表示値へ戻す変更になってしまう。
      return {
        consumedAt:
          base.consumedAt === before.consumedAt &&
          base.consumedAt.slice(0, 16) !== next.consumedAt.slice(0, 16)
            ? after.consumedAt
            : base.consumedAt,
        ...content(
          same(content(base), content(before)) &&
            !same(content(base), content(next))
            ? after
            : base,
        ),
      };
    },
    // pyfltr: allow-comment — 変更が送信済みか未送信として受け付けられ、一覧の取り直しも済んだ時に呼ぶ。
    accept(
      recordId: number,
      before: CalorieRecordBase,
      input: Input,
      at = Date.now(),
    ): void {
      accepted.set(recordId, {
        at,
        before,
        after: submitted(input),
      });
    },
  };
}
