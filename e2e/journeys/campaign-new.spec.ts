import { expect, test } from "../lib/test";
import { CAMPAIGN_NEW_PATH, defineCampaign } from "../submissions/test";

const LIST_PATH = "/admin/campaigns";

test("一覧の導線から作成画面へ移り、内容を確かめてキャンペーンを定義すると一覧へ戻る", async ({
  page,
  signIn,
}) => {
  await signIn("admin");
  await page.goto(LIST_PATH);

  await page.getByRole("link", { name: "キャンペーンを作成" }).click();
  await expect(page).toHaveURL(CAMPAIGN_NEW_PATH);
  await defineCampaign(page, "autumn-2030");

  await expect(page).toHaveURL(LIST_PATH);
});

test("定義した後に戻る操作で作成画面へ来ても一覧へ飛ばされず、続けて定義した 2 件目でも一覧へ移る", async ({
  page,
  signIn,
}) => {
  const code = page.getByRole("textbox", { name: "キャンペーンコード" });
  await signIn("admin");
  await page.goto(LIST_PATH);
  await page.getByRole("link", { name: "キャンペーンを作成" }).click();
  await expect(page).toHaveURL(CAMPAIGN_NEW_PATH);
  await defineCampaign(page, "autumn-2030");
  await expect(page).toHaveURL(LIST_PATH);
  await expect(page.getByRole("heading", { level: 1, name: "キャンペーン一覧" })).toBeVisible();

  await page.goBack();
  await expect(code).toHaveValue("");
  await expect(page).toHaveURL(CAMPAIGN_NEW_PATH);

  await defineCampaign(page, "winter-2030");
  await expect(page).toHaveURL(LIST_PATH);
  await expect(page.getByRole("heading", { level: 1, name: "キャンペーン一覧" })).toBeVisible();
});
