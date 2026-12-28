import {
  BULK_ISSUE_SCREEN,
  CLAIM_SCREEN,
  cookieOf,
  expect,
  holdSubmission,
  ISSUE_SCREEN,
  noticeOf,
  ORDER_SCREEN,
  openAnother,
  SCREENS,
  test,
  visibleButton,
  visibleText,
} from "./test";

for (const screen of SCREENS) {
  const { noun, role, submit, succeeded } = screen;

  test(`${noun}: 片方の記録が先なら、後のタブは送らず、先のタブだけが成立する`, async ({
    context,
    backend,
    signInAs,
  }) => {
    await signInAs(role);
    const first = await openAnother(context, screen);
    const second = await openAnother(context, screen);
    const held = await holdSubmission(first, screen);

    await submit(first);
    await held.reserve.release();
    await held.send.arrived;

    await submit(second);
    await expect(noticeOf(second, `前の${noun}の結果を確認できていません。`)).toBeVisible();
    expect((await backend.report()).sent).toHaveLength(0);

    await held.send.release();
    await expect(visibleText(first, succeeded)).toBeVisible();

    const { sent, completed } = await backend.report();
    expect(sent).toHaveLength(1);
    expect(completed).toHaveLength(1);
  });

  test(`${noun}: 両方の記録が先なら、どちらも送らず、もう一度送ると 1 件成立する`, async ({
    context,
    backend,
    signInAs,
  }) => {
    await signInAs(role);
    const tabs = [await openAnother(context, screen), await openAnother(context, screen)];
    const held = await Promise.all(tabs.map((tab) => holdSubmission(tab, screen)));

    for (const tab of tabs) await submit(tab);
    await Promise.all(held.map(({ reserve }) => reserve.arrived));
    const unrecorded = await cookieOf(context);
    await Promise.all(held.map(({ reserve }) => reserve.release(unrecorded)));

    await Promise.all(held.map(({ send }) => send.arrived));
    const recorded = await cookieOf(context);
    await Promise.all(held.map(({ send }) => send.release(recorded)));

    for (const tab of tabs) {
      await expect(
        noticeOf(tab, "ほかの画面と同時に送ろうとしたため、送っていません。"),
      ).toBeVisible();
    }
    expect((await backend.report()).sent).toHaveLength(0);

    const retried = await openAnother(context, screen);
    await submit(retried);
    await expect(visibleText(retried, succeeded)).toBeVisible();

    const { sent, completed } = await backend.report();
    expect(sent).toHaveLength(1);
    expect(completed).toHaveLength(1);
  });
}

for (const { screen, proceed } of [
  { screen: ORDER_SCREEN, proceed: "それでも注文する" },
  { screen: BULK_ISSUE_SCREEN, proceed: "それでも発行する" },
]) {
  const { noun, role, submit, succeeded } = screen;

  test(`${noun}: 別のタブで成立した後の古い画面は、続けると選ぶまで送らない`, async ({
    context,
    backend,
    signInAs,
  }) => {
    await signInAs(role);
    const old = await openAnother(context, screen);
    const current = await openAnother(context, screen);

    const acknowledged = current.waitForResponse("**/api/submissions/shown");
    await submit(current);
    await expect(visibleText(current, succeeded)).toBeVisible();
    await acknowledged;

    await submit(old);
    await expect(noticeOf(old, `別の画面で${noun}が成立しています`)).toBeVisible();
    expect((await backend.report()).sent).toHaveLength(1);

    await visibleButton(old, proceed).click();
    await expect(visibleText(old, succeeded)).toBeVisible();
    expect((await backend.report()).completed).toHaveLength(2);
  });
}

for (const screen of [CLAIM_SCREEN, ISSUE_SCREEN]) {
  const { noun, role, submit, succeeded } = screen;

  test(`${noun}: 別のタブで成立した後の古い画面からも、もう 1 件送れる`, async ({
    context,
    backend,
    signInAs,
  }) => {
    await signInAs(role);
    const tabs = [await openAnother(context, screen), await openAnother(context, screen)];

    for (const tab of tabs) {
      const acknowledged = tab.waitForResponse("**/api/submissions/shown");
      await submit(tab);
      await expect(visibleText(tab, succeeded)).toBeVisible();
      await acknowledged;
    }

    expect((await backend.report()).completed).toHaveLength(2);
  });
}
