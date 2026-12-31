// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { PersonalWatch } from "@/components/personal-content";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { identifyRegistrant, readDrawnPair, readViewer } = vi.hoisted(() => ({
  identifyRegistrant: vi.fn(),
  readDrawnPair: vi.fn(),
  readViewer: vi.fn(),
}));

vi.mock("@/adapters/server/auth/session", () => ({ identifyRegistrant, readDrawnPair }));
vi.mock("@/adapters/server/auth/viewer", () => ({ readViewer }));

import { PersonalArea, RegistrationArea } from "./personal-area";

describe("PersonalArea", () => {
  it.each(["person", "admin"] as const)(
    "画面を開いた人と、描いたときの組と、立場（%s）を、見張りへ知らせる",
    async (viewedAs) => {
      readViewer.mockResolvedValue(SCREEN_PERSON);
      readDrawnPair.mockResolvedValue("a.b");
      const arrive = vi.fn();

      const { container } = render(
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
          {await PersonalArea({ viewedAs, children: <p>中身</p> })}
        </PersonalWatch>,
      );

      expect(screen.getByText("中身")).toBeVisible();
      expect(arrive).toHaveBeenCalledExactlyOnceWith(
        expect.any(String),
        {
          question: { viewer: SCREEN_PERSON.reference, viewedAs, attempt: null },
          pair: "a.b",
          renderId: expect.any(String),
          origin: null,
        },
        expect.any(HTMLElement),
      );
      expect((await axe(container)).violations).toEqual([]);
    },
  );
});

describe("RegistrationArea", () => {
  it.each([
    {
      name: "登録の途中の人",
      registrant: { kind: "identified", reference: SCREEN_PERSON.reference },
      viewer: SCREEN_PERSON.reference,
    },
    { name: "言い切れない人", registrant: { kind: "unidentified" }, viewer: "unidentified" },
    { name: "登録の途中でない人", registrant: { kind: "signed-out" }, viewer: "unidentified" },
  ])("$name の中身として、登録の試行と一緒に見張りへ知らせる", async ({ registrant, viewer }) => {
    identifyRegistrant.mockResolvedValue(registrant);
    readDrawnPair.mockResolvedValue("a.b");
    const arrive = vi.fn();

    const { container } = render(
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
        {await RegistrationArea({ attempt: "attempt-1", children: <p>中身</p> })}
      </PersonalWatch>,
    );

    expect(arrive).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      {
        question: { viewer, viewedAs: "registration", attempt: "attempt-1" },
        pair: "a.b",
        renderId: expect.any(String),
        origin: null,
      },
      expect.any(HTMLElement),
    );
    expect((await axe(container)).violations).toEqual([]);
  });
});
