import { flushSync } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDraft,
  dropDraft,
  moveDraft,
  recoverMovedDrafts,
  setDraftUser,
  settleDraft,
  settleAdoptedDraft,
  submitDraft,
} from "./drafts.svelte.ts";
import { getToasts } from "./toast-store.svelte.ts";
import { isUserBusy, saveRecoveryDrafts } from "./user-busy.ts";

describe("書きかけの保存", () => {
  const cleanups: (() => void)[] = [];
  beforeEach(() => {
    localStorage.clear();
    setDraftUser(1);
  });
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.unstubAllGlobals();
    setDraftUser(undefined);
    localStorage.clear();
  });

  function openForm(key: string, initial: string, volatile = false) {
    let text = $state("");
    let draft!: ReturnType<typeof createDraft<{ text: string }>>;
    const cleanup = $effect.root(() => {
      draft = createDraft({
        key: () => key,
        read: () => ({ text }),
        apply: (value) => (text = value.text),
        volatile: () => volatile,
      });
    });
    cleanups.push(cleanup);
    draft.open({ text: initial }, "edit");
    flushSync();
    return {
      draft,
      cleanup,
      get text() {
        return text;
      },
      write(value: string) {
        text = value;
        flushSync();
      },
    };
  }

  it("有界網羅: ID確定、画面の開き直し、送信結果と追記の全組み合わせで入力を守る", async () => {
    let count = 0;
    for (const kind of ["task", "record"])
      for (const move of ["送信前", "応答前", "応答後"])
        for (const reopen of [false, true])
          for (const saved of [false, true])
            for (const append of [false, true]) {
              const from = `${kind}:edit:-${++count}`;
              const to = `${kind}:edit:${count}`;
              let form = openForm(from, "元");
              form.write("送信");
              if (move === "送信前") moveDraft(from, to);
              const pending = Promise.withResolvers<boolean>();
              const send = vi.fn(() => pending.promise);
              const result = submitDraft(form.draft.submission(), send);
              if (move === "応答前") moveDraft(from, to);
              if (reopen) {
                form.cleanup();
                form = openForm(move === "応答後" ? from : to, "元");
              }
              expect(form.draft.sending).toBe(true);
              expect(form.text).toBe("送信");
              const duplicate = vi.fn(async () => true);
              expect(
                await submitDraft(form.draft.submission(), duplicate),
              ).toBe(false);
              expect(duplicate).not.toHaveBeenCalled();
              if (append) form.write("追記");
              pending.resolve(saved);
              expect(await result).toBe(saved);
              if (move === "応答後") moveDraft(from, to);
              flushSync();
              expect(form.draft.sending).toBe(false);
              form.cleanup();
              const restored = openForm(to, saved ? "送信" : "元");
              expect(restored.draft.offered).toBe(append || !saved);
              if (restored.draft.offered) restored.draft.restore();
              expect(restored.draft.conflict).toBeUndefined();
              expect(restored.text).toBe(append ? "追記" : "送信");
              restored.cleanup();
            }
    expect(count).toBe(48);
    console.info(
      "下書き: 種類2 × ID確定3 × 開き直し2 × 成否2 × 追記2 =",
      count,
    );
  });

  it("送信が済んだ操作を引き継いでも、同じ内容の新しい入力を残す", async () => {
    const form = openForm("a", "");
    form.draft.open({ text: "" }, "add");
    form.write("追加");
    const submission = form.draft.submission();
    await submitDraft(submission, async () => true);
    flushSync();
    expect(form.text).toBe("");
    form.write("追加");
    settleAdoptedDraft(submission);
    flushSync();
    expect(form.text).toBe("追加");
    expect(localStorage).toHaveLength(1);
    settleAdoptedDraft(form.draft.submission());
    flushSync();
    expect(form.text).toBe("");
    expect(localStorage).toHaveLength(0);
  });

  it("応答待ちの間に書き足した分は、送信した内容からの変更として残す", () => {
    const form = openForm("a", "元");
    form.write("送信");
    const submission = form.draft.submission();
    form.write("送信の続き");
    settleDraft(submission);
    flushSync();
    expect(form.text).toBe("送信の続き");
    form.cleanup();

    const reopened = openForm("a", "送信");
    expect(reopened.text).toBe("送信");
    reopened.draft.restore();
    expect(reopened.draft.conflict).toBeUndefined();
    expect(reopened.text).toBe("送信の続き");
  });

  it("応答待ちの間に開いた別の項目の書きかけに触れない", () => {
    const first = openForm("a", "元");
    first.write("送信");
    const submission = first.draft.submission();
    first.cleanup();
    const second = openForm("b", "元");
    second.write("送信");
    settleDraft(submission);
    flushSync();
    expect(second.text).toBe("送信");
    expect(Object.keys(localStorage)).toEqual(["glatasks:draft:1:b"]);
  });

  it("応答待ちの間に開き直した同じ項目は、成功すると未保存の変更でなくなる", () => {
    const first = openForm("a", "元");
    first.write("送信");
    const submission = first.draft.submission();
    first.cleanup();
    const reopened = openForm("a", "元");
    expect(reopened.draft.offered).toBe(true);
    settleDraft(submission);
    flushSync();
    expect(reopened.draft.offered).toBe(false);
    expect(reopened.text).toBe("送信");
    expect(reopened.draft.dirty).toBe(false);
    expect(localStorage).toHaveLength(0);
  });

  it("選択を待つ間に送信が成功したら、送信した内容を表示する", () => {
    const first = openForm("a", "元");
    first.write("送信");
    const submission = first.draft.submission();
    first.cleanup();
    const reopened = openForm("a", "別の端末の変更");
    expect(reopened.draft.conflict).toBeUndefined();
    reopened.draft.restore();
    flushSync();
    expect(reopened.draft.conflict).toBeDefined();
    settleDraft(submission);
    flushSync();
    expect(reopened.draft.conflict).toBeUndefined();
    expect(reopened.text).toBe("送信");
    expect(localStorage).toHaveLength(0);
  });

  it("選ばずに閉じた書きかけは残り、破棄した送信は同じ内容の時だけ消す", () => {
    const first = openForm("a", "元");
    first.write("書きかけ");
    const submission = first.draft.submission();
    first.cleanup();
    const reopened = openForm("a", "変更");
    reopened.draft.restore();
    flushSync();
    reopened.cleanup();
    dropDraft({ ...submission, value: '{"text":"別"}' });
    expect(localStorage).toHaveLength(1);
    dropDraft(submission);
    expect(localStorage).toHaveLength(0);
  });

  it("仮のIDが実際のIDへ替わったら、開いている画面の書きかけも付け替える", () => {
    const form = openForm("task:-1", "元");
    form.write("書きかけ");
    moveDraft("task:-1", "task:5");
    flushSync();
    form.write("書きかけの続き");
    expect(Object.keys(localStorage)).toEqual(["glatasks:draft:1:task:5"]);
    form.cleanup();
    const reopened = openForm("task:5", "元");
    reopened.draft.restore();
    expect(reopened.text).toBe("書きかけの続き");
  });

  it.each(["task", "record"])(
    "別タブの送信通知より先に加筆して閉じた%sの書きかけを戻す",
    async (kind) => {
      vi.resetModules();
      const other = await import("./drafts.svelte.ts");
      other.setDraftUser(1);
      const from = kind + ":-2";
      const to = kind + ":8";
      const form = openForm(from, "元");
      form.write("送信前");
      other.moveDraft(from, to);
      form.write("送信後");
      form.draft.close();
      moveDraft(from, to);
      const reopened = openForm(to, "元");
      reopened.draft.restore();
      expect(reopened.text).toBe("送信後");
    },
  );

  it.each(["task-edit", "calorie-record-edit"])(
    "別タブの送信通知前に%sを閉じても再読み込みで最後の入力を戻す",
    async (kind) => {
      for (const before of [false, true]) {
        vi.resetModules();
        const other = await import("./drafts.svelte.ts");
        other.setDraftUser(1);
        const localId = before ? -4 : -3;
        const from = kind + ":" + localId;
        const to = kind + ":" + -localId;
        const form = openForm(from, "元");
        if (before) form.write("送信前");
        other.moveDraft(from, to);
        form.write("最後");
        form.cleanup();
        setDraftUser(2);
        const lookup = vi.fn(async () => ({ id: -localId }));
        await recoverMovedDrafts(lookup);
        expect(lookup).not.toHaveBeenCalled();
        setDraftUser(1);
        await recoverMovedDrafts(lookup);
        expect(lookup).toHaveBeenCalledWith(localId);
        const reopened = openForm(to, "元");
        reopened.draft.restore();
        expect(reopened.text).toBe("最後");
        reopened.cleanup();
      }
    },
  );

  it("保存先の切り替えだけでは実IDで書いた新しい入力を上書きしない", async () => {
    const form = openForm("task-edit:-5", "元");
    form.write("古い入力");
    vi.resetModules();
    const other = await import("./drafts.svelte.ts");
    other.setDraftUser(1);
    other.moveDraft("task-edit:-5", "task-edit:5");
    openForm("task-edit:5", "元").write("新しい入力");
    moveDraft("task-edit:-5", "task-edit:5");
    flushSync();
    const reopened = openForm("task-edit:5", "元");
    reopened.draft.restore();
    expect(reopened.text).toBe("新しい入力");
  });

  it("削除の通知がIDの切り替えより早くても開いたまま書きかけを戻せる", () => {
    const from = "task-edit:-6";
    const first = openForm(from, "元");
    first.write("以前の入力");
    first.cleanup();
    const form = openForm(from, "元");
    const key = "glatasks:draft:1:" + from;
    localStorage.setItem(
      "glatasks:draft:1:task-edit:6",
      localStorage.getItem(key)!,
    );
    removeInOtherTab(key);
    expect(form.draft.offered).toBe(false);
    moveDraft(from, "task-edit:6");
    expect(form.draft.offered).toBe(true);
    form.draft.restore();
    expect(form.text).toBe("以前の入力");
  });

  it.each(["{", '{"base":{},"value":{"old":1}}'])(
    "読めない書きかけ（%s）は使わない",
    (raw) => {
      localStorage.setItem("glatasks:draft:1:a", raw);
      const form = openForm("a", "元");
      expect(form.text).toBe("元");
      expect(form.draft.offered).toBe(false);
    },
  );

  it("端末に残した書きかけは再読み込みを妨げず、残せない時は知らせて妨げる", () => {
    const form = openForm("a", "元");
    form.write("書きかけ");
    expect(isUserBusy()).toBe(true);
    expect(saveRecoveryDrafts()).toBe(true);
    form.cleanup();

    const withFile = openForm("b", "元", true);
    withFile.write("書きかけ");
    expect(saveRecoveryDrafts()).toBe(false);
    withFile.cleanup();

    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("容量の上限");
      },
      removeItem: () => undefined,
    });
    const full = openForm("c", "元");
    full.write("書きかけ");
    expect(saveRecoveryDrafts()).toBe(false);
    expect(getToasts().map(({ message }) => message)).toEqual([
      "書きかけをこの端末に残せませんでした。閉じる前に保存してください",
    ]);
  });

  it("応答の前に書き換えた一覧から開き直しても、失敗したら書きかけに戻し、二重に送らない", async () => {
    const first = openForm("a", "元");
    first.write("送信");
    const submission = first.draft.submission();
    const response = Promise.withResolvers<boolean>();
    const send = vi.fn(() => response.promise);
    const sent = submitDraft(submission, send);
    first.cleanup();

    const reopened = openForm("a", "送信");
    expect(reopened.draft.dirty).toBe(false);
    expect(await submitDraft(reopened.draft.submission(), send)).toBe(false);
    expect(send).toHaveBeenCalledOnce();
    response.resolve(false);
    expect(await sent).toBe(false);
    flushSync();
    expect(reopened.text).toBe("送信");
    expect(reopened.draft.dirty).toBe(true);
    reopened.cleanup();
    const again = openForm("a", "元");
    again.draft.restore();
    expect(again.text).toBe("送信");
  });

  it("開いただけでは戻さず消さず、書き始めると前の書きかけを置き換える", () => {
    const first = openForm("a", "元");
    first.write("前回");
    first.cleanup();
    for (let times = 0; times < 2; times++) {
      const reopened = openForm("a", "元");
      expect(reopened.text).toBe("元");
      expect(reopened.draft.offered).toBe(true);
      expect(isUserBusy()).toBe(false);
      reopened.cleanup();
    }

    const writing = openForm("a", "元");
    writing.write("新しい入力");
    expect(writing.draft.offered).toBe(false);
    writing.cleanup();
    const last = openForm("a", "元");
    last.draft.restore();
    flushSync();
    expect(last.text).toBe("新しい入力");
    expect(last.draft.offered).toBe(false);
    last.draft.discard();
    flushSync();
    expect(last.text).toBe("元");
    expect(localStorage).toHaveLength(0);
  });

  it("書きかけを戻さずに保存しても、別の端末の変更を黙って上書きしない", () => {
    const first = openForm("a", "元");
    first.write("前回");
    first.cleanup();
    const reopened = openForm("a", "別の端末の変更");
    settleDraft(reopened.draft.submission());
    flushSync();
    expect(reopened.draft.offered).toBe(true);
    reopened.draft.restore();
    expect(reopened.draft.conflict).toEqual({
      draft: { text: "前回" },
      current: { text: "別の端末の変更" },
    });
  });

  it("応答の前に書き換えた一覧から開いた後に失敗しても、書き足した書きかけを失わない", async () => {
    const first = openForm("a", "元");
    first.write("送信");
    const response = Promise.withResolvers<boolean>();
    const sent = submitDraft(first.draft.submission(), () => response.promise);
    first.write("送信の続き");
    first.cleanup();
    const reopened = openForm("a", "送信");
    expect(reopened.draft.offered).toBe(true);
    response.resolve(false);
    await sent;
    flushSync();
    expect(reopened.text).toBe("元");
    reopened.draft.restore();
    expect(reopened.draft.conflict).toBeUndefined();
    expect(reopened.text).toBe("送信の続き");
  });

  it("応答を待つ間に別の端末の変更を開いていたら、遅れた成功で置き換えない", async () => {
    const first = openForm("a", "元");
    first.write("送信");
    const submission = first.draft.submission();
    first.write("送信の続き");
    first.cleanup();
    const reopened = openForm("a", "別の端末の変更");
    settleDraft(submission);
    flushSync();
    expect(reopened.text).toBe("別の端末の変更");
    reopened.draft.restore();
    expect(reopened.draft.conflict?.draft).toEqual({ text: "送信の続き" });
  });

  it("開いた後に別のタブが残した書きかけを、無関係な送信で消さない", async () => {
    openForm("a", "元");
    const key = "glatasks:draft:1:a";
    const other = '{"base":{"text":"元"},"value":{"text":"別のタブ"}}';
    localStorage.setItem(key, other);
    await submitDraft({ key: "b", value: "{}" }, () => Promise.resolve(true));
    flushSync();
    expect(localStorage.getItem(key)).toBe(other);
  });

  it("別のタブが書きかけを消したら、戻す操作も消す", () => {
    const first = openForm("a", "元");
    first.write("前回");
    first.cleanup();
    const reopened = openForm("a", "元");
    removeInOtherTab("glatasks:draft:1:a");
    expect(reopened.draft.offered).toBe(false);
  });

  function removeInOtherTab(key: string) {
    const oldValue = localStorage.getItem(key);
    localStorage.removeItem(key);
    window.dispatchEvent(
      new StorageEvent("storage", { key, oldValue, newValue: null }),
    );
    flushSync();
  }

  it("別のタブが同じ追加の書きかけを消したら合わせて消し、違う内容は残し直す", () => {
    const key = "glatasks:draft:1:a";
    const form = openForm("a", "");
    form.draft.open({ text: "" }, "add");
    form.write("同じ内容");
    removeInOtherTab(key);
    expect(form.text).toBe("");

    form.write("別のタブの内容");
    const other = localStorage.getItem(key)!;
    form.write("この画面の内容");
    localStorage.setItem(key, other);
    removeInOtherTab(key);
    expect(form.text).toBe("この画面の内容");
    expect(localStorage.getItem(key)).toContain("この画面の内容");
  });
});
