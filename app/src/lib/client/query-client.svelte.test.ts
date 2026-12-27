import { fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import { queryClient } from "./query-client.ts";
import Fixture from "./query-client.test-fixture.svelte";

vi.mock("#lib/client/trpc.ts", () => ({ trpc: {} }));
vi.mock("#lib/client/operation-error-notice.ts", () => ({
  shouldNotifyFailure: async () => false,
}));

afterEach(() => queryClient.clear());

it("取得の失敗が決まった後に表示した部品も、読み込み中のままにせず失敗を示す", async () => {
  const response = Promise.withResolvers<string>();
  render(Fixture, { queryFn: () => response.promise });

  response.reject(new Error("取得に失敗しました"));
  await vi.waitFor(() =>
    expect(queryClient.getQueryState(["late-read"])?.status).toBe("error"),
  );
  await new Promise((resolve) => setTimeout(resolve));
  await fireEvent.click(screen.getByRole("button"));

  expect(screen.getByRole("status")).toHaveTextContent("失敗");
});
