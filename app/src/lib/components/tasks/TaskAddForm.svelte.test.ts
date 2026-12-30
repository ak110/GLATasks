import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isUserBusy } from "#lib/client/ui/user-busy.ts";
import {
  setDraftUser,
  settleAdoptedDraft,
} from "#lib/client/ui/drafts.svelte.ts";
import type { TaskAddSubmission } from "#lib/client/tasks/task-form-types.ts";
import TaskAddForm from "./TaskAddForm.svelte";

const body = () => screen.getByPlaceholderText(/タスクを追加/);

function open(listId: number, onSubmit = vi.fn().mockResolvedValue(true)) {
  return render(TaskAddForm, { listId, listTagCandidates: [], onSubmit });
}

async function attach(name: string) {
  await fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(["a"], name)] },
  });
}

const restore = () =>
  fireEvent.click(screen.getByRole("button", { name: "前回の書きかけを戻す" }));

describe("タスクの追加欄の書きかけ", () => {
  let userId = 0;
  beforeEach(() => {
    localStorage.clear();
    setDraftUser(++userId);
  });
  afterEach(() => {
    setDraftUser(undefined);
    localStorage.clear();
  });

  async function writeInList(listId: number) {
    const view = open(listId);
    await fireEvent.input(body(), { target: { value: "書きかけ" } });
    await fireEvent.click(screen.getByTestId("task-add-todo-checkbox"));
    await fireEvent.input(screen.getByTestId("tag-editor-input"), {
      target: { value: "買い物" },
    });
    await fireEvent.click(screen.getByTestId("tag-editor-add"));
    await attach("a.txt");
    view.unmount();
  }

  it("本文・タグ・TODO・添付をリストごとに残し、別のリストへ持ち越さない", async () => {
    await writeInList(1);

    const other = open(2);
    expect(body()).toHaveValue("");
    await fireEvent.focus(body());
    expect(screen.getByTestId("task-add-todo-checkbox")).not.toBeChecked();
    expect(screen.queryByTestId("tag-editor-current")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("selected-attachments"),
    ).not.toBeInTheDocument();
    other.unmount();

    open(1).unmount();
    open(1);
    expect(body()).toHaveValue("");
    expect(
      screen.queryByTestId("task-add-todo-checkbox"),
    ).not.toBeInTheDocument();
    await restore();
    expect(body()).toHaveValue("書きかけ");
    await waitFor(() => expect(body()).toHaveFocus());
    expect(screen.getByTestId("draft-restore")).not.toBeVisible();
    expect(screen.getByTestId("task-add-todo-checkbox")).toBeChecked();
    expect(screen.getByTestId("tag-editor-current")).toHaveTextContent(
      "買い物",
    );
    expect(screen.getByTestId("selected-attachments")).toHaveTextContent(
      "a.txt",
    );
    expect(screen.queryByTestId("draft-missing-files")).not.toBeInTheDocument();
  });

  it("再読み込みで失った添付は名前を示して付け直しを促し、付け直した分だけ消す", async () => {
    await writeInList(1);
    const [key] = Object.keys(localStorage);
    const saved = localStorage.getItem(key)!;
    localStorage.clear();
    setDraftUser(++userId);
    localStorage.setItem(
      `glatasks:draft:${userId}:task-add:1`,
      saved.replace('"files":["a.txt"]', '"files":["a.txt","b.txt"]'),
    );

    open(1);
    await restore();
    expect(screen.getByTestId("draft-missing-files")).toHaveTextContent(
      "a.txt",
    );
    await attach("a.txt");
    expect(screen.getByTestId("draft-missing-files")).toHaveTextContent(
      "（b.txt）",
    );
    await attach("b.txt");
    expect(screen.queryByTestId("draft-missing-files")).not.toBeInTheDocument();
  });

  it("別の利用者には書きかけを見せない", async () => {
    await writeInList(1);
    setDraftUser(++userId);
    open(1);
    expect(body()).toHaveValue("");
    expect(screen.queryByTestId("draft-restore")).not.toBeInTheDocument();
  });

  it("送信の応答を待つ間にリストを替えて戻っても、成功すると欄と保存先の両方から消す", async () => {
    const save = Promise.withResolvers<boolean>();
    const onSubmit = vi.fn(() => save.promise);
    const view = open(1, onSubmit);
    await fireEvent.input(body(), { target: { value: "送信中" } });
    await fireEvent.submit(body().closest("form")!);
    view.unmount();

    open(1, onSubmit);
    expect(body()).toHaveValue("送信中");
    expect(screen.queryByTestId("draft-restore")).not.toBeInTheDocument();
    await fireEvent.submit(body().closest("form")!);
    expect(onSubmit).toHaveBeenCalledOnce();
    save.resolve(true);
    await waitFor(() => expect(body()).toHaveValue(""));
    expect(localStorage).toHaveLength(0);
    expect(isUserBusy()).toBe(false);
  });

  it("応答を待つ間に開き直した欄は、失敗しても送った内容と添付を残す", async () => {
    const save = Promise.withResolvers<boolean>();
    const onSubmit = vi.fn().mockReturnValue(save.promise);
    const view = open(1, onSubmit);
    await fireEvent.input(body(), { target: { value: "送信中" } });
    await attach("a.txt");
    await fireEvent.submit(body().closest("form")!);
    view.unmount();
    open(1, onSubmit);
    const picker = document.querySelector('input[type="file"]');
    expect(picker).toBeDisabled();
    expect(screen.getByRole("button", { name: "a.txtを削除" })).toBeDisabled();
    await attach("b.txt");
    await fireEvent.submit(body().closest("form")!);
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(screen.getByTestId("selected-attachments")).not.toHaveTextContent(
      "b.txt",
    );
    save.resolve(false);
    await waitFor(() => expect(picker).toBeEnabled());
    expect(body()).toHaveValue("送信中");
    expect(screen.getByTestId("selected-attachments")).toHaveTextContent(
      "a.txt",
    );
    await attach("b.txt");
    await fireEvent.submit(body().closest("form")!);
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        attachments: [
          expect.objectContaining({ name: "a.txt" }),
          expect.objectContaining({ name: "b.txt" }),
        ],
      }),
    );
  });

  it("送信に失敗した内容と、送信の後に書き換えた内容を残す", async () => {
    const save = Promise.withResolvers<boolean>();
    const onSubmit = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockReturnValueOnce(save.promise);
    open(1, onSubmit);
    await fireEvent.input(body(), { target: { value: "一度目" } });
    await fireEvent.submit(body().closest("form")!);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(body()).toHaveValue("一度目");

    await fireEvent.submit(body().closest("form")!);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    const id = onSubmit.mock.calls[0][0].requestId;
    expect(id).toEqual(expect.any(String));
    expect(JSON.parse(onSubmit.mock.calls[0][0].draft.value).requestId).toBe(
      id,
    );
    expect(onSubmit.mock.calls[1][0].requestId).toBe(id);
    await fireEvent.input(body(), { target: { value: "次のタスク" } });
    save.resolve(true);
    await save.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(body()).toHaveValue("次のタスク");
    expect(localStorage).toHaveLength(1);
  });

  it.each([
    { file: false, append: false },
    { file: false, append: true },
    { file: true, append: false },
    { file: true, append: true },
  ])(
    "応答の前に閉じた追加を引き継ぐと、送った書きかけだけを消す: $file $append",
    async ({ file, append }) => {
      const save = Promise.withResolvers<boolean>();
      const onSubmit = vi.fn(() => save.promise);
      const view = open(1, onSubmit);
      await fireEvent.input(body(), { target: { value: "送信中" } });
      if (file) await attach("a.txt");
      await fireEvent.submit(body().closest("form")!);
      if (append)
        await fireEvent.input(body(), { target: { value: "書き足し" } });
      view.unmount();
      expect(localStorage).toHaveLength(1);
      const [[{ draft }]] = onSubmit.mock.calls as unknown as [
        [TaskAddSubmission],
      ];
      settleAdoptedDraft(draft!);
      expect(localStorage).toHaveLength(append ? 1 : 0);
      save.resolve(false);
      await save.promise;
    },
  );

  it("開き直した欄で書き換えて元に戻しても、追加が済んだ後は別のタスクとして送る", async () => {
    const save = Promise.withResolvers<boolean>();
    const onSubmit = vi.fn().mockReturnValueOnce(save.promise);
    onSubmit.mockResolvedValue(true);
    const view = open(1, onSubmit);
    await fireEvent.input(body(), { target: { value: "牛乳" } });
    await fireEvent.submit(body().closest("form")!);
    view.unmount();
    open(1, onSubmit);
    await fireEvent.input(body(), { target: { value: "牛乳2" } });
    save.resolve(true);
    await save.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fireEvent.input(body(), { target: { value: "牛乳" } });
    await fireEvent.submit(body().closest("form")!);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    const [first, second] = onSubmit.mock.calls.map(([data]) => data.requestId);
    expect(second).toEqual(expect.any(String));
    expect(second).not.toBe(first);
  });

  it("別タブが同じ書きかけを送ると、戻していた欄からも消す", async () => {
    const save = Promise.withResolvers<boolean>();
    const other = open(
      1,
      vi.fn(() => save.promise),
    );
    await fireEvent.input(body(), { target: { value: "牛乳 " } });
    const key = Object.keys(localStorage)[0];
    const before = localStorage.getItem(key)!;
    await fireEvent.submit(body().closest("form")!);
    const sent = localStorage.getItem(key)!;
    expect(sent).toContain("requestId");
    other.unmount();
    save.resolve(false);
    await save.promise;
    setDraftUser(++userId);
    const target = key.replace(/:\d+:/, `:${userId}:`);
    localStorage.clear();
    localStorage.setItem(target, before);
    open(1);
    await restore();
    expect(body()).toHaveValue("牛乳 ");
    localStorage.removeItem(target);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: target,
        oldValue: sent,
        newValue: null,
      }),
    );
    await waitFor(() => expect(body()).toHaveValue(""));
    expect(localStorage).toHaveLength(0);
  });
});
