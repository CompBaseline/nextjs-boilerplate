// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { delay, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { diagnose, note, reportTo, snapshot } from "@/components/overlay-probe.fixture";

import type { DocsJson } from "../docs-json/docs-json";
import { PortalApp } from "./portal-app";

const docs: DocsJson = {
  title: "Documentation",
  subtitle: "boilerplate",
  groups: [
    {
      title: "Architecture",
      slug: "architecture",
      sections: [
        {
          id: "adr",
          slug: "adr",
          title: "ADR",
          items: [{ name: "ADR 0001", path: "./guides/0001.md", lang: "all" }],
        },
      ],
    },
  ],
  referenceLinks: [],
};

const server = setupServer(http.get("*/guides/0001.md", () => delay("infinite")));
const wait = () => new Promise((resolve) => setTimeout(resolve, 100));

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());

reportTo((text) => process.stdout.write(text));

// 見立てが当たっていれば、待たない件だけ、面が閉じる。
describe("PortalApp（診断）", () => {
  it.each([
    { isWaiting: false, count: 0 },
    { isWaiting: true, count: 1 },
  ])(
    "ハッシュの通知を待つか: $isWaiting → 開いた面の数は $count",
    diagnose(
      "ポータル 見立て",
      async ({ isWaiting, count }: { isWaiting: boolean; count: number }) => {
        window.location.hash = "#/architecture/adr";
        await wait();
        window.location.hash = "";
        note(`ハッシュを消した。待つか=${isWaiting}`);
        if (isWaiting) await wait();

        render(<PortalApp docs={docs} />);
        screen.getByRole("button", { name: "ADR 0001" }).click();
        expect(await screen.findByRole("dialog")).toBeInTheDocument();
        snapshot("開いた直後");
        await wait();
        snapshot("100 ms 後");

        expect(screen.queryAllByRole("dialog")).toHaveLength(count);
      },
    ),
  );
});
