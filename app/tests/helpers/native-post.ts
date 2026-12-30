import { expect, type Page, type Locator, type Route } from "@playwright/test";

export async function postOnce(page: Page, button: Locator, path: string) {
  const gate = Promise.withResolvers<void>();
  let count = 0;
  const match = (url: URL) => url.pathname === path;
  const send = async (route: Route) => {
    if (route.request().method() === "POST") {
      count++;
      await gate.promise;
    }
    await route.continue();
  };
  await page.route(match, send);
  try {
    await button.focus();
    await button.evaluate((node) => {
      if (node.matches('[data-testid="account-logout"]')) {
        window.addEventListener(
          "keyup",
          () => {
            window.addEventListener(
              "keyup",
              () => {
                const toggle = document.querySelector<HTMLButtonElement>(
                  '[data-testid="account-menu-toggle"]',
                )!;
                toggle.click();
                toggle.click();
                const next = document.querySelector<HTMLButtonElement>(
                  '[data-testid="account-logout"]',
                )!;
                next.focus();
                console.info(
                  "再表示:" +
                    String(
                      next !== node &&
                        document.activeElement === next &&
                        next.getAttribute("aria-disabled") === "true" &&
                        next.textContent?.trim() === "ログアウト中",
                    ),
                );
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
      window.addEventListener(
        "keyup",
        () =>
          window.addEventListener(
            "keydown",
            (event) => {
              if (event.key === "Enter")
                console.info(
                  "再押下:" +
                    String(
                      document.activeElement === node &&
                        node.getAttribute("aria-disabled") === "true",
                    ),
                );
            },
            { once: true },
          ),
        { once: true },
      );
    });
    await page.keyboard.press("Enter");
    await expect.poll(() => count).toBe(1);
    const repeated = page.waitForEvent("console", (message) =>
      message.text().startsWith("再押下:"),
    );
    const reopened =
      path === "/auth/logout"
        ? page.waitForEvent("console", (message) =>
            message.text().startsWith("再表示:"),
          )
        : undefined;
    await page.keyboard.press("Enter");
    expect((await repeated).text()).toBe("再押下:true");
    if (reopened) {
      expect((await reopened).text()).toBe("再表示:true");
      await page.keyboard.press("Enter");
    }
    const response = page.waitForResponse(
      (r) => match(new URL(r.url())) && r.request().method() === "POST",
    );
    gate.resolve();
    await response;
    expect(count).toBe(1);
  } finally {
    gate.resolve();
    await page.unroute(match, send);
  }
}
