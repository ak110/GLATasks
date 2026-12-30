import { postOnce } from "./helpers/native-post.ts";
import { test, expect } from "@playwright/test";
import {
  addTask,
  cleanupTestList,
  createListFromPage,
  makeContextOptions,
  uniqueTestName,
} from "./helpers/common";
import { logoutHistoryTest } from "./helpers/logout-history-diagnostics.ts";

const TEST_USER = "e2etest";
const TEST_PASSWORD = "e2etestpass123";

test.describe("未ログイン状態", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("認証画面は各テーマの拡大相当の高さで先頭と操作へスクロールできる", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 225 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      for (const route of [
        "/auth/login",
        "/auth/regist_user",
        "/auth/recover",
      ]) {
        await page.goto(route);
        await expect(page.getByTestId("passkey-submit")).toBeEnabled();
        if (colorScheme === "dark")
          await expect(page.locator("html")).toHaveClass(/dark/);
        const heading = page.getByRole("heading", { level: 1 });
        await heading.scrollIntoViewIfNeeded();
        await expect(heading).toBeInViewport();
        const box = await heading.boundingBox();
        expect(box?.y).toBeGreaterThanOrEqual(0);
        await page.screenshot({
          path: testInfo.outputPath(
            `${route.split("/").at(-1)}-${colorScheme}-zoom.png`,
          ),
        });
        await page.getByTestId("passkey-submit").scrollIntoViewIfNeeded();
        await expect(page.getByTestId("passkey-submit")).toBeInViewport();
      }
    }
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 360, height: 800 },
    ]) {
      await page.setViewportSize(viewport);
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        for (const route of [
          "/auth/login",
          "/auth/regist_user",
          "/auth/recover",
        ]) {
          await page.goto(route);
          await expect(page.getByTestId("passkey-submit")).toBeEnabled();
          if (colorScheme === "dark")
            await expect(page.locator("html")).toHaveClass(/dark/);
          else await expect(page.locator("html")).not.toHaveClass(/dark/);
          await page.screenshot({
            path: testInfo.outputPath(
              `${route.split("/").at(-1)}-${viewport.width}-${colorScheme}.png`,
            ),
            fullPage: true,
          });
        }
      }
    }
  });

  test("/ にアクセスするとログインページへリダイレクト", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/auth\/login/);
  });

  test("正しい資格情報でログインすると / へリダイレクト", async ({ page }) => {
    await page.goto("/auth/login");
    await page.fill('[name="user"]', TEST_USER);
    await page.fill('[name="password"]', TEST_PASSWORD);
    await Promise.all([
      page.waitForURL("/"),
      page.click('button[type="submit"]'),
    ]);
  });

  test("未ログインで開いた画面へ、ログイン後に戻る", async ({ page }) => {
    await page.goto("/share/ingest?text=e2e&in_popup=1");
    await expect(page).toHaveURL(/\/auth\/login\?returnTo=/);
    await page.fill('[name="user"]', TEST_USER);
    await page.fill('[name="password"]', TEST_PASSWORD);
    await Promise.all([
      page.waitForURL("/share/ingest?text=e2e&in_popup=1"),
      page.click('button[type="submit"]'),
    ]);
  });

  test("登録画面を経由してログインしても、未ログインで開いた画面へ戻る", async ({
    page,
  }) => {
    await page.goto("/share/ingest?text=e2e&in_popup=1");
    await expect(page).toHaveURL(/\/auth\/login\?returnTo=/);
    await page.getByRole("link", { name: "登録" }).click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/auth/regist_user" &&
        url.searchParams.has("returnTo"),
    );
    await page.getByRole("link", { name: "ログイン" }).click();
    await expect(page).toHaveURL(/\/auth\/login\?returnTo=/);
    await page.fill('[name="user"]', TEST_USER);
    await page.fill('[name="password"]', TEST_PASSWORD);
    await Promise.all([
      page.waitForURL("/share/ingest?text=e2e&in_popup=1"),
      page.click('button[type="submit"]'),
    ]);
  });

  test("誤った資格情報でログインするとエラーメッセージ表示", async ({
    page,
  }) => {
    await page.goto("/auth/login");
    await page.fill('[name="user"]', TEST_USER);
    await page.fill('[name="password"]', "wrongpassword");
    await page.click('button[type="submit"]');
    await expect(page.locator("text=ユーザーIDまたはパスワード")).toBeVisible();
  });
});

