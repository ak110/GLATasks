import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";

import type { TaskListItem } from "#lib/types.ts";
import TaskItem from "./TaskItem.svelte";

function makeTask(overrides: Partial<TaskListItem> = {}): TaskListItem {
  const id = overrides.id ?? 1;
  return {
    _key: id,
    id,
    listId: 1,
    title: "テストタスク",
    notes: "",
    status: "active",
    kind: "normal",
    tags: [],
    sortOrder: 0,
    updated: "2024-01-01T00:00:00.000Z",
    attachments: [],
    ...overrides,
  };
}

describe("TaskItem", () => {
  it("タスクのタイトルとチェックボックスが表示される", () => {
    render(TaskItem, {
      props: {
        task: makeTask({ title: "買い物リストを作成する" }),
        onToggle: vi.fn(),
        onEdit: vi.fn(),
      },
    });

    expect(screen.getByRole("checkbox")).toBeInTheDocument();
    expect(screen.getByText("買い物リストを作成する")).toBeInTheDocument();
  });

  it.each([
    { title: "買い物", notes: "メモ", name: "買い物" },
    { title: "", notes: "1行目\n2行目", name: "1行目" },
    { title: "", notes: " \t\n  2行目", name: "2行目" },
    { title: "  ", notes: "", name: "空のタスク" },
    { title: "", notes: "", name: "空のタスク" },
  ])(
    "チェックボックスの名前は$nameになる（title=$title）",
    ({ title, notes, name }) => {
      render(TaskItem, {
        props: {
          task: makeTask({ title, notes }),
          onToggle: vi.fn(),
          onEdit: vi.fn(),
        },
      });

      expect(screen.getByRole("checkbox", { name })).toBeInTheDocument();
    },
  );

  it("タグが指定されているときタグバッジが表示される", () => {
    render(TaskItem, {
      props: {
        task: makeTask({
          tags: [{ name: "重要", color: "red" }],
        }),
        onToggle: vi.fn(),
        onEdit: vi.fn(),
      },
    });

    expect(screen.getByText("重要")).toBeInTheDocument();
  });

  it("添付ファイルがあるとき添付アイコンが表示される", () => {
    render(TaskItem, {
      props: {
        task: makeTask({
          attachments: [
            {
              id: 1,
              filename: "資料.pdf",
              mimeType: "application/pdf",
              size: 1234,
              created: "2024-01-01T00:00:00.000Z",
            },
          ],
        }),
        onToggle: vi.fn(),
        onEdit: vi.fn(),
      },
    });

    expect(screen.getByTestId("task-attachment-icon")).toHaveAttribute(
      "title",
      "資料.pdf",
    );
  });

  it("completed 状態のタスクはチェックボックスが checked になる", () => {
    render(TaskItem, {
      props: {
        task: makeTask({ status: "completed" }),
        onToggle: vi.fn(),
        onEdit: vi.fn(),
      },
    });

    expect(screen.getByRole("checkbox")).toBeChecked();
  });

  it("running 状態は indeterminate で灰色にも打ち消し線にもならない", () => {
    render(TaskItem, {
      props: {
        task: makeTask({ status: "running" }),
        onToggle: vi.fn(),
        onEdit: vi.fn(),
      },
    });

    const checkbox = screen.getByRole("checkbox");
    expect(checkbox).toHaveProperty("indeterminate", true);
    expect(checkbox).not.toBeChecked();
    const taskText = screen.getByTestId("task-text");
    expect(taskText).not.toHaveClass("line-through");
    expect(screen.getByText("テストタスク")).not.toHaveClass("text-hint");
  });

  it("active 状態のチェック操作は running へ遷移させる", async () => {
    const onToggle = vi.fn();
    render(TaskItem, {
      props: {
        task: makeTask(),
        onToggle,
        onEdit: vi.fn(),
      },
    });

    await fireEvent.click(screen.getByRole("checkbox"));
    expect(onToggle).toHaveBeenCalledWith(1, "running");
  });

  it("編集ボタンが表示される", () => {
    render(TaskItem, {
      props: {
        task: makeTask(),
        onToggle: vi.fn(),
        onEdit: vi.fn(),
      },
    });

    expect(
      screen.getByRole("button", { name: "タスクを編集: テストタスク" }),
    ).toBeInTheDocument();
  });

  it("仮IDのタスクは更新と並び替えを抑止し、実IDで解除される", async () => {
    const onDragStart = vi.fn();
    const { unmount } = render(TaskItem, {
      props: {
        task: makeTask({ id: -1, _key: -1 }),
        onToggle: vi.fn(),
        onEdit: vi.fn(),
        onDragStart,
        isTempTask: true,
      },
    });

    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "タスクを編集: テストタスク" }),
    ).toBeDisabled();
    expect(screen.getByTestId("task-drag-handle")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByTestId("task-item")).not.toHaveAttribute(
      "data-reorder-id",
    );

    await fireEvent.pointerDown(screen.getByTestId("task-drag-handle"));
    expect(onDragStart).not.toHaveBeenCalled();

    unmount();
    const realOnDragStart = vi.fn();
    render(TaskItem, {
      props: {
        task: makeTask({ id: 1 }),
        onToggle: vi.fn(),
        onEdit: vi.fn(),
        onDragStart: realOnDragStart,
      },
    });

    expect(screen.getByRole("checkbox")).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "タスクを編集: テストタスク" }),
    ).toBeEnabled();
    expect(screen.getByTestId("task-item")).toHaveAttribute(
      "data-reorder-id",
      "1",
    );
    expect(screen.getByTestId("task-drag-handle")).not.toHaveAttribute(
      "aria-disabled",
    );

    await fireEvent.pointerDown(screen.getByTestId("task-drag-handle"));
    expect(realOnDragStart).toHaveBeenCalledOnce();
  });

  it("長いメモが空に変わると、展開のボタンも消える", async () => {
    const scrollHeight = vi
      .spyOn(HTMLElement.prototype, "scrollHeight", "get")
      .mockReturnValue(100);
    try {
      const props = {
        task: makeTask({ notes: "長いメモ" }),
        onToggle: vi.fn(),
        onEdit: vi.fn(),
      };
      const { rerender } = render(TaskItem, { props });
      expect(
        await screen.findByRole("button", { name: "notesを展開" }),
      ).toBeInTheDocument();
      await rerender({ ...props, task: makeTask({ notes: "" }) });
      expect(
        screen.queryByRole("button", { name: "notesを展開" }),
      ).not.toBeInTheDocument();
    } finally {
      scrollHeight.mockRestore();
    }
  });

  it("title と notes が両方空のとき（空のタスク）が表示される", () => {
    render(TaskItem, {
      props: {
        task: makeTask({ title: "", notes: "" }),
        onToggle: vi.fn(),
        onEdit: vi.fn(),
      },
    });

    expect(screen.getByText("（空のタスク）")).toBeInTheDocument();
  });
});
