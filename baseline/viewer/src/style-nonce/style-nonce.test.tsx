// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/design-system/overlay/dialog/dialog";

import { adoptStyleNonce } from "./style-nonce";

const holder = document.createElement("meta");
holder.setAttribute("property", "csp-nonce");
holder.nonce = "abc";

beforeEach(() => {
  document.head.append(holder);
  vi.spyOn(window.history, "back").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "");
  holder.remove();
  Reflect.deleteProperty(window, "__webpack_nonce__");
});

describe("adoptStyleNonce", () => {
  it("ページが受け取った nonce を、ダイアログが差し込む style に付ける", () => {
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
