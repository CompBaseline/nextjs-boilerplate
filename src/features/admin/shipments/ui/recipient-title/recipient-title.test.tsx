// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { RecipientTitle } from "./recipient-title";

const TITLE_ID = "title-1";

describe("RecipientTitle", () => {
  it("購入者の識別子を、宛先として出す", () => {
    render(<RecipientTitle userId="user-1" />);

    expect(screen.getByText("宛先")).toBeVisible();
    expect(screen.getByText("user-1")).toBeVisible();
  });

  it("渡した id を、見出しの要素に付ける", () => {
    render(<RecipientTitle id={TITLE_ID} userId="user-1" />);

    expect(document.getElementById(TITLE_ID)).toHaveTextContent(/^宛先 ?user-1$/);
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<RecipientTitle userId="user-1" />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
