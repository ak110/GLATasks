import type { RouterInputs, RouterOutputs } from "#lib/client/trpc.ts";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDraftUser } from "#lib/client/ui/drafts.svelte.ts";

import TaskEditDialog from "./TaskEditDialog.svelte";

const { createMutateMock, deleteMutateMock } = vi.hoisted(() => ({
  createMutateMock:
    vi.fn<
      (
        input: RouterInputs["attachments"]["create"],
      ) => Promise<RouterOutputs["attachments"]["create"]>
    >(),
  deleteMutateMock:
    vi.fn<() => Promise<RouterOutputs["attachments"]["delete"]>>(),
}));

vi.mock("#lib/client/trpc.ts", () => ({
  trpc: {
    attachments: {
      create: { mutate: createMutateMock },
      delete: { mutate: deleteMutateMock },
    },
  },
}));

function makeDefaultProps() {
  return {
    open: true,
    text: "テストタスクの内容",
    moveTo: "1",
    completed: false,
    tags: [],
    kind: "normal" as const,
    listTagCandidates: [],
    lists: [{ id: 1, title: "テストリスト" }],
    taskId: 42,
    sessionId: 1,
    attachments: [],
    onAttachmentChange: vi.fn(),
    onSubmit: vi.fn(),
    onClose: vi.fn(),
  };
}

