import {
  advanceClockUntilVisible,
  cleanupTestList,
  restoreDraftButton,
  setupTestList,
  uniqueTestName,
} from "./helpers/common";
import {
  expectCalorieRecordPeriod,
  openCalories,
} from "./helpers/calorie-page";
import { test, expect } from "@playwright/test";

test("オフライン画面は接続回復時に自動再読み込みする", async ({ page }) => {
  const marker = `offline-marker-${uniqueTestName("e2e")}`;
  await page.route("**/healthcheck", async (route) => {
    await route.abort();
  });
  await page.goto("/offline.html");
  await page.evaluate((value) => {
    (window as typeof window & { __offlineMarker?: string }).__offlineMarker =
      value;
  }, marker);

  const blockedRequest = page.waitForRequest("**/healthcheck");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await blockedRequest;
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as typeof window & { __offlineMarker?: string })
            .__offlineMarker,
      ),
    )
    .toBe(marker);

  await page.unroute("**/healthcheck");
  const reloaded = page.waitForEvent("load");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await reloaded;
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as typeof window & { __offlineMarker?: string })
            .__offlineMarker,
      ),
    )
    .toBeUndefined();
  await expect(page).toHaveURL(/\/$/);
});

test("オフライン画面はonlineイベントなしでも回復から5秒以内に再読み込みする", async ({
  page,
}) => {
  await page.clock.install();
  const marker = `offline-poll-${uniqueTestName("e2e")}`;
  let blocked = 0;
  await page.route("**/healthcheck", async (route) => {
    blocked += 1;
    await route.abort();
  });
  await page.goto("/offline.html");
  await page.evaluate((value) => {
    (window as typeof window & { __offlineMarker?: string }).__offlineMarker =
      value;
  }, marker);
  for (const count of [2, 3]) {
    await page.clock.fastForward(5_000);
    await expect.poll(() => blocked).toBeGreaterThanOrEqual(count);
  }

  await page.unroute("**/healthcheck");
  const reloaded = page.waitForEvent("load");
  const checked = page.waitForRequest("**/healthcheck", { timeout: 1_500 });
  await page.clock.fastForward(5_000);
  await checked;
  await reloaded;
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as typeof window & { __offlineMarker?: string })
            .__offlineMarker,
      ),
    )
    .toBeUndefined();
  await expect(page).toHaveURL(/\/$/);
});

test("通信断で可視復帰しても、オフライン画面へ移らず表示中の画面とバナーを保つ", async ({
  page,
  context,
}) => {
  await page.clock.install();
  await Promise.all([
    page.goto("/"),
    page.waitForResponse((res) => res.url().includes("/api/trpc")),
  ]);
  const url = page.url();
  const marker = `screen-marker-${uniqueTestName("e2e")}`;
  await page.evaluate((value) => {
    (window as typeof window & { __screenMarker?: string }).__screenMarker =
      value;
  }, marker);

  await context.setOffline(true);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await advanceClockUntilVisible(
    page,
    page.getByTestId("connectivity-recovery-banner"),
    2_000,
  );
  await expect(page.getByText("オフラインです")).toHaveCount(0);
  expect(page.url()).toBe(url);
  expect(
    await page.evaluate(
      () =>
        (window as typeof window & { __screenMarker?: string }).__screenMarker,
    ),
  ).toBe(marker);

  await context.setOffline(false);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await expect(
    page.locator('[data-testid="connectivity-recovery-banner"]'),
  ).toHaveCount(0, { timeout: 15_000 });
});

test("到達不能の案内は再読み込みを促さず、回復すると可視復帰を待たずに数秒で消える", async ({
  page,
  context,
}) => {
  await page.clock.install();
  await Promise.all([
    page.goto("/"),
    page.waitForResponse((res) => res.url().includes("/api/trpc")),
  ]);
  const banner = page.getByTestId("connectivity-recovery-banner");

  await context.setOffline(true);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await advanceClockUntilVisible(page, banner, 2_000);
  await expect(banner.getByRole("button", { name: "再読み込み" })).toHaveCount(
    0,
  );
  await expect(
    banner.getByRole("button", { name: "認証画面を開く" }),
  ).toBeVisible();

  await context.setOffline(false);
  await expect(banner).toHaveCount(0, { timeout: 5_000 });
});

