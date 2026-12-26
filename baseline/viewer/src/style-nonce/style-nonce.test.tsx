// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/design-system/overlay/dialog/dialog";

import { adoptStyleNonce } from "./style-nonce";

afterEach(() => {
  document.head.replaceChildren();
});

describe("adoptStyleNonce", () => {
  it("ページが受け取った nonce を、ダイアログが差し込む style に付ける", () => {
    document.head.innerHTML = '<meta property="csp-nonce" nonce="abc">';
    adoptStyleNonce(window);

    render(
      <Dialog open={true}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>題</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const styles = [...document.head.querySelectorAll("style")];

    expect(styles.length).toBeGreaterThan(0);
    expect(styles.map((style) => style.getAttribute("nonce"))).toEqual(styles.map(() => "abc"));
  });
});
