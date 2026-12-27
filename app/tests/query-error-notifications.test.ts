import { test, expect, type Page } from "@playwright/test";
import { advanceClockUntilVisible, isTrpcUrl } from "./helpers/common";

const timerFailure = `タイマー取得失敗。${"接続状態を確認してから再試行してください。".repeat(8)}`;
const searchFailure = `検索取得失敗。${"接続状態を確認してから再試行してください。".repeat(8)}`;
const scheduleFailure = `スケジュール取得失敗。${"接続状態を確認してから再試行してください。".repeat(8)}`;

async function routeFailures(page: Page, failures: Set<string>) {
  await page.route("**/healthcheck", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok" }),
    }),
  );
  await page.route("**/api/events", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: ": test\n\n",
    }),
  );
  await page.route("**/api/trpc/**", async (route) => {
    const request = route.request();
    const responses = new URL(request.url()).pathname
      .split("/")
      .at(-1)!
      .split(",")
      .map((procedure) => {
        if (request.method() !== "GET" || failures.has(procedure))
          return {
            error: {
              message:
                request.method() !== "GET"
                  ? "保存失敗"
                  : procedure === "timers.list"
                    ? timerFailure
                    : procedure === "tasks.searchPage"
                      ? searchFailure
                      : procedure === "schedules.list"
                        ? scheduleFailure
                        : "リスト取得失敗",
              code: -32603,
              data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
            },
          };
        if (procedure === "tasks.searchPage")
          return {
            result: {
              data: {
                tasks: [],
                page: 0,
                pageSize: 50,
                total: 0,
                hasPrevious: false,
                hasNext: false,
              },
            },
          };
        const data =
          procedure === "timers.list"
            ? { timers: [], serverTime: new Date().toISOString() }
            : procedure === "users.getPreferences"
              ? {}
              : procedure === "lists.list"
                ? [
                    {
                      id: 91001,
                      title: "通知確認リスト",
                      sortOrder: 1,
                      status: "active",
                      todoCount: 0,
                      lastUpdated: new Date().toISOString(),
                    },
                  ]
                : procedure === "tasks.listActive"
                  ? {
                      mode: "full",
                      tasks: [],
                      serverTime: new Date().toISOString(),
                    }
                  : [];
        return { result: { data } };
      });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(responses),
    });
  });
}

test("すべての取得に失敗したら旧範囲の空表示に代えて再試行を示す", async ({
  page,
}) => {
  const failures = new Set<string>();
  await routeFailures(page, failures);
  await page.goto("/");
  await page.getByTestId("list-item").first().click();
  const empty = page
    .locator("main")
    .getByText("タスクはありません", { exact: true });
  await expect(empty).toBeVisible();
  failures.add("tasks.listActive");
  await page.locator("header select").selectOption("all");
  const retry = page.locator("main").getByRole("button", { name: "再試行" });
  await expect(retry).toBeVisible({ timeout: 15000 });
  await expect(empty).toHaveCount(0);
  failures.clear();
  await retry.press("Enter");
  await expect(empty).toBeVisible();
  await expect(page.getByTestId("task-list-scroll")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    page.getByTestId("task-add-form").locator("textarea"),
  ).toBeFocused();
});

test("Query通知: cached dataの再取得失敗を通知する", async ({ page }) => {
  await page.clock.install();
  const failures = new Set<string>();
  await routeFailures(page, failures);
  await page.goto("/");
  const list = page
    .getByTestId("list-item")
    .filter({ hasText: "通知確認リスト" });
  await expect(list).toBeVisible();
  await page.getByRole("link", { name: "タイマー", exact: true }).click();
  await expect(page.getByTestId("timer-add-btn")).toBeVisible();
  await page.clock.fastForward(5 * 60 * 1000 + 1);
  failures.add("lists.list");
  await page.getByRole("link", { name: "タスク", exact: true }).click();
  await expect(list).toBeVisible();
  await expect(page.getByTestId("toast-error")).toContainText("リスト取得失敗");
});

