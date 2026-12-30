import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";

import CalorieGoalForm from "./CalorieGoalForm.svelte";

describe("CalorieGoalForm", () => {
  it("既定の整数目標値を妥当な値として保存できる", async () => {
    const onSaveGoal = vi.fn();
    const { getByLabelText, getByRole } = render(CalorieGoalForm, {
      goalKcal: 1615,
      saving: false,
      onSaveGoal,
    });
    const goalInput = getByLabelText("1日目標") as HTMLInputElement;

    expect(goalInput.validity.stepMismatch).toBe(false);
    expect(goalInput.checkValidity()).toBe(true);
    await fireEvent.click(getByRole("button", { name: "保存" }));
    expect(onSaveGoal).toHaveBeenCalledWith(1615);
  });

  it("保存中はそれを知らせ、同じ保存を重ねて送らない", async () => {
    const onSaveGoal = vi.fn();
    const { getByText, getByRole } = render(CalorieGoalForm, {
      goalKcal: 1615,
      saving: true,
      onSaveGoal,
    });

    expect(getByText("1日目標を保存中")).toBeInTheDocument();
    const save = getByRole("button", { name: "保存" });
    await fireEvent.click(save);
    await fireEvent.submit(save.closest("form")!);
    expect(onSaveGoal).not.toHaveBeenCalled();
  });
});
