import type { RouterOutputs } from "#lib/client/trpc.ts";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { QueryClient } from "@tanstack/svelte-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import CaloriePageFixture from "#lib/components/calories/CaloriePage.test-fixture.svelte";

vi.mock("#lib/client/request-start.ts", () => ({
  notifyRequestStarted: () => {},
  waitForRequestStart: () => Promise.resolve(),
}));

const queries = vi.hoisted(() => ({
  items: vi.fn<() => Promise<RouterOutputs["calories"]["items"]>>(),
  records: vi.fn<() => Promise<RouterOutputs["calories"]["records"]>>(),
  autoRecords: vi.fn<() => Promise<RouterOutputs["calories"]["autoRecords"]>>(),
  summary: vi.fn<() => Promise<RouterOutputs["calories"]["summary"]>>(),
}));
vi.mock("#lib/client/trpc.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/client/trpc.ts")>()),
  trpc: {
    calories: {
      items: { query: queries.items },
      records: { query: queries.records },
      autoRecords: { query: queries.autoRecords },
      summary: { query: queries.summary },
    },
  },
}));
vi.mock("#lib/components/layout/Header.svelte", () => ({
  default: () => ({}),
}));
vi.mock("#lib/client/query-sync.ts", () => ({
  subscribeQueryEvents: vi.fn(),
  invalidateEventQueries: vi.fn(),
}));

const currentRecords: RouterOutputs["calories"]["records"] = {
  records: [],
  windowOffset: 0,
  period: { startDate: "2026/07/03", endDate: "2026/08/01" },
};
const clients: QueryClient[] = [];
const summary: RouterOutputs["calories"]["summary"] = {
  periods: [],
  goalKcal: 2000,
  achievement: {
    days: [],
    streakDays: 0,
    latestAverageKcal: null,
    todayRemainingKcal: null,
    weeklyChangeKcal: null,
  },
};
afterEach(() => {
  clients.forEach((client) => client.clear());
  vi.resetAllMocks();
});
describe("カロリー画面の取得状態", () => {
  it.each([
    ["items", "品目"],
    ["records", "記録"],
    ["autoRecords", "自動記録"],
    ["summary", "カロリー集計"],
  ] as const)(
    "%sの取得待機と初回エラーを空成功と区別し再取得できる",
    async (name, label) => {
      queries.items.mockResolvedValue([]);
      queries.records.mockResolvedValue(currentRecords);
      queries.autoRecords.mockResolvedValue([]);
      queries.summary.mockResolvedValue(summary);
      const pending = Promise.withResolvers<never>();
      queries[name].mockReturnValueOnce(pending.promise);
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: 0 } },
      });
      clients.push(client);
      render(CaloriePageFixture, { client });
      const pendingLabel = await screen.findByText(`${label}を取得中`);
      expect(pendingLabel).toHaveClass("sr-only");
      const indicator = pendingLabel.parentElement;
      if (!indicator) throw new Error("取得待機のライブ領域がありません");
      expect(within(indicator).getByTestId("busy-indicator")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
      expect(screen.getByText(label, { exact: true })).toBeVisible();
      await waitFor(() => {
        for (const query of Object.values(queries)) {
          expect(query).toHaveBeenCalledTimes(1);
        }
      });
      const diagnostic = "Unexpected token '<' in HTTP response";
      pending.reject(new Error(diagnostic));
      const alert = await screen.findByRole("alert");
      expect(
        within(alert).getByText(`${label}を取得できませんでした。`, {
          exact: true,
        }),
      ).toBeVisible();
      expect(screen.queryByText(diagnostic, { exact: false })).toBeNull();
      expect(screen.queryByText("ページを再読み込みしてください")).toBeNull();
      expect(pendingLabel).not.toBeInTheDocument();
      if (name === "records")
        expect(
          screen.queryByText("この期間の記録はありません"),
        ).not.toBeInTheDocument();
      if (name === "items")
        expect(screen.queryByText("品目はありません")).not.toBeInTheDocument();
      if (name === "autoRecords")
        expect(
          screen.queryByText("自動記録の設定はありません"),
        ).not.toBeInTheDocument();
      await fireEvent.click(
        within(alert).getByRole("button", { name: "再試行" }),
      );
      await waitFor(() =>
        expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
      );
      for (const query of Object.values(queries)) {
        expect(query).toHaveBeenCalledTimes(query === queries[name] ? 2 : 1);
      }
    },
  );

  it("データ取得済みの再取得が失敗しても画面内のエラー枠を出さない", async () => {
    queries.items.mockResolvedValue([]);
    queries.records.mockResolvedValue(currentRecords);
    queries.autoRecords.mockResolvedValue([]);
    queries.summary.mockResolvedValue(summary);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    clients.push(client);
    render(CaloriePageFixture, { client });
    await waitFor(() => {
      for (const query of Object.values(queries)) {
        expect(query).toHaveBeenCalledTimes(1);
      }
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    for (const query of Object.values(queries)) {
      query.mockRejectedValueOnce(new Error("一時失敗"));
    }
    await client.refetchQueries();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
