// @vitest-environment jsdom

import { waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

it("画面を起動すると、応答の nonce を、ダイアログが差し込む style に付ける", async () => {
  document.head.innerHTML = '<meta property="csp-nonce" nonce="abc">';
  document.body.innerHTML = '<div id="root"></div>';

  await import("./main");

  await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  await waitFor(() =>
    expect(document.head.querySelector("style[nonce]")?.getAttribute("nonce")).toBe("abc"),
  );
});
