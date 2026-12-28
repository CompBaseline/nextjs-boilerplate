// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { reportShown } = vi.hoisted(() => ({ reportShown: vi.fn() }));

vi.mock("@/adapters/client/api/submissions", () => ({ reportShown }));

import { knownCompletions } from "@/components/known-completions";
import { SeenObserver } from "@/components/recorded-submission.fixture";

import { COMPLETION_PROOF_PARAM, purchaseCompletePath } from "../../../paths";
import { CompletedHeading } from "./completed-heading";

const NOTICE = { operation: "order", ref: "ref", proof: "sealed" };

beforeEach(() => {
  reportShown.mockReset().mockResolvedValue(undefined);
  knownCompletions.clear();
  vi.stubGlobal("IntersectionObserver", SeenObserver);
  window.history.replaceState(null, "", purchaseCompletePath("PURCHASE-CODE", "sealed"));
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("CompletedHeading", () => {
  it("見えたら、成立を見せたと知らせ、証拠だけを URL から外す", async () => {
    render(<CompletedHeading notice={NOTICE}>できました</CompletedHeading>);

    await waitFor(() => expect(reportShown).toHaveBeenCalledExactlyOnceWith(NOTICE));
    expect(knownCompletions.has(NOTICE.ref)).toBe(true);
    const { searchParams } = new URL(window.location.href);
    expect(searchParams.has(COMPLETION_PROOF_PARAM)).toBe(false);
    expect(searchParams.get("purchase")).toBe("PURCHASE-CODE");
  });

  it("証拠が無ければ、見出しだけを出す", () => {
    const observer = vi.fn();
    vi.stubGlobal("IntersectionObserver", observer);
    render(<CompletedHeading notice={null}>できました</CompletedHeading>);

    expect(screen.getByText("できました")).toBeVisible();
    expect(observer).not.toHaveBeenCalled();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<CompletedHeading notice={NOTICE}>できました</CompletedHeading>);

    expect((await axe(container)).violations).toEqual([]);
  });
});
