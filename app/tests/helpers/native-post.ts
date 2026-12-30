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
    await page.keyboard.press("Enter");
    expect((await repeated).text()).toBe("再押下:true");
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
