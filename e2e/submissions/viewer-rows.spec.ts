import type { Page } from "@playwright/test";

import { SCREENS } from "../lib/screens";
import { changeNotice, comeBack, FILLED_REGION, REGION, VIEWER_CHANGED } from "../lib/test";
import { expect, test } from "./test";
import { VIEWER_ROWS, type ViewerRow } from "./viewer-rows";

const LAPSED = "ログインの状態が変わりました。";

function screenOf(name: string) {
  for (const screen of SCREENS) if ("name" in screen && screen.name === name) return screen;

  throw new Error(`画面の宣言がありません: ${name}`);
}

async function expectFilled(page: Page, { regions, frame = [] }: ViewerRow): Promise<void> {
  await expect(page.locator(`main ${FILLED_REGION}`)).toHaveCount(regions);
  for (const { place, inside } of frame) {
    await expect(page.locator(`${place} ${REGION} ${inside}`).first()).toBeAttached();
  }
}

async function expectDiscarded(page: Page, { entries }: ViewerRow, title: string): Promise<void> {
  await expect(changeNotice(page, title)).toHaveCount(1);
  await expect(page.locator(FILLED_REGION)).toHaveCount(0);
  if (entries.some((entry) => entry.includes("@breadcrumb"))) {
    await expect(page.locator('[data-slot="breadcrumb"]')).toHaveCount(0);
  }
}

// 接続を許す先は build で決まり、受け手を含まない。購読を始めると、違反として数えられる。
test.beforeEach(({ page }) =>
  page.route("**/api/inquiries/*/stream-ticket", (route) =>
    route.fulfill({ status: 404, json: { message: "" } }),
  ),
);

for (const row of VIEWER_ROWS) {
  const { path, signedIn = "user" } = screenOf(row.screen);

  test(`${row.screen}: 別の人に替わると、人ごとの中身がどの区画からも無くなる`, async ({
    page,
    signInAs,
    signInToRegister,
    subject,
  }) => {
    await (signedIn === "unregistered" ? signInToRegister() : signInAs(signedIn));
    await page.goto(path);
    await expectFilled(page, row);

    await signInAs(signedIn === "admin" ? "admin" : "user", `${subject}-other`);
    await comeBack(page);

    await expectDiscarded(page, row, VIEWER_CHANGED);
  });

  if (signedIn !== "admin") continue;

  test(`${row.screen}: 同じ人が管理者でなくなると、管理の中身がどの区画からも無くなる`, async ({
    page,
    signInAs,
  }) => {
    await signInAs("admin");
    await page.goto(path);
    await expectFilled(page, row);

    await signInAs("user");
    await comeBack(page);

    await expectDiscarded(page, row, LAPSED);
  });
}
