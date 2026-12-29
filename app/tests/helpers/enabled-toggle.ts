import { expect, type Locator } from "@playwright/test";
import { isTrpcUrl, waitForSuccessfulMutationResponse } from "./common";

export async function retryEnabledToggle(
  toggle: Locator,
  procedure: string,
  checked: boolean,
): Promise<void> {
  const page = toggle.page();
  await expect(toggle).toBeChecked({ checked });
  await page.route(
    (url) => isTrpcUrl(url.href, procedure),
    (route) => route.fulfill({ status: 500, body: "Service Unavailable" }),
    { times: 1 },
  );
  await toggle.press("Space");
  const toast = page.getByTestId("toast-error");
  await expect(toast).toBeVisible();
  await expect(toggle).toBeChecked({ checked });
  await toast.getByRole("button").click();
  await Promise.all([
    waitForSuccessfulMutationResponse(page, procedure),
    toggle.click(),
  ]);
  await expect(toggle).toBeChecked({ checked: !checked });
  expect(await page.pageErrors()).toEqual([]);
}
