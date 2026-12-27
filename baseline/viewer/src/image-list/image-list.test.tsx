// @vitest-environment jsdom

import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { ImageChange } from "../../../lib/comparison";
import { PAGE_SIZE } from "../paging/paging";
import { EMPTY_REVIEW, type Review, setAccepted, writeComment } from "../review/review";
import { ImageList, imageName } from "./image-list";

const scrollIntoView = vi.fn();

beforeEach(() => {
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
});

function changes(count: number): ImageChange[] {
  return Array.from({ length: count }, (_, index) => ({
    path: `story/image-${index + 1}.png`,
    kind: "changed",
    before: "a",
    after: "b",
  }));
}

const MIXED: readonly ImageChange[] = [
  { path: "screen/shop/top.png", kind: "changed", before: "a", after: "b" },
  { path: "story/new-1.png", kind: "added", before: null, after: "c" },
  { path: "story/new-2.png", kind: "added", before: null, after: "d" },
];

function scrollList(sizes: {
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
}): HTMLElement {
  const area = screen.getByRole("region", { name: "画像の一覧" });
  for (const [name, value] of Object.entries(sizes)) {
    Object.defineProperty(area, name, { configurable: true, value });
  }
  fireEvent.scroll(area);

  return area;
}

describe("ImageList", () => {
  it("種類ごとの枚数を、0 枚の種類も含めて出す", () => {
    render(<ImageList review={EMPTY_REVIEW} images={MIXED} onSelect={vi.fn()} selected={0} />);

    expect(screen.getByText("新規 2")).toBeInTheDocument();
    expect(screen.getByText("変更 1")).toBeInTheDocument();
    expect(screen.getByText("削除 0")).toBeInTheDocument();
  });

  it("画像ごとに、名前と種類と置き場所を出す", () => {
    render(<ImageList review={EMPTY_REVIEW} images={MIXED} onSelect={vi.fn()} selected={0} />);

    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "top変更screen / shop",
      "new-1新規story",
      "new-2新規story",
    ]);
  });

  it("選んでいる画像だけを示し、見える所まで送る", () => {
    render(<ImageList review={EMPTY_REVIEW} images={MIXED} onSelect={vi.fn()} selected={1} />);

    const chosen = screen.getAllByRole("listitem").map((item) => within(item).getByRole("button"));
    expect(chosen.map((button) => button.getAttribute("aria-current"))).toEqual([
      "false",
      "true",
      "false",
    ]);
    expect(scrollIntoView.mock.contexts).toEqual([screen.getAllByRole("listitem")[1]]);
  });

  it("押した画像を選ぶ", async () => {
    const onSelect = vi.fn();
    render(<ImageList review={EMPTY_REVIEW} images={MIXED} onSelect={onSelect} selected={0} />);

    await userEvent.setup().click(screen.getByRole("button", { name: /new-2/ }));

    expect(onSelect).toHaveBeenCalledWith(2);
  });

  it("1 ページに収まるなら、ページ送りを出さない", () => {
    render(
      <ImageList
        review={EMPTY_REVIEW}
        images={changes(PAGE_SIZE)}
        onSelect={vi.fn()}
        selected={0}
      />,
    );

    expect(screen.queryByRole("button", { name: "次のページ" })).not.toBeInTheDocument();
  });

  it("選んでいる画像のあるページだけを並べ、番号は全体から数える", () => {
    render(
      <ImageList
        review={EMPTY_REVIEW}
        images={changes(PAGE_SIZE + 2)}
        onSelect={vi.fn()}
        selected={PAGE_SIZE}
      />,
    );

    expect(screen.getByText("2 / 2 ページ")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(
      [PAGE_SIZE + 1, PAGE_SIZE + 2].map((number) => `image-${number}変更story`),
    );
    expect(screen.getByRole("list")).toHaveAttribute("start", String(PAGE_SIZE + 1));
  });

  it("アクセシビリティの違反が無い", async () => {
    const { container } = render(
      <ImageList
        review={EMPTY_REVIEW}
        images={changes(PAGE_SIZE + 1)}
        onSelect={vi.fn()}
        selected={0}
      />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });

  it("ページを送ると、送った先の先頭の画像を選ぶ", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const images = changes(PAGE_SIZE * 3);
    render(
      <ImageList
        review={EMPTY_REVIEW}
        images={images}
        onSelect={onSelect}
        selected={PAGE_SIZE + 3}
      />,
    );

    await user.click(screen.getByRole("button", { name: "次のページ" }));
    await user.click(screen.getByRole("button", { name: "前のページ" }));

    expect(onSelect.mock.calls).toEqual([[PAGE_SIZE * 2], [0]]);
  });

  it.each([
    { at: "先頭", scrollTop: 0, marks: ["下の続きを見る"] },
    { at: "途中", scrollTop: 100, marks: ["上の続きを見る", "下の続きを見る"] },
    { at: "末尾", scrollTop: 200, marks: ["上の続きを見る"] },
  ])("一覧の$atでは、続きのある側にだけ印を出す", ({ scrollTop, marks }) => {
    render(<ImageList review={EMPTY_REVIEW} images={MIXED} onSelect={vi.fn()} selected={0} />);

    scrollList({ scrollTop, clientHeight: 100, scrollHeight: 300 });

    expect(
      screen.queryAllByRole("button", { name: /続きを見る/ }).map((mark) => mark.ariaLabel),
    ).toEqual(marks);
  });

  it.each([
    { name: "上の続きを見る", clientHeight: 100, top: -80 },
    { name: "下の続きを見る", clientHeight: 100, top: 80 },
    { name: "下の続きを見る", clientHeight: 200, top: 160 },
  ])(
    "高さ $clientHeight の面で「$name」を押すと、8 割の $top だけ送り、画像は選び直さない",
    async ({ name, clientHeight, top }) => {
      const onSelect = vi.fn();
      render(<ImageList review={EMPTY_REVIEW} images={MIXED} onSelect={onSelect} selected={0} />);
      const area = scrollList({ scrollTop: 100, clientHeight, scrollHeight: 900 });
      const scrollBy = vi.fn();
      area.scrollBy = scrollBy;

      await userEvent.setup().click(screen.getByRole("button", { name }));

      expect(scrollBy.mock.calls).toEqual([[{ top }]]);
      expect(onSelect).not.toHaveBeenCalled();
    },
  );

  it.each([
    { edge: "最初", name: "前のページ", selected: 0 },
    { edge: "最後", name: "次のページ", selected: PAGE_SIZE },
  ])("$edge のページでは「$name」を押しても動かない", async ({ name, selected }) => {
    const onSelect = vi.fn();
    render(
      <ImageList
        review={EMPTY_REVIEW}
        images={changes(PAGE_SIZE + 1)}
        onSelect={onSelect}
        selected={selected}
      />,
    );
    const button = screen.getByRole("button", { name });

    await userEvent.setup().click(button);

    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("承認した画像と、コメントのある画像を、読み上げでも分かるように示す", async () => {
    const [first, second, third] = MIXED;
    if (!first || !second || !third) throw new Error("画像が足りません");
    const pointers = { before: "p", after: "q" };
    const accepted = setAccepted(EMPTY_REVIEW, first, true);
    const review = [first, third].reduce(
      (current, image) => writeComment(current, pointers, image, "余白"),
      accepted,
    );
    const { container } = render(
      <ImageList images={MIXED} onSelect={vi.fn()} review={review} selected={1} />,
    );

    for (const name of [
      /^top.*承認済み.*コメントあり$/,
      /^new-1\s*新規\s*story$/,
      /^new-2\s*新規\s*story\s*コメントあり$/,
    ]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: /☆/ })).not.toBeInTheDocument();
    expect(screen.getAllByText("☆")).toHaveLength(1);
    expect((await axe(container)).violations).toEqual([]);
  });

  it("承認を外したら、ほかの画像と同じ見た目に戻る", () => {
    const [first] = MIXED;
    if (!first) throw new Error("画像が足りません");
    const list = (review: Review) => (
      <ImageList images={MIXED} onSelect={vi.fn()} review={review} selected={1} />
    );
    const { rerender } = render(list(EMPTY_REVIEW));
    const row = () => screen.getByRole("button", { name: /^top/ });
    const plain = row().className;

    rerender(list(setAccepted(EMPTY_REVIEW, first, true)));
    expect(row().className).not.toBe(plain);
    rerender(list(EMPTY_REVIEW));
    expect(row().className).toBe(plain);
  });

  it("Tab は一覧の画像を順に進み、続きを見る印では止まらない", async () => {
    const user = userEvent.setup();
    render(<ImageList review={EMPTY_REVIEW} images={MIXED} onSelect={vi.fn()} selected={0} />);
    scrollList({ scrollTop: 100, clientHeight: 100, scrollHeight: 300 });
    expect(screen.getAllByRole("button", { name: /続きを見る/ })).toHaveLength(2);

    const visited: string[] = [];
    await user.tab();
    while (document.activeElement !== document.body) {
      visited.push(document.activeElement?.textContent ?? "");
      expect(document.activeElement).not.toHaveAccessibleName(/続きを見る/);
      await user.tab();
    }

    expect(visited.filter((text) => /^(top|new-)/.test(text))).toEqual([
      "top変更screen / shop",
      "new-1新規story",
      "new-2新規story",
    ]);
  });
});

describe("imageName", () => {
  it.each([
    ["screen/shop/top.png", "top"],
    ["top.png", "top"],
    ["story/a.png.png", "a.png"],
  ])("%s の名前は %s", (path, name) => {
    expect(imageName(path)).toBe(name);
  });
});