test("Query通知: hashなし320px検索は失敗を結果の欄に示し、通知を重ねない", async ({
  page,
}) => {
  await page.clock.install();
  await page.setViewportSize({ width: 320, height: 800 });
  const failures = new Set(["lists.list", "tasks.searchPage"]);
  await routeFailures(page, failures);
  await page.goto("/");
  const listsFailure = page
    .getByRole("alert")
    .filter({ hasText: "リストを取得できませんでした" });
  await advanceClockUntilVisible(page, listsFailure, 1_000);
  await expect(page.getByTestId("toast-error")).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  await page.getByTestId("search-input").fill('未表示"[検索]');
  await advanceClockUntilVisible(
    page,
    page.locator("main").getByText("検索結果を取得できませんでした。"),
    1_000,
  );
  await expect(listsFailure).toHaveCount(0);
  await expect(page.getByTestId("toast-error")).toHaveCount(0);
  failures.delete("tasks.searchPage");
  const main = page.locator("main");
  await main.getByRole("button", { name: "再試行" }).press("Enter");
  await expect(main.getByText("該当するタスクはありません")).toBeVisible();
  await expect(main).toBeFocused();
  await expect(main).toHaveCSS("outline-offset", "-2px");
  await page.getByTestId("search-input").fill("");
  failures.delete("lists.list");
  await listsFailure.getByRole("button", { name: "再試行" }).press("Enter");
  await expect(page.getByTestId("list-item")).toBeVisible();
  await expect(page.locator("aside")).toBeFocused();
  await expect(page.locator("aside")).toHaveCSS("outline-offset", "-2px");
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("list-select-btn")).toBeFocused();
});

