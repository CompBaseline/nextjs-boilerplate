// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { PersonalWatch } from "@/components/personal-content";
import { ViewerField } from "@/components/viewer-boundary";
import { viewersToSend } from "@/components/viewer-boundary.fixture";
import type { PersonalStamp, ViewerQuestion } from "@/model/viewer";

const { readCartStamp } = vi.hoisted(() => ({ readCartStamp: vi.fn() }));

vi.mock("@/adapters/server/api/cart", () => ({ readCartStamp }));

import { CartViewer } from "./cart-viewer";

const QUESTION: ViewerQuestion = {
  viewer: "guest.guest-reference-000001",
  viewedAs: "guest",
  attempt: null,
};
const STAMP: PersonalStamp = { ...QUESTION, pair: "a.b", renderId: "render-1" };

describe("CartViewer", () => {
  it("カートを見ている人の値を、中身へ配る", async () => {
    readCartStamp.mockResolvedValue(STAMP);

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

  it("読んだ人と組を、見張りへ知らせる", async () => {
    readCartStamp.mockResolvedValue(STAMP);
    const arrive = vi.fn();

    render(
      <PersonalWatch
        views={{ views: new Map(), reasons: new Set() }}
        watcher={{
          arrive,
          leave: vi.fn(),
          isShown: () => true,
          reveal: () => true,
          isConfirmed: () => true,
          hear: vi.fn(),
        }}
      >
        {await CartViewer({ children: <p>中身</p> })}
      </PersonalWatch>,
    );

    expect(arrive).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      { question: QUESTION, pair: STAMP.pair, renderId: STAMP.renderId, origin: null },
      expect.any(HTMLElement),
    );
  });
});
