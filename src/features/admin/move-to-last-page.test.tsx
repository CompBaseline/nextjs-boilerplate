// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { MoveToLastPage } from "./move-to-last-page";

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
});

describe("MoveToLastPage", () => {
  it("何も描かず、いまの場所を履歴に残さない形で移す", () => {
    const { container } = render(<MoveToLastPage href="/admin/campaigns?page=3" />);

    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/admin/campaigns?page=3");
    expect(router.push).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it("同じ移り先のまま描き直されても、もう一度は移さない", () => {
    const { rerender } = render(<MoveToLastPage href="/admin/campaigns?page=3" />);

    rerender(<MoveToLastPage href="/admin/campaigns?page=3" />);

    expect(router.replace).toHaveBeenCalledOnce();
  });

  it("移り先が変わったら、新しい移り先へ移す", () => {
    const { rerender } = render(<MoveToLastPage href="/admin/campaigns?page=3" />);

    rerender(<MoveToLastPage href="/admin/campaigns?page=2" />);

    expect(router.replace.mock.calls).toEqual([
      ["/admin/campaigns?page=3"],
      ["/admin/campaigns?page=2"],
    ]);
  });
});