describe("TaskEditDialog", () => {
  beforeEach(() => {
    createMutateMock.mockReset().mockResolvedValue({ success: true });
    deleteMutateMock.mockReset().mockResolvedValue({ success: true });
  });

  it("複数添付の途中で対象が切り替わっても全ファイルを開始時のタスクへ送る", async () => {
    const props = makeDefaultProps();
    const upload =
      Promise.withResolvers<RouterOutputs["attachments"]["create"]>();
    createMutateMock.mockReturnValueOnce(upload.promise);
    const view = render(TaskEditDialog, { props });
    const files = [new File(["a"], "a.txt"), new File(["b"], "b.txt")];
    await fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files },
    });
    await waitFor(() => expect(createMutateMock).toHaveBeenCalledTimes(1));
    await view.rerender({
      ...props,
      taskId: 99,
      sessionId: 2,
      text: "別タスク",
    });
    upload.resolve({ success: true });
    await waitFor(() => expect(createMutateMock).toHaveBeenCalledTimes(2));
    expect(createMutateMock.mock.calls.map((call) => call[0].taskId)).toEqual([
      42, 42,
    ]);
    expect(screen.getByRole("textbox", { name: "内容" })).toHaveValue(
      "別タスク",
    );
    expect(props.onAttachmentChange).not.toHaveBeenCalled();
  });

  it("保存待機中の再送を防ぎ、新入力を成功応答で閉じない", async () => {
    const props = makeDefaultProps();
    const save = Promise.withResolvers<boolean>();
    props.onSubmit.mockReturnValue(save.promise);
    render(TaskEditDialog, { props });
    const button = screen.getByRole("button", { name: "保存して閉じる" });
    await fireEvent.click(button);
    await fireEvent.click(button);
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
    await fireEvent.input(screen.getByRole("textbox", { name: "内容" }), {
      target: { value: "保存後の新入力" },
    });
    save.resolve(true);
    await waitFor(() => expect(button).not.toBeDisabled());
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "内容" })).toHaveValue(
      "保存後の新入力",
    );
  });

  it("保存中に同じタスクを別セッションで開くと入力を初期化し古い成功で閉じない", async () => {
    const props = makeDefaultProps();
    const save = Promise.withResolvers<boolean>();
    props.onSubmit.mockReturnValue(save.promise);
    const view = render(TaskEditDialog, { props });
    await fireEvent.click(
      screen.getByRole("button", { name: "保存して閉じる" }),
    );
    await view.rerender({ ...props, sessionId: 2, text: "新セッション" });
    save.resolve(true);
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "内容" })).toHaveValue(
        "新セッション",
      ),
    );
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "同じ入力の保存結果%sに応じて閉じる",
    async (success) => {
      const props = makeDefaultProps();
      props.onSubmit.mockResolvedValue(success);
      render(TaskEditDialog, { props });
      const button = screen.getByRole("button", { name: "保存して閉じる" });
      await fireEvent.click(button);
      await waitFor(() => expect(button).not.toBeDisabled());
      expect(props.onClose).toHaveBeenCalledTimes(success ? 1 : 0);
    },
  );

  it("open=true のときダイアログのヘッダーが表示される", () => {
    render(TaskEditDialog, { props: makeDefaultProps() });
    expect(
      screen.getByRole("heading", { name: "タスクの編集" }),
    ).toBeInTheDocument();
  });

  it("ダイアログ本体の最大幅を4xlとする", () => {
    render(TaskEditDialog, { props: makeDefaultProps() });

    const dialogBody = screen.getByRole("group", {
      name: "タスク編集フォーム（ファイルドロップ対応）",
    });
    expect(dialogBody.closest("dialog")).toHaveClass("max-w-4xl");
    expect(dialogBody.closest("dialog")).not.toHaveClass("max-w-2xl");
  });

  it("open=true のときテキストエリアが表示される", () => {
    render(TaskEditDialog, { props: makeDefaultProps() });
    expect(screen.getByRole("textbox", { name: "内容" })).toBeInTheDocument();
  });

  it("open=true のとき完了チェックボックスが表示される", () => {
    render(TaskEditDialog, { props: makeDefaultProps() });
    expect(screen.getByRole("checkbox", { name: "完了" })).toBeInTheDocument();
  });

  it("open=false のときダイアログが表示されない", () => {
    render(TaskEditDialog, {
      props: { ...makeDefaultProps(), open: false },
    });
    expect(
      screen.queryByRole("heading", { name: "タスクの編集" }),
    ).not.toBeInTheDocument();
  });

  it("open=true のとき保存ボタンが表示される", () => {
    render(TaskEditDialog, { props: makeDefaultProps() });
    expect(
      screen.getByRole("button", { name: "保存して閉じる" }),
    ).toBeInTheDocument();
  });

  it("ファイルを選択するとattachments.createのmutateが発火しonAttachmentChangeが呼ばれる", async () => {
    const props = makeDefaultProps();
    render(TaskEditDialog, { props });

    const file = new File(["hello"], "資料.txt", { type: "text/plain" });
    const input = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    await fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(createMutateMock).toHaveBeenCalledWith({
        taskId: 42,
        filename: "資料.txt",
        mimeType: "text/plain",
        data: expect.any(String),
      });
    });
    expect(props.onAttachmentChange).toHaveBeenCalled();
  });

  describe("書きかけ", () => {
    beforeEach(() => {
      localStorage.clear();
      setDraftUser(1);
    });
    afterEach(() => {
      setDraftUser(undefined);
      localStorage.clear();
    });

    const body = () => screen.getByRole("textbox", { name: "内容" });
    async function writeAndClose(props: ReturnType<typeof makeDefaultProps>) {
      const view = render(TaskEditDialog, { props });
      await fireEvent.input(body(), { target: { value: "書きかけ" } });
      await fireEvent(
        screen.getByRole("dialog", { name: "タスクの編集" }),
        new Event("cancel", { cancelable: true, bubbles: true }),
      );
      expect(props.onClose).toHaveBeenCalledOnce();
      await view.rerender({ ...props, open: false });
      return view;
    }

    it("確かめずに閉じ、開き直すと保存済みの内容で始め、ボタンで書きかけを戻す", async () => {
      const props = makeDefaultProps();
      const view = await writeAndClose(props);
      await view.rerender({ ...props, sessionId: 2 });
      expect(body()).toHaveValue(props.text);
      await fireEvent.click(
        screen.getByRole("button", { name: "前回の書きかけを戻す" }),
      );
      expect(body()).toHaveValue("書きかけ");
      expect(screen.getByTestId("draft-restore")).not.toBeVisible();
      expect(localStorage).toHaveLength(1);
    });

    it("別のタスクには書きかけを出さない", async () => {
      const props = makeDefaultProps();
      const view = await writeAndClose(props);
      await view.rerender({
        ...props,
        taskId: 43,
        sessionId: 2,
        text: "別のタスク",
      });
      expect(body()).toHaveValue("別のタスク");
      expect(screen.queryByTestId("draft-restore")).not.toBeInTheDocument();
    });

    it.each([
      { button: "書きかけを使う", expected: "書きかけ" },
      { button: "今の内容を使う", expected: "別の端末の変更" },
    ])(
      "別の端末で内容が変わっていたら、両方を見せて「$button」で選べる",
      async ({ button, expected }) => {
        const props = makeDefaultProps();
        const view = await writeAndClose(props);
        await view.rerender({
          ...props,
          sessionId: 2,
          text: "別の端末の変更",
        });
        expect(body()).toHaveValue("別の端末の変更");
        await fireEvent.click(
          screen.getByRole("button", { name: "前回の書きかけを戻す" }),
        );
        expect(screen.getByTestId("draft-choice-draft")).toHaveFocus();
        expect(screen.getByTestId("draft-choice-draft")).toHaveTextContent(
          "書きかけ",
        );
        expect(screen.getByTestId("draft-choice-current")).toHaveTextContent(
          "別の端末の変更",
        );
        await fireEvent.keyDown(
          screen.getByRole("dialog", { name: "タスクの編集" }),
          { key: "s", ctrlKey: true },
        );
        expect(props.onSubmit).not.toHaveBeenCalled();

        await fireEvent.click(screen.getByRole("button", { name: button }));
        expect(body()).toHaveValue(expected);
        expect(screen.queryByTestId("draft-choice")).not.toBeInTheDocument();
      },
    );

    it("保存に成功すると書きかけを消し、失敗すると残す", async () => {
      const props = makeDefaultProps();
      props.onSubmit.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      render(TaskEditDialog, { props });
      await fireEvent.input(body(), { target: { value: "保存する内容" } });
      const button = screen.getByRole("button", { name: "保存して閉じる" });
      await fireEvent.click(button);
      await waitFor(() => expect(button).not.toBeDisabled());
      expect(localStorage).toHaveLength(1);
      await fireEvent.click(button);
      await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
      expect(localStorage).toHaveLength(0);
    });
  });

  it("既存添付の削除は確認で削除を選んだ時だけattachments.deleteを呼び、onAttachmentChangeで反映する", async () => {
    const props = {
      ...makeDefaultProps(),
      attachments: [
        {
          id: 7,
          filename: "既存資料.pdf",
          mimeType: "application/pdf",
          size: 100,
          created: "2024-01-01T00:00:00.000Z",
        },
      ],
    };
    const view = render(TaskEditDialog, { props });
    const deleteButton = screen.getByRole("button", {
      name: "既存資料.pdfを削除",
    });
    const confirmDialog = () =>
      screen.queryByRole("dialog", { name: "添付ファイルの削除" });

    await fireEvent.click(deleteButton);
    expect(confirmDialog()).toHaveTextContent(
      "「既存資料.pdf」を削除しますか？",
    );
    await fireEvent.click(
      within(confirmDialog()!).getByRole("button", { name: "キャンセル" }),
    );
    expect(confirmDialog()).not.toBeInTheDocument();
    expect(deleteMutateMock).not.toHaveBeenCalled();

    await fireEvent.click(deleteButton);
    await fireEvent.keyDown(confirmDialog()!, { key: "Escape" });
    expect(confirmDialog()).not.toBeInTheDocument();
    expect(deleteMutateMock).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();

    deleteButton.focus();
    await fireEvent.click(deleteButton);
    await fireEvent.click(
      within(confirmDialog()!).getByRole("button", { name: "削除" }),
    );
    await waitFor(() => {
      expect(deleteMutateMock).toHaveBeenCalledWith({ attachmentId: 7 });
    });
    expect(props.onAttachmentChange).toHaveBeenCalled();

    await view.rerender({ ...props, attachments: [] });
    await waitFor(() => {
      expect(document.querySelector('input[type="file"]')).toHaveFocus();
    });
  });
});