test("オフライン画面は応答の横取りでもonlineイベントなしで再読み込みする", async ({
  page,
}) => {
  await page.route("**/healthcheck", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<html><body>login</body></html>",
    });
  });
  await page.goto("/offline.html");
  await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
  await expect(page.getByText("オフラインです")).toHaveCount(0);
});

for (const scenario of ["期間切替なし", "期間切替後", "期間切替後・退避不能"]) {
  test(`記録追加欄の品目名を接続回復で守る（${scenario}）`, async ({
    page,
  }) => {
    await page.clock.install();
    await openCalories(page);
    const input = page.locator("#calorie-record-item");
    const draft = `認証前の品目名_${uniqueTestName("e2e")}`;
    if (scenario === "期間切替後・退避不能") {
      await page.evaluate(() => {
        Storage.prototype.setItem = () => {
          throw new DOMException("Storage full", "QuotaExceededError");
        };
      });
    }
    await input.fill(draft);
    await input.blur();
    if (scenario !== "期間切替なし") {
      const switchedAt = Date.now();
      await page.getByRole("button", { name: "前の30日" }).click();
      await expectCalorieRecordPeriod(page, 1, switchedAt);
      await expect(input).toHaveValue(draft);
    }
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.tagName))
      .not.toMatch(/^(INPUT|TEXTAREA|SELECT)$/);
    const original = page.url();
    await page.route("**/healthcheck**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<html><body>login</body></html>",
      }),
    );
    await page.route(
      (url) => url.pathname === "/calories",
      (route) =>
        route.request().isNavigationRequest()
          ? route.fulfill({
              contentType: "text/html; charset=utf-8",
              body: "<p>認証画面</p>",
            })
          : route.fallback(),
    );
    await page.evaluate(() => window.dispatchEvent(new Event("online")));

    const banner = page.getByTestId("connectivity-recovery-banner");
    if (scenario === "期間切替後・退避不能") {
      await advanceClockUntilVisible(
        page,
        banner.getByText("Wi-Fiなどの認証が必要です。"),
        1_500,
      );
      await expect(
        banner.getByRole("button", { name: "再読み込み" }),
      ).toHaveCount(0);
      await expect(input).toHaveValue(draft);
      const reset = page.waitForResponse((response) =>
        response.url().includes("calories.items"),
      );
      await page.unrouteAll();
      await reset;
      await expect(banner).toHaveCount(0, { timeout: 15_000 });
      await expect(input).toHaveValue(draft);
      return;
    }
    await advanceClockUntilVisible(
      page,
      page.getByText("認証画面", { exact: true }),
      1_500,
    );
    await page.unrouteAll();
    const reloadedAt = Date.now();
    await page.reload();
    await expect(page).toHaveURL(original);
    await expect(banner).toHaveCount(0);
    await restoreDraftButton(page).click();
    await expect(input).toHaveValue(draft);
    if (scenario === "期間切替後") {
      await expect(
        page.getByRole("button", { name: "次の30日" }),
      ).toBeEnabled();
      await expectCalorieRecordPeriod(page, 1, reloadedAt);
    }
  });
}