test("Query通知: 320pxでリストを開いた後に表示範囲を変えても、リストの取得失敗を本文に示す", async ({
  page,
}) => {
  await page.clock.install();
  await page.setViewportSize({ width: 320, height: 800 });
  const failures = new Set<string>();
  await routeFailures(page, failures);
  await page.goto("/");
  await page.getByTestId("list-select-btn").first().click();
  await expect(page).toHaveURL(/#91001$/);
  failures.add("lists.list");
  const listInputs: string[] = [];
  page.on("request", (request) => {
    if (isTrpcUrl(request.url(), "lists.list"))
      listInputs.push(new URL(request.url()).searchParams.get("input") ?? "");
  });
  const checked = page.waitForResponse("**/healthcheck");
  await page.getByLabel("表示範囲").selectOption({ label: "すべて" });
  const failure = page
    .locator("main")
    .getByRole("alert")
    .filter({ hasText: "リストを取得できませんでした" });
  await advanceClockUntilVisible(page, failure, 1_000);
  await expect(failure.getByRole("button", { name: "再試行" })).toBeVisible();
  expect(listInputs.join()).toContain('"all"');
  expect(listInputs.join()).not.toContain('"active"');
  await checked;
  // pyfltr: allow-comment — 通知は5秒で自動的に消える。消えるのを待って合格にしない。
  await expect(page.getByTestId("toast-error")).toHaveCount(0, {
    timeout: 1_000,
  });
});

test("Query通知: viewportだけの切替でも可視inlineへ通知を集約する", async ({
  page,
}) => {
  const gate = Promise.withResolvers<void>();
  await page.setViewportSize({ width: 320, height: 800 });
  await routeFailures(page, new Set(["lists.list"]));
  await page.route("**/api/trpc/**", async (route) => {
    if (new URL(route.request().url()).pathname.includes("lists.list"))
      await gate.promise;
    await route.fallback();
  });
  try {
    await page.goto("/");
    await expect(page.getByTestId("account-menu-toggle")).toBeEnabled();
    await page.getByTestId("search-input").fill("表示幅の切替");
    await expect(page.locator("main")).toBeVisible();
    gate.resolve();
    await expect(page.getByTestId("toast-error")).toContainText(
      "リスト取得失敗",
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(
      page.getByRole("alert").filter({
        hasText: "リストを取得できませんでした",
      }),
    ).toBeVisible();
    await expect(page.getByTestId("toast-error")).toHaveCount(0);
  } finally {
    gate.resolve();
  }
});

test("Query通知: ScheduleDialog再表示は既存observerの切替で旧通知を回収する", async ({
  page,
}) => {
  const gate = Promise.withResolvers<void>();
  const intercepted = Promise.withResolvers<void>();
  const failures = new Set(["schedules.list"]);
  await routeFailures(page, failures);
  await page.route("**/api/trpc/**", async (route) => {
    if (new URL(route.request().url()).pathname.includes("schedules.list")) {
      intercepted.resolve();
      await gate.promise;
    }
    await route.fallback();
  });
  try {
    await page.goto("/");
    await page.getByTestId("list-menu-btn").first().click();
    await page.getByTestId("list-schedules-btn").click();
    await intercepted.promise;
    const dialog = page.getByRole("dialog", { name: "定期TODO", exact: true });
    await dialog.getByRole("button", { name: "閉じる", exact: true }).click();
    gate.resolve();
    const toast = page
      .getByTestId("toast-error")
      .filter({ hasText: "スケジュール取得失敗" });
    await expect(toast).toBeVisible();
    await page.getByTestId("list-menu-btn").first().click();
    await page.getByTestId("list-schedules-btn").click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(toast).toHaveCount(0);
    failures.clear();
    await dialog.getByRole("button", { name: "再試行" }).press("Enter");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog.getByTestId("schedule-add-btn")).toBeFocused();
  } finally {
    gate.resolve();
  }
});

test("Query通知: ScheduleDialogのeditorだけを閉じても可視inlineへ通知を集約する", async ({
  page,
}) => {
  const gate = Promise.withResolvers<void>();
  const intercepted = Promise.withResolvers<void>();
  await routeFailures(page, new Set(["schedules.list"]));
  await page.route("**/api/trpc/**", async (route) => {
    if (new URL(route.request().url()).pathname.includes("schedules.list")) {
      intercepted.resolve();
      await gate.promise;
    }
    await route.fallback();
  });
  try {
    await page.goto("/");
    await page.getByTestId("list-menu-btn").first().click();
    await page.getByTestId("list-schedules-btn").click();
    await intercepted.promise;
    const dialog = page.getByTestId("schedule-dialog");
    await dialog.getByTestId("schedule-add-btn").click();
    await expect(dialog.getByTestId("schedule-title-input")).toBeVisible();
    gate.resolve();
    const toast = page
      .getByTestId("toast-error")
      .filter({ hasText: "スケジュール取得失敗" });
    await expect(toast).toBeVisible();
    await dialog
      .getByRole("button", { name: "キャンセル", exact: true })
      .press("Enter");
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(toast).toHaveCount(0);
  } finally {
    gate.resolve();
  }
});

test("Query通知: 画面外timerの旧toastを到達と復旧で回収しmutationは残す", async ({
  page,
}) => {
  await page.clock.install();
  const failures = new Set(["timers.list"]);
  await routeFailures(page, failures);
  await page.goto("/");
  const timerToast = page
    .getByTestId("toast-error")
    .filter({ hasText: "タイマー取得失敗" });
  await advanceClockUntilVisible(page, timerToast, 1_000);
  await page.getByPlaceholder("新しいリスト").fill("通知確認");
  await page.getByPlaceholder("新しいリスト").press("Enter");
  const mutationToast = page
    .getByTestId("toast-error")
    .filter({ hasText: "保存失敗" });
  await expect(mutationToast).toBeVisible();
  await page.getByRole("link", { name: "タイマー", exact: true }).click();
  const retry = page.getByRole("button", { name: "再試行" });
  await expect(retry).toBeVisible();
  await expect(timerToast).toHaveCount(0);
  await expect(mutationToast).toBeVisible();
  failures.clear();
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(timerToast).toHaveCount(0);
  await expect(mutationToast).toBeVisible();
});

test("Query通知は画面内の復旧と現在pathを尊重し、未指定Queryとmutationの通知を保つ", async ({
  page,
}) => {
  await page.clock.install();
  const failures = new Set(["timers.list"]);
  let healthchecks = 0;
  await page.route("**/healthcheck", async (route) => {
    healthchecks++;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok" }),
    });
  });
  await page.route("**/api/events", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: ": test\n\n",
    }),
  );
  await page.route("**/api/trpc/**", async (route) => {
    const request = route.request();
    const procedures = new URL(request.url()).pathname
      .split("/")
      .at(-1)!
      .split(",");
    const responses = procedures.map((procedure) => {
      if (request.method() !== "GET" || failures.has(procedure))
        return {
          error: {
            message:
              request.method() !== "GET"
                ? "保存失敗"
                : procedure === "users.getPreferences"
                  ? "設定取得失敗"
                  : "タイマー取得失敗",
            code: -32603,
            data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
          },
        };
      const data =
        procedure === "timers.list"
          ? { timers: [], serverTime: new Date().toISOString() }
          : procedure === "users.getPreferences"
            ? {}
            : procedure === "tasks.listActive"
              ? {
                  mode: "full",
                  tasks: [],
                  serverTime: new Date().toISOString(),
                }
              : [];
      return { result: { data } };
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(responses),
    });
  });
  await page.goto("/timers");
  const inline = page
    .getByRole("alert")
    .filter({ hasText: "タイマーを取得できませんでした" });
  await expect(inline).toBeVisible();
  await expect(inline.getByRole("button", { name: "再試行" })).toBeEnabled();
  await expect(page.getByTestId("toast-error")).toHaveCount(0);
  failures.clear();
  await inline.getByRole("button", { name: "再試行" }).click();
  await expect(inline).toHaveCount(0);
  await expect(page.getByTestId("toast-error")).toHaveCount(0);

  await page.getByRole("link", { name: "タスク", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  failures.add("timers.list");
  const fetched = page.waitForResponse((response) =>
    response.url().includes("timers.list"),
  );
  await page.clock.fastForward(60_001);
  await fetched;
  await expect(page.getByTestId("toast-error")).toContainText(
    "タイマー取得失敗",
  );
  expect(healthchecks).toBeGreaterThan(0);
  await page.getByTestId("toast-error").getByRole("button").click();
  failures.clear();
  failures.add("users.getPreferences");
  await page.goto("/timers");
  await expect(page.getByTestId("toast-error")).toContainText("設定取得失敗");
  await page.getByTestId("toast-error").getByRole("button").click();
  await page.getByTestId("timer-add-btn").click();
  await page.getByTestId("timer-name-input").fill("通知検証用");
  await page.getByTestId("timer-submit-btn").click();
  await expect(page.getByTestId("toast-error")).toContainText("保存失敗");
});

