import { expect, test, type Locator } from "@playwright/test";

import {
  PAGE_NAMES,
  getRootOverflow,
  openPage,
  requireBoundingBox,
  verifyScrollAreaScrollsAlone,
} from "./helpers/page-scroll";
import {
  expectStubbedPageReady,
  installAiStubs,
} from "./helpers/translate-page";

const UNREACHABLE_RECHECK_INTERVAL_MS = 2_000;

test.describe("page scroll", () => {
  test("4画面で文書ルートが縦スクロールしない", async ({ page }) => {
    for (const name of PAGE_NAMES) {
      await openPage(page, name);
      expect(await getRootOverflow(page), name).toBeLessThanOrEqual(0);
    }
  });

  test("ヘッダー右端の操作の横位置が4画面で一致する", async ({ page }) => {
    let expectedX: number | undefined;
    for (const name of PAGE_NAMES) {
      await openPage(page, name);
      const box = await requireBoundingBox(
        page.getByTestId("account-menu-toggle"),
      );
      if (expectedX === undefined) expectedX = box.x;
      else expect(box.x, name).toBeCloseTo(expectedX, 1);
    }
  });

  test("通常の本文は中央で最大1024px、設定の区画は見出しの下いっぱいに広がる", async ({
    page,
  }) => {
    for (const name of ["tasks", "timers", "calories", "settings"] as const) {
      if (name === "settings") {
        await page.goto("/account/security");
        await expect(page.getByTestId("account-menu-toggle")).toBeEnabled();
      } else await openPage(page, name);
      const area = page.getByTestId("page-scroll-area");
      for (const width of [360, 768, 1023, 1024, 1025, 1279, 1280, 1600]) {
        await page.setViewportSize({ width, height: 800 });
        const box = await requireBoundingBox(area.getByTestId("page-body"));
        const available = await area.evaluate((el) => el.clientWidth);
        expect(box.width, name).toBe(Math.min(available, 1024));
        expect(box.x * 2 + box.width, name).toBeCloseTo(available);
        if (name === "tasks") continue;
        const heading = await requireBoundingBox(
          page.getByRole("heading", { level: 1 }),
        );
        const left = box.x + (width < 640 ? 12 : 16);
        expect(heading.x, name).toBe(left);
        if (name === "settings") {
          const status = await requireBoundingBox(
            page.getByTestId("password-status"),
          );
          const input = await requireBoundingBox(
            page.getByTestId("new-password"),
          );
          if (width >= 768) {
            expect(input.x).toBeGreaterThan(status.x + status.width);
            const confirm = await requireBoundingBox(
              page.getByTestId("new-password-confirm"),
            );
            expect(confirm.x + confirm.width).toBeGreaterThan(available / 2);
          } else {
            expect(input.y).toBeGreaterThan(status.y + status.height);
          }
        }
        if (name === "settings" || name === "calories") {
          const sections =
            name === "settings"
              ? page.locator("main section")
              : page.locator(
                  'section[aria-labelledby="calorie-summary-title"]',
                );
          await expect(sections).toHaveCount(name === "settings" ? 3 : 1);
          for (const section of await sections.all()) {
            const bounds = await requireBoundingBox(section);
            expect(bounds.x, name).toBe(left);
            expect(bounds.x + bounds.width, name).toBe(available - left);
          }
        }
      }
    }
  });

  test("ヘッダー下の領域だけがスクロールする", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 400 });
    await openPage(page, "calories");
    await verifyScrollAreaScrollsAlone(page);
  });

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 320, height: 800 },
  ]) {
    for (const name of PAGE_NAMES) {
      test(`同時バナーがヘッダーとタイマー追加を覆わない（${name}、幅${viewport.width}）`, async ({
        page,
      }) => {
        test.setTimeout(120_000);
        await page.clock.install();
        await page.setViewportSize(viewport);
        await installAiStubs(page);
        let unhealthy = false;
        const newVersion = "e2e-banner-layout-new-version";
        let reportNewVersion = false;
        await page.route("**/__data.json*", async (route) => {
          if (!reportNewVersion) return route.continue();
          const response = await route.fetch();
          await route.fulfill({
            response,
            headers: {
              ...response.headers(),
              "x-sveltekit-version": newVersion,
            },
          });
        });
        await page.route("**/healthcheck", (route) =>
          route.fulfill({
            status: unhealthy ? 503 : 200,
            json: { status: unhealthy ? "offline" : "ok" },
          }),
        );

        async function expectUncovered(locator: Locator) {
          await expect(locator).toBeVisible();
          await expect
            .poll(() =>
              locator.evaluate((element) => {
                const box = element.getBoundingClientRect();
                const hit = document.elementFromPoint(
                  box.x + box.width / 2,
                  box.y + box.height / 2,
                );
                return hit !== null && element.contains(hit);
              }),
            )
            .toBe(true);
        }

        const otherName = name === "tasks" ? "timers" : "tasks";
        await openPage(page, otherName);
        await page.getByTestId(`header-nav-${name}`).click();
        await expect
          .poll(() => new URL(page.url()).pathname)
          .toBe(name === "tasks" ? "/" : `/${name}`);
        if (name === "translate") await expectStubbedPageReady(page);
        const timerDialog = page.getByRole("dialog", {
          name: /^(?:一時)?タイマーの追加$/,
        });
        if (name === "timers") {
          await page.getByTestId("timer-add-btn").click();
          await expect(timerDialog).toBeVisible();
        } else {
          const input =
            name === "tasks"
              ? page.getByTestId("search-input")
              : name === "translate"
                ? page.getByTestId("translate-source-input")
                : page.locator("#calorie-record-datetime");
          await expect(input).toBeEnabled();
          await input.focus();
          await expect(input).toBeFocused();
        }
        reportNewVersion = true;
        await Promise.all([
          page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname.endsWith("/__data.json") &&
              response.headers()["x-sveltekit-version"] === newVersion,
          ),
          page
            .getByTestId(`header-nav-${otherName}`)
            .dispatchEvent("mouseover"),
        ]);
        unhealthy = true;
        await Promise.all([
          page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === "/healthcheck" &&
              response.status() === 503,
          ),
          page.evaluate(() => window.dispatchEvent(new Event("online"))),
        ]);
        const update = page.getByTestId("update-banner");
        const connectivity = page.getByTestId("connectivity-recovery-banner");
        await expect(update).toBeVisible();
        await expect
          .poll(async () => {
            await page.clock.fastForward(UNREACHABLE_RECHECK_INTERVAL_MS);
            return connectivity.isVisible();
          })
          .toBe(true);
        if (name === "timers") {
          await page.keyboard.press("Escape");
          await expect(timerDialog).not.toBeVisible();
          await expect(page.getByTestId("timer-add-btn")).toBeFocused();
        }

        const updateBox = await requireBoundingBox(update);
        const connectivityBox = await requireBoundingBox(connectivity);
        const headerBox = await requireBoundingBox(page.locator("header"));
        const contentArea = page.getByTestId("page-scroll-area");
        const scrollBox = await requireBoundingBox(contentArea);
        expect(connectivityBox.y, name).toBeGreaterThanOrEqual(
          updateBox.y + updateBox.height,
        );
        expect(headerBox.y, name).toBeGreaterThanOrEqual(
          connectivityBox.y + connectivityBox.height,
        );
        expect(scrollBox.y, name).toBeGreaterThanOrEqual(
          headerBox.y + headerBox.height,
        );
        expect(await getRootOverflow(page), name).toBeLessThanOrEqual(0);
        await expectUncovered(page.getByTestId(`header-nav-${name}`));

        if (name === "timers") {
          await expectUncovered(
            page.getByRole("heading", { name: "タイマー", exact: true }),
          );
          await expectUncovered(page.getByTestId("account-menu-toggle"));
          const primaryAdd = page.getByTestId("timer-add-btn");
          await expect(primaryAdd).toBeFocused();
          await page.keyboard.press("Shift+Tab");
          await expect(page.locator("header :focus")).toHaveCount(1);
          await expectUncovered(page.locator("header :focus"));
          await page.keyboard.press("Tab");
          await expect(primaryAdd).toBeFocused();
          await expectUncovered(primaryAdd);
          const addIds =
            viewport.width === 320
              ? ["timer-add-btn"]
              : ["timer-add-btn", "timer-add-ephemeral-btn"];
          for (const id of addIds) {
            const add = page.getByTestId(id);
            await expectUncovered(add);
            await add.click();
            await expect(timerDialog).toBeVisible();
            await page.keyboard.press("Escape");
            await expect(timerDialog).not.toBeVisible();
            await expect(add).toBeFocused();
          }
        }
      });
    }
  }
});
