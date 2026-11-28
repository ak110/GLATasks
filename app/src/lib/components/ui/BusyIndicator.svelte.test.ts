import { render } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import BusyIndicator from "./BusyIndicator.svelte";

describe("BusyIndicator", () => {
  it("待機の前からライブ領域を置き、待機中だけ名前を入れる", async () => {
    const { container, rerender } = render(BusyIndicator, {
      busy: false,
      label: "保存中",
    });
    const region = container.querySelector("[aria-live='polite']");
    expect(region).not.toBeNull();
    expect(region).toHaveTextContent("");
    await rerender({ busy: true, label: "保存中" });
    expect(container.querySelector("[aria-live='polite']")).toBe(region);
    expect(region).toHaveTextContent("保存中");
    expect(region?.querySelector("svg")?.getAttribute("class")).toContain(
      "motion-safe:animate-spin",
    );
    await rerender({ busy: false, label: "保存中" });
    expect(region).toHaveTextContent("");
  });
});
