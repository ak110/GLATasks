import { flushSync } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDraft,
  dropDraft,
  moveDraft,
  setDraftUser,
  settleDraft,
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
    expect(reopened.draft.restored).toBe(true);
    settleDraft(submission);
    flushSync();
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
    openForm("a", "変更").cleanup();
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
    expect(openForm("task:5", "元").text).toBe("書きかけの続き");
  });

  it.each(["{", '{"base":{},"value":{"old":1}}'])(
    "読めない書きかけ（%s）は使わない",
    (raw) => {
      localStorage.setItem("glatasks:draft:1:a", raw);
      expect(openForm("a", "元").text).toBe("元");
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
    expect(reopened.draft.restored).toBe(true);
    reopened.cleanup();
    expect(openForm("a", "元").text).toBe("送信");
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
