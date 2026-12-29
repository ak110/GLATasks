import type { RouterOutputs } from "#lib/client/trpc.ts";
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ScheduleDialog from "./ScheduleDialog.svelte";
import { tick } from "svelte";
import { setDraftUser } from "#lib/client/ui/drafts.svelte.ts";

type Created = RouterOutputs["schedules"]["create"];
function created(title: string, rrule: string): Created {
  return {
    success: true,
    schedule: {
      id: 1,
      listId: 1,
      title,
      tags: [],
      rrule,
      lastFired: null,
      enabled: true,
      sortOrder: 0,
    },
  };
}

const mocks = vi.hoisted(() => ({
  create: vi.fn<() => Promise<Created>>(),
  refetch: vi.fn(),
  query: { data: undefined, isPending: false, isError: false },
}));

vi.mock("@tanstack/svelte-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/svelte-query")>()),
  createQuery: () => ({ ...mocks.query, refetch: mocks.refetch }),
  createMutation: (
    options: () => { mutationFn: (input: unknown) => Promise<unknown> },
  ) => ({
    mutateAsync: (input: unknown) => options().mutationFn(input),
  }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("#lib/client/trpc.ts", () => ({
  trpc: { schedules: { create: { mutate: mocks.create } } },
}));
vi.mock("#lib/client/query-client.ts", () => ({
  reconcileVisibleQueryErrorToasts: vi.fn(),
}));

describe("ScheduleDialogの非同期応答", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.query.isError = false;
    mocks.query.isPending = false;
  });

  it("保存中に始めた次の入力を古い成功で閉じない", async () => {
    const save = Promise.withResolvers<Created>();
    mocks.create.mockReturnValue(save.promise);
    const props = { open: true, listId: 1, onClose: vi.fn() };
    render(ScheduleDialog, props);
    await fireEvent.click(screen.getByTestId("schedule-add-btn"));
    await fireEvent.input(screen.getByLabelText("タイトル"), {
      target: { value: "A" },
    });
    await fireEvent.submit(screen.getByTestId("recurrence-editor"));
    await fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    await fireEvent.click(screen.getByTestId("schedule-add-btn"));
    await fireEvent.input(screen.getByLabelText("タイトル"), {
      target: { value: "B" },
    });
    save.resolve(created("A", "FREQ=DAILY"));
    await save.promise;
    await tick();
    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("タイトル")).toHaveValue("B");
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ listId: 1, title: "A" }),
    );
  });

  it("定期TODOの取得待機をアイコンと読み上げで示す", () => {
    mocks.query.isPending = true;
    render(ScheduleDialog, { open: true, listId: 1, onClose: vi.fn() });
    expect(screen.getByTestId("busy-indicator")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getByText("読み込み中")).toHaveClass("sr-only");
    expect(screen.queryByText("定期TODOはありません")).not.toBeInTheDocument();
    expect(screen.getByTestId("schedule-add-btn")).toBeEnabled();
  });

  it("初回取得失敗は空一覧と区別し再試行できる", async () => {
    mocks.query.isError = true;
    render(ScheduleDialog, { open: true, listId: 1, onClose: vi.fn() });
    expect(screen.getByRole("alert")).toHaveTextContent("取得できませんでした");
    expect(screen.queryByText("定期TODOはありません")).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "再試行" }));
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });

  it("追加を書きかけて閉じても、繰り返しの指定まで残り、保存すると消える", async () => {
    localStorage.clear();
    setDraftUser(1);
    mocks.create.mockResolvedValue(created("書きかけ", "FREQ=WEEKLY;BYDAY=WE"));
    try {
      const onClose = vi.fn();
      const props = { open: true, listId: 1, onClose };
      const { rerender } = render(ScheduleDialog, props);
      await fireEvent.click(screen.getByTestId("schedule-add-btn"));
      await fireEvent.input(screen.getByLabelText("タイトル"), {
        target: { value: "書きかけ" },
      });
      await fireEvent.click(screen.getByRole("button", { name: "水" }));
      await fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
      expect(onClose).toHaveBeenCalledOnce();
      await rerender({ ...props, open: false });
      await rerender(props);
      await fireEvent.click(screen.getByTestId("schedule-add-btn"));
      expect(screen.getByLabelText("タイトル")).toHaveValue("");
      await fireEvent.click(
        screen.getByRole("button", { name: "前回の書きかけを戻す" }),
      );
      expect(screen.getByLabelText("タイトル")).toHaveValue("書きかけ");
      await fireEvent.submit(screen.getByTestId("recurrence-editor"));
      await waitFor(() =>
        expect(screen.getByTestId("schedule-add-btn")).toBeInTheDocument(),
      );
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "書きかけ",
          rrule: expect.stringContaining("BYDAY=WE"),
        }),
      );
      expect(localStorage).toHaveLength(0);
    } finally {
      setDraftUser(undefined);
      localStorage.clear();
    }
  });
});
