// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { ViewerField } from "@/components/viewer-boundary";
import { viewersToSend } from "@/components/viewer-boundary.fixture";

const { readCartViewer } = vi.hoisted(() => ({ readCartViewer: vi.fn() }));

vi.mock("@/adapters/server/api/cart", () => ({ readCartViewer }));

import { CartViewer } from "./cart-viewer";

describe("CartViewer", () => {
  it("カートを見ている人の値を、中身へ配る", async () => {
    readCartViewer.mockResolvedValue({ kind: "guest", reference: "guest-reference-000001" });

    const { container } = render(
      await CartViewer({
        children: (
          <form>
            <ViewerField />
          </form>
        ),
      }),
    );

    expect(viewersToSend()).toEqual(["guest.guest-reference-000001"]);
    expect((await axe(container)).violations).toEqual([]);
  });
});