test.describe("入力中の応答の横取り", () => {
  const listName = `横取りテスト_${uniqueTestName("e2e")}`;

  test.beforeAll(async ({ browser }) => {
    await setupTestList(browser, listName);
  });

  test.afterAll(async ({ browser }) => {
    await cleanupTestList(browser, listName);
  });

  for (const operation of ["click", "tap"] as const) {
    test.describe(`操作が${operation}の場合`, () => {
      test.use({ hasTouch: operation === "tap" });

      test(`退避できない入力の横取りでは、次の${operation}で認証画面の別ウィンドウを自動で開き、回復すると閉じて入力を保つ`, async ({
        page,
        context,
      }) => {
        await page.clock.install();
        await Promise.all([
          page.goto("/"),
          page.waitForResponse((res) => res.url().includes("/api/trpc")),
        ]);
        await page.click(
          `[data-testid="list-select-btn"]:has-text("${listName}")`,
        );
        await page
          .locator('[data-testid="task-add-form"]')
          .waitFor({ timeout: 15_000 });
        const input = page.locator('textarea[placeholder*="タスクを追加"]');
        const typed = `入力中_${uniqueTestName("e2e")}`;
        await input.fill(typed);
        await page
          .getByTestId("task-add-form")
          .locator('input[type="file"]')
          .setInputFiles({
            name: "memo.txt",
            mimeType: "text/plain",
            buffer: Buffer.from("a"),
          });
        await page.evaluate(() => {
          Object.defineProperty(navigator, "userActivation", {
            configurable: true,
            value: { isActive: false, hasBeenActive: true },
          });
        });

        for (const pattern of ["**/healthcheck**", "**/api/trpc/**"]) {
          await context.route(pattern, async (route) => {
            await route.fulfill({
              status: 200,
              contentType: "text/html",
              body: "<html><body>login</body></html>",
            });
          });
        }
        const failedQuery = page.waitForResponse(
          (res) =>
            res.url().includes("/api/trpc") &&
            (res.headers()["content-type"] ?? "").includes("text/html"),
        );
        await page.evaluate(() => {
          document.dispatchEvent(new Event("visibilitychange"));
          window.dispatchEvent(new Event("visibilitychange"));
        });
        await failedQuery;
        const banner = page.getByTestId("connectivity-recovery-banner");
        const message = banner.getByText("Wi-Fiなどの認証が必要です。");
        await advanceClockUntilVisible(page, message, 1_500);
        await expect(banner).not.toContainText("再読み込み");
        await expect(page.getByTestId("toast-error")).toHaveCount(0);
        expect(context.pages()).toHaveLength(1);
        await context.unroute("**/api/trpc/**");

        const [popup] = await Promise.all([
          context.waitForEvent("page"),
          operation === "tap" ? message.tap() : message.click(),
        ]);
        await expect(popup).toHaveURL(/\/healthcheck$/);

        await context.unroute("**/healthcheck**");
        await page.clock.fastForward(2_000);
        await expect(banner).toHaveCount(0, { timeout: 10_000 });
        await expect
          .poll(() => popup.isClosed(), { timeout: 10_000 })
          .toBe(true);
        await expect(input).toHaveValue(typed);
      });
    });
  }

  for (const dirty of [false, true]) {
    test(`認証画面への自動再読み込みと復元（入力${dirty ? "あり" : "なし"}）`, async ({
      page,
    }) => {
      await page.clock.install();
      await page.goto("/");
      await page.click(
        `[data-testid="list-select-btn"]:has-text("${listName}")`,
      );
      const input = page.getByTestId("task-add-form").locator("textarea");
      await input.focus();
      const typed = dirty ? "認証前の下書き" : "";
      if (dirty) await input.fill(typed);
      const original = page.url();
      await page.route("**/healthcheck**", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: "<html><body>login</body></html>",
        }),
      );
      await page.route(
        (url) => url.pathname === "/",
        async (route) => {
          if (!route.request().isNavigationRequest()) return route.fallback();
          await route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: "<p>認証画面</p>",
          });
        },
      );
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await advanceClockUntilVisible(
        page,
        page.getByText("認証画面", { exact: true }),
        1_500,
      );
      await page.unrouteAll();
      await page.reload();
      await expect(page).toHaveURL(original);
      await expect(input).toHaveValue("");
      await expect(
        page.getByTestId("connectivity-recovery-banner"),
      ).toHaveCount(0);
      await expect(restoreDraftButton(page)).toHaveCount(dirty ? 1 : 0);
      if (dirty) await restoreDraftButton(page).click();
      await expect(input).toHaveValue(typed);
    });
  }

  for (const searching of [false, true]) {
    test(`タスク追加フォームが${searching ? "検索中で隠れていても" : "検索をやめた後でも"}、認証画面への自動再読み込みの後に下書きを戻す`, async ({
      page,
    }) => {
      await page.clock.install();
      await page.goto("/");
      await page.click(
        `[data-testid="list-select-btn"]:has-text("${listName}")`,
      );
      const input = page.getByTestId("task-add-form").locator("textarea");
      const typed = `検索の切替認証前の下書き_${uniqueTestName("e2e")}`;
      await input.fill(typed);
      const search = page.getByTestId("search-input");
      await search.fill("検索の切替");
      await expect(page.getByTestId("task-add-form")).toBeHidden();
      if (!searching) {
        await search.fill("");
        await expect(input).toHaveValue(typed);
      }
      await search.blur();
      await expect(page).toHaveURL(searching ? /#\d+\?q=/ : /#\d+$/);
      const original = page.url();
      await page.route("**/healthcheck**", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: "<html><body>login</body></html>",
        }),
      );
      await page.route(
        (url) => url.pathname === "/",
        async (route) => {
          if (!route.request().isNavigationRequest()) return route.fallback();
          await route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: "<p>認証画面</p>",
          });
        },
      );
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await advanceClockUntilVisible(
        page,
        page.getByText("認証画面", { exact: true }),
        1_500,
      );
      await page.unrouteAll();
      await page.reload();
      await expect(page).toHaveURL(original);
      if (searching) {
        await expect(search).toHaveValue("検索の切替");
        await search.fill("");
      }
      await restoreDraftButton(page).click();
      await expect(input).toHaveValue(typed);
    });
  }

  test("横取りでも認証画面が自動で通過すれば、画面を遷移せずエラー通知も出さずに回復する", async ({
    page,
    context,
  }) => {
    await Promise.all([
      page.goto("/"),
      page.waitForResponse((res) => res.url().includes("/api/trpc")),
    ]);
    const listButton = page.locator(
      `[data-testid="list-select-btn"]:has-text("${listName}")`,
    );
    await expect(listButton).toBeVisible();
    const marker = `silent-pass-${uniqueTestName("e2e")}`;
    await page.evaluate((value) => {
      (window as typeof window & { __screenMarker?: string }).__screenMarker =
        value;
    }, marker);

    let passed = false;
    await context.route("**/__test-portal-pass", async (route) => {
      passed = true;
      await route.fulfill({ status: 204 });
    });
    for (const pattern of ["**/healthcheck**", "**/api/trpc/**"]) {
      await context.route(pattern, async (route) => {
        if (passed) {
          await route.continue();
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: "text/html",
          body: '<html><body>login<script>fetch("/__test-portal-pass")</script></body></html>',
        });
      });
    }
    const failedQuery = page.waitForResponse(
      (res) =>
        res.url().includes("/api/trpc") &&
        (res.headers()["content-type"] ?? "").includes("text/html"),
    );
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await failedQuery;

    const recoveredQuery = page.waitForResponse(
      (res) =>
        passed &&
        res.url().includes("/api/trpc") &&
        res.status() === 200 &&
        (res.headers()["content-type"] ?? "").includes("application/json"),
      { timeout: 20_000 },
    );
    await expect.poll(() => passed, { timeout: 15_000 }).toBe(true);
    await recoveredQuery;
    await expect(listButton).toBeVisible();
    await expect(page.getByTestId("connectivity-recovery-banner")).toHaveCount(
      0,
    );
    await expect(page.getByTestId("toast-error")).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          (window as typeof window & { __screenMarker?: string })
            .__screenMarker,
      ),
    ).toBe(marker);
  });
});
