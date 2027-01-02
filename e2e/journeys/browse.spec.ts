import { expect, test } from "../lib/test";
import { breakpointWidth, loadBreakpoints, VIEWPORT_HEIGHT } from "../lib/viewports";

/**
 * 商品を探して 1 件へ辿り着くまで。
 *
 * @remarks
 * 画面をまたぐ遷移は story では代替できません。部品単体が緑でも、組み合わせた導線が繋がって
 * いない状態は作れます。
 */

test("トップから一覧へ入り、1 件の詳細まで辿り着く", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("ようこそ");

  await page.getByRole("navigation").getByRole("link", { name: "商品", exact: true }).click();
  await expect(page).toHaveURL("/products");

  const link = page.getByRole("list", { name: "商品の一覧" }).getByRole("link").first();
  // 遷移先は一覧が組み立てた href そのもの。名前で照合しないのは、モックが口ごとに独立して応答を
  // 組み立てるためで、一覧の 1 件と詳細の 1 件が同じ商品を指す保証は契約の側に無い。
  const href = await link.getAttribute("href");

  await link.click();

  await expect(page).toHaveURL(new RegExp(`${href}$`));
  await expect(page.getByRole("heading", { level: 1 })).not.toBeEmpty();
});

test("絞り込みの条件が URL に残り、開き直しても同じ一覧になる", async ({ page }) => {
  await page.goto(`/products?keyword=${encodeURIComponent("鞄")}`);

  await expect(page.getByRole("searchbox", { name: "商品名・説明で探す" })).toHaveValue("鞄");

  await page.reload();

  await expect(page.getByRole("searchbox", { name: "商品名・説明で探す" })).toHaveValue("鞄");
});

test("脇に絞り込みを常設できる幅では、選んだ時点で一覧へ効く", async ({ page }) => {
  await page.goto("/products");

  const sidebar = page.getByRole("complementary", { name: "絞り込み条件" });

  await sidebar.getByRole("checkbox").first().check();

  await expect(page).toHaveURL(/categoryCodes=/);
  await expect(sidebar.getByRole("checkbox").first()).toBeChecked();
});

test("脇に領域を持てない幅では、overlay で組んだ条件が確定で一覧へ載る", async ({ page }) => {
  // 脇の領域を常設しない `lg` 未満の幅でだけ overlay が出る。
  await page.setViewportSize({ width: 720, height: 900 });
  await page.goto("/products");

  await page.getByRole("button", { name: "絞り込み" }).click();

  const sheet = page.getByRole("dialog", { name: "絞り込み" });
  await sheet.getByRole("checkbox").first().check();

  // overlay の中では選んだだけでは効かない。効くのは確定したときだけ。
  await expect(page).not.toHaveURL(/categoryCodes=/);

  await sheet.getByRole("button", { name: /^この条件で見る/ }).click();

  await expect(page).toHaveURL(/categoryCodes=/);
  await expect(sheet).toBeHidden();

  // overlay が積んだ 1 件は確定の結果で差し替わる。積み増すと、この戻る操作が 1 度空振りしてから
  // 条件が外れる。
  await page.goBack();

  await expect(page).not.toHaveURL(/categoryCodes=/);
});

test("存在しない経路が 404 の面になる", async ({ page }) => {
  const response = await page.goto("/この経路は存在しない");

  expect(response?.status()).toBe(404);
});

test("カートが引き出しで出る狭い幅で、一覧から数量を変えても、戻る 1 回で引き出しだけが閉じる", async ({
  page,
}) => {
  await page.setViewportSize({
    width: breakpointWidth(loadBreakpoints(), "md") - 1,
    height: VIEWPORT_HEIGHT,
  });
  await page.goto("/products");

  const drawer = page.getByRole("dialog", { name: "カート" });

  // 画面がつながる前に押した分は届かないことがある。遅れて開いたら、背面になったボタンは押さない。
  await expect(async () => {
    if (!(await drawer.isVisible())) {
      await page.getByRole("button", { name: /^カート .+を開く$/ }).click();
    }

    await expect(drawer).toBeVisible({ timeout: 2_000 });
  }).toPass();

  const increase = drawer.getByRole("button", { name: /を 1 つ増やす$/ }).first();

  const saved = page.waitForResponse(
    (response) => response.request().headers()["next-action"] !== undefined,
  );
  await increase.click();
  await saved;
  await expect(increase).not.toHaveAttribute("aria-disabled", "true");
  // 断られた送信では画面が更新されず、履歴も増えないので、何も確かめずに通ってしまう。
  await expect(drawer.getByRole("alert")).toHaveCount(0);
  await expect(drawer).toBeVisible();

  // 1 回で閉じること自体が判定である。数量の変更で履歴が増えると、ここは引き出しが開いたままになる。
  await page.goBack();

  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL("/products");
});

test("読み足しても終わりが見えたままの高い画面では、送らなくても、購入履歴を最後まで読む", async ({
  page,
  signIn,
}) => {
  const cursors: (string | null)[] = [];
  const codes: string[] = [];
  page.on("response", async (response) => {
    if (new URL(response.url()).pathname === "/api/purchases") {
      const { items, nextCursor } = await response.json();
      codes.push(...items.map((item: { code: string }) => item.code));
      cursors.push(nextCursor);
    }
  });
  await signIn();
  await page.setViewportSize({ width: 1280, height: 6000 });

  await page.goto("/purchases");

  await expect.poll(() => cursors.at(-1)).toBeNull();
  expect(cursors.length).toBeGreaterThan(1);
  await expect(page.locator(`main a[href="/purchases/${codes.at(-1)}"]`)).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