test("パスワードの失敗が続くと残り秒数を示し、待った後に正しいパスワードで入れる", async ({
  browser,
}, testInfo) => {
  const owner = await browser.newContext(
    makeContextOptions({
      storageState: { cookies: [], origins: [] },
      extraHTTPHeaders: {
        "X-Forwarded-For": `203.0.113.${10 + testInfo.retry}`,
      },
    }),
  );
  const attacker = await browser.newContext(
    makeContextOptions({
      storageState: { cookies: [], origins: [] },
      extraHTTPHeaders: {
        "X-Forwarded-For": `203.0.113.${20 + testInfo.retry}`,
      },
    }),
  );
  const name = uniqueTestName("wait")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 32);
  const password = "wait-password-1";
  try {
    const page = await owner.newPage();
    await page.goto("/auth/regist_user");
    await page.fill('[name="user_id"]', name);
    await page.fill('[name="password"]', password);
    await page.fill('[name="password_confirm"]', password);
    await expect(page.getByTestId("passkey-submit")).toBeEnabled();
    await postOnce(
      page,
      page.locator('form button[type="submit"]'),
      "/auth/regist_user",
    );
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await page.getByTestId("account-menu-toggle").click();
    await postOnce(page, page.getByTestId("account-logout"), "/auth/logout");
    await expect(page).toHaveURL(/\/auth\/login/);

    async function attempt(user: string) {
      return (
        await attacker.request.post("/auth/login", {
          form: { user, password: "wrong-password" },
          maxRedirects: 0,
          headers: { Accept: "text/html" },
        })
      ).status();
    }
    for (let i = 0; i < 5; i++) expect(await attempt(name)).toBe(401);
    expect(await attempt(name.toUpperCase())).toBe(429);
    for (const wait of [1_100, 2_100]) {
      await page.waitForTimeout(wait);
      expect(await attempt(name)).toBe(401);
    }

    await page.fill('[name="user"]', name);
    await page.fill('[name="password"]', password);
    await postOnce(
      page,
      page.locator('form button[type="submit"]'),
      "/auth/login",
    );
    const wait = page.getByTestId("login-wait");
    await expect(wait).toHaveText(/あと\d+秒/);
    await expect(page.getByRole("status")).toHaveText(/あと\d+秒/);
    await expect(page.locator('[name="user"]')).toHaveValue(name);
    const submit = page.locator('form button[type="submit"]');
    await page.setViewportSize({ width: 320, height: 800 });
    await expect(submit).toBeDisabled();
    const waitingBox = await submit.boundingBox();
    await page.screenshot({
      path: testInfo.outputPath("login-wait.png"),
      fullPage: true,
    });
    await expect(submit).toBeEnabled();
    await expect(page.getByRole("status")).toHaveText("もう一度試せます。");
    expect(await submit.boundingBox()).toEqual(waitingBox);
    await page.fill('[name="password"]', password);
    await submit.click();
    await expect(page).toHaveURL((url) => url.pathname === "/");
  } finally {
    await owner.close();
    await attacker.close();
  }
});

test.describe("ログイン済み状態", () => {
  test("ログアウトするとログインページへリダイレクト", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("account-menu-toggle").click();
    await page.click('button[type="submit"]:has-text("ログアウト")');
    await expect(page).toHaveURL(/\/auth\/login/);
  });

  logoutHistoryTest(
    "ログアウトしてから戻っても、ログイン中の画面の内容を表示しない",
    async ({ playwright, browser, baseURL, logoutHistory }) => {
      const listName = uniqueTestName("bfcache");
      const taskText = uniqueTestName("bfcache-task");
      const bfcacheBrowser = await playwright.chromium.launch({
        channel: "chromium",
        ignoreDefaultArgs: ["--disable-back-forward-cache"],
      });
      logoutHistory.deferCleanup(() => bfcacheBrowser.close());
      logoutHistory.deferCleanup(() => cleanupTestList(browser, listName));
      const context = await bfcacheBrowser.newContext({
        baseURL,
        ignoreHTTPSErrors: true,
        storageState: { cookies: [], origins: [] },
      });
      const page = await context.newPage();
      await logoutHistory.watch(page);
      logoutHistory.start("open-login");
      await page.goto("/auth/login");
      await logoutHistory.finish();
      logoutHistory.start("login");
      await page.fill('[name="user"]', TEST_USER);
      await page.fill('[name="password"]', TEST_PASSWORD);
      const protectedDocument = page.waitForResponse(
        (response) =>
          response.request().isNavigationRequest() &&
          new URL(response.url()).pathname === "/" &&
          response.ok(),
      );
      await Promise.all([
        page.waitForURL("/"),
        page.waitForResponse((res) => res.url().includes("/api/trpc")),
        page.click('button[type="submit"]'),
      ]);
      expect((await protectedDocument).headers()["cache-control"]).toBe(
        "no-store",
      );
      await logoutHistory.finish();
      await createListFromPage(page, listName);
      await addTask(page, taskText);
      await expect(page.getByText(taskText, { exact: true })).toBeVisible();

      logoutHistory.start("logout");
      const logout = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/auth/logout" &&
          response.request().method() === "POST",
      );
      await page.getByTestId("account-menu-toggle").click();
      await page.getByTestId("account-logout").click();
      expect((await logout).status()).toBe(302);
      await expect(page).toHaveURL(/\/auth\/login/);
      await logoutHistory.finish();

      logoutHistory.start("back");
      await page.goBack({ waitUntil: "commit" });
      await expect(page).toHaveURL(/\/auth\/login/);
      await expect(page.getByText(taskText)).toHaveCount(0);
      await expect(page.getByText("is not valid JSON")).toHaveCount(0);
      await logoutHistory.finish();
    },
  );
});
