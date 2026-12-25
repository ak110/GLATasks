import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { setDraftUser } from "#lib/client/ui/drafts.svelte.ts";
import TimerEditDialog from "#lib/components/timers/TimerEditDialog.svelte";

describe("TimerEditDialog", () => {
  it("送信中はボタンとフォームの再送信を抑止する", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    render(TimerEditDialog, {
      props: {
        draftKey: "timer-edit:1",
        open: true,
        mode: "edit",
        ephemeral: false,
        name: "作業",
        timerMode: "countdown",
        baseSeconds: 300,
        targetMinutes: null,
        adjustMinutes: 1,
        ringSeconds: 3,
        submitting: true,
        onSubmit,
        onClose: vi.fn(),
      },
    });
    const submit = screen.getByTestId("timer-submit-btn");
    expect(submit).toHaveAttribute("aria-disabled", "true");
    submit.focus();
    expect(submit).toHaveFocus();
    await fireEvent.submit(submit.closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("mode=create のとき aria-labelledby でタイトル「タイマーの追加」がアクセシブル名として取得できる", () => {
    render(TimerEditDialog, {
      props: {
        draftKey: "timer-edit:1",
        open: true,
        mode: "create" as const,
        ephemeral: false,
        name: "",
        timerMode: "countdown" as const,
        baseSeconds: 300,
        targetMinutes: null,
        adjustMinutes: 0,
        ringSeconds: 3,
        onSubmit: vi.fn().mockResolvedValue(true),
        onClose: vi.fn(),
      },
    });

    expect(
      screen.getByRole("dialog", { name: "タイマーの追加" }),
    ).toBeInTheDocument();
  });

  it("閉じて開き直すと、追加の種類ごとに書きかけを戻し、保存すると消す", async () => {
    localStorage.clear();
    setDraftUser(1);
    try {
      const props = {
        open: true,
        session: 1,
        draftKey: "timer-add",
        mode: "create" as const,
        ephemeral: false,
        name: "",
        timerMode: "countdown" as const,
        baseSeconds: 300,
        targetMinutes: null,
        adjustMinutes: 1,
        ringSeconds: 3,
        onSubmit: vi.fn().mockResolvedValue(true),
        onClose: vi.fn(),
      };
      const view = render(TimerEditDialog, props);
      const name = () => screen.getByTestId("timer-name-input");
      await fireEvent.input(name(), { target: { value: "書きかけ" } });
      await fireEvent.click(screen.getByTestId("timer-mode-alarm"));
      await view.rerender({ ...props, open: false });

      await view.rerender({
        ...props,
        session: 2,
        draftKey: "timer-add-ephemeral",
      });
      expect(name()).toHaveValue("");
      await view.rerender({ ...props, open: false });

      await view.rerender({ ...props, session: 3 });
      expect(name()).toHaveValue("");
      await fireEvent.click(
        screen.getByRole("button", { name: "前回の書きかけを戻す" }),
      );
      expect(name()).toHaveValue("書きかけ");
      await fireEvent.input(screen.getByTestId("timer-target-time-input"), {
        target: { value: "07:30" },
      });
      await fireEvent.click(screen.getByTestId("timer-submit-btn"));
      await vi.waitFor(() => expect(localStorage).toHaveLength(0));
      expect(props.onSubmit).toHaveBeenCalledOnce();
    } finally {
      setDraftUser(undefined);
      localStorage.clear();
    }
  });
});
