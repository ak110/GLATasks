import { describe, expect, it } from "vitest";
import { createKeyedQueue } from "./keyed-queue.ts";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createKeyedQueue", () => {
  it("同じキーの処理は前の処理の完了を待ち、失敗しても次を実行する", async () => {
    const queue = createKeyedQueue();
    const order: string[] = [];
    const first = deferred();
    const a = queue(1, async () => {
      order.push("a:start");
      await first.promise;
      order.push("a:end");
    });
    const b = queue(1, () => {
      order.push("b");
    });
    await Promise.resolve();
    expect(order).toEqual(["a:start"]);
    first.reject(new Error("失敗"));
    await expect(a).rejects.toThrow("失敗");
    await b;
    expect(order).toEqual(["a:start", "b"]);
  });

  it("別のキーの処理は待たない", async () => {
    const queue = createKeyedQueue();
    const first = deferred();
    const order: string[] = [];
    void queue(1, () => first.promise);
    await queue(2, () => {
      order.push("other");
    });
    expect(order).toEqual(["other"]);
    first.resolve();
  });
});