test("Query通知: 一時的な接続断では個別通知を出さず、6秒以内の回復なら案内も出さずに最新を取り直す", async ({
  page,
}) => {
  await page.clock.install();
  let unreachable = false;
  let listTitle = "接続断前のリスト";

  await page.route("**/healthcheck", async (route) => {
    if (unreachable) {
      await route.fulfill({ status: 502, body: "bad gateway" });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok" }),
    });
  });
  await page.route("**/api/events", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: ": test\n\n",
    }),
  );
  await page.route("**/api/trpc/**", async (route) => {
    if (unreachable) {
      await route.fulfill({ status: 502, body: "bad gateway" });
      return;
    }
    const procedures = new URL(route.request().url()).pathname
      .split("/")
      .at(-1)!
      .split(",");
    const responses = procedures.map((procedure) => {
      const data =
        procedure === "timers.list"
          ? { timers: [], serverTime: new Date().toISOString() }
          : procedure === "users.getPreferences"
            ? {}
            : procedure === "lists.list"
              ? [
                  {
                    id: 91001,
                    title: listTitle,
                    sortOrder: 1,
                    status: "active",
                    todoCount: 0,
                    lastUpdated: new Date().toISOString(),
                  },
                ]
              : procedure === "tasks.listActive"
                ? {
                    mode: "full",
                    tasks: [],
                    serverTime: new Date().toISOString(),
                  }
                : [];
      return { result: { data } };
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(responses),
    });
  });

  await page.goto("/");
  await expect(
    page.getByTestId("list-item").filter({ hasText: "接続断前のリスト" }),
  ).toBeVisible();

  unreachable = true;
  listTitle = "回復後のリスト";
  const firstFailedTimer = page.waitForResponse(
    (response) =>
      response.url().includes("timers.list") && response.status() === 502,
  );
  await page.clock.fastForward(60_001);
  await firstFailedTimer;

  const retriedFailedTimer = page.waitForResponse(
    (response) =>
      response.url().includes("timers.list") && response.status() === 502,
  );
  const failedHealth = page.waitForResponse(
    (response) =>
      response.url().includes("/healthcheck") && response.status() === 502,
  );
  await page.clock.fastForward(1_500);
  await retriedFailedTimer;
  await failedHealth;
  await expect(page.getByTestId("toast-error")).toHaveCount(0);
  await expect(page.getByTestId("connectivity-recovery-banner")).toHaveCount(0);

  unreachable = false;
  await page.clock.fastForward(2_000);
  await expect(
    page.getByTestId("list-item").filter({ hasText: "回復後のリスト" }),
  ).toBeVisible();
  await expect(page.getByTestId("toast-error")).toHaveCount(0);
  await expect(page.getByTestId("connectivity-recovery-banner")).toHaveCount(0);
});

