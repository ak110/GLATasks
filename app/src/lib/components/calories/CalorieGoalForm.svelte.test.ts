import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";

import CalorieGoalForm from "./CalorieGoalForm.svelte";

describe("CalorieGoalForm", () => {
  it("既定の整数目標値を妥当な値として保存できる", async () => {
    const onSaveGoal = vi.fn();
    const { getByLabelText, getByRole } = render(CalorieGoalForm, {
      goalKcal: 1615,
      onSaveGoal,
    });
    const goalInput = getByLabelText("1日目標") as HTMLInputElement;

    expect(goalInput.validity.stepMismatch).toBe(false);
    expect(goalInput.checkValidity()).toBe(true);
    await fireEvent.click(getByRole("button", { name: "保存" }));
    expect(onSaveGoal).toHaveBeenCalledWith(1615);
  });
});
