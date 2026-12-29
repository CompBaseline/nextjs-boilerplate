// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { ViewerField } from "@/components/viewer-boundary";
import { viewersToSend } from "@/components/viewer-boundary.fixture";

import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { readViewer } = vi.hoisted(() => ({ readViewer: vi.fn() }));

vi.mock("@/adapters/server/auth/viewer", () => ({ readViewer }));

import { ScreenViewer } from "./screen-viewer";

describe("ScreenViewer", () => {
  it("いま画面を開いた人の値を、中身へ配る", async () => {
    readViewer.mockResolvedValue(SCREEN_PERSON);

    const { container } = render(
      await ScreenViewer({
        children: (
          <form>
            <ViewerField />
          </form>
        ),
      }),
    );

    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);
    expect((await axe(container)).violations).toEqual([]);
  });
});