test("Query通知: 接続中に複数のデータ取得が失敗したら右下の通知を1件にまとめる", async ({
  page,
}) => {
  await page.clock.install();
  const failures = new Set<string>();
  await routeFailures(page, failures);
  await page.goto("/");
  await expect(
    page.getByTestId("list-item").filter({ hasText: "通知確認リスト" }),
  ).toBeVisible();

  failures.add("lists.list");
  failures.add("timers.list");
  await page.clock.fastForward(60_001);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await expect(page.getByTestId("toast-error")).toHaveCount(1);
  await expect(page.getByTestId("toast-error")).toContainText(
    "複数のデータの取得",
  );
});

test("Query通知: タイマー画面でデータ表示後の短い接続断ではカードと表示を保ち、接続中の再取得失敗は右下通知で伝える", async ({
  page,
}) => {
  await page.clock.install();
  let mode: "ok" | "unreachable" | "server-error" = "ok";

  await page.route("**/healthcheck", async (route) => {
    if (mode === "unreachable") {
      await route.fulfill({ status: 502, body: "bad gateway" });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok" }),
    });
  });
  await page.route("**/api/events", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: ": test\n\n",
    }),
  );
  await page.route("**/api/trpc/**", async (route) => {
    if (mode === "unreachable") {
      await route.fulfill({ status: 502, body: "bad gateway" });
      return;
    }
    const procedures = new URL(route.request().url()).pathname
      .split("/")
      .at(-1)!
      .split(",");
    const responses = procedures.map((procedure) => {
      if (mode === "server-error" && procedure === "timers.list") {
        return {
          error: {
            message: timerFailure,
            code: -32603,
            data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
          },
        };
      }
      const data =
        procedure === "timers.list"
          ? {
              timers: [
                {
                  id: 92001,
                  name: "洗濯",
                  durationSeconds: 300,
                  remainingSeconds: 180,
                  ringSeconds: 30,
                  running: true,
                  startedAt: new Date().toISOString(),
                  expired: false,
                  ephemeral: false,
                  sortOrder: 1,
                },
              ],
              serverTime: new Date().toISOString(),
            }
          : {};
      return { result: { data } };
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(responses),
    });
  });

  await page.goto("/timers");
  await expect(page.getByText("洗濯")).toBeVisible();

  mode = "unreachable";
  const first502 = page.waitForResponse(
    (response) =>
      response.url().includes("timers.list") && response.status() === 502,
  );
  await page.clock.fastForward(60_001);
  await first502;
  const retry502 = page.waitForResponse(
    (response) =>
      response.url().includes("timers.list") && response.status() === 502,
  );
  const health502 = page.waitForResponse(
    (response) =>
      response.url().includes("/healthcheck") && response.status() === 502,
  );
  await page.clock.fastForward(1_500);
  await retry502;
  await health502;

  await expect(page.getByText("洗濯")).toBeVisible();
  await expect(page.getByText("タイマーを取得できませんでした。")).toHaveCount(
    0,
  );
  await expect(page.getByTestId("toast-error")).toHaveCount(0);
  await expect(page.getByTestId("connectivity-recovery-banner")).toHaveCount(0);

  mode = "ok";
  await page.clock.fastForward(2_000);
  await expect(page.getByText("洗濯")).toBeVisible();

  mode = "server-error";
  await page.clock.fastForward(60_001);
  await expect(page.getByText("洗濯")).toBeVisible();
  await expect(page.getByText("タイマーを取得できませんでした。")).toHaveCount(
    0,
  );
  await expect(page.getByTestId("toast-error")).toContainText(
    "タイマー取得失敗",
  );
});
