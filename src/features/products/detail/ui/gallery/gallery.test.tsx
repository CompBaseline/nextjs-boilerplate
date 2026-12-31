// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { ProductGallery } from "./gallery";

const PRODUCT_NAME = "深煎りブレンド";
const IMAGE_URL = "https://media.example.test/coffee-front.png";
const IMAGE_URLS = [IMAGE_URL] as const;
const THREE_IMAGE_URLS = [
  IMAGE_URL,
  "https://media.example.test/coffee-back.png",
  "https://media.example.test/coffee-side.png",
] as const;

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

/**
 * 幅 300 の slide が横に並んだ矩形を全要素へ与え、寄せた量を記録する。
 *
 * @returns 寄せる操作の記録
 */
function watchFromMount() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const isSlide = this.matches('[data-slot="carousel-item"]');
    const position = isSlide ? [...(this.parentElement?.children ?? [])].indexOf(this) : 0;

    return new DOMRect(position * 300, 0, 300, 300);
  });

  return vi.spyOn(Element.prototype, "scrollBy").mockImplementation(() => {});
}

describe("ProductGallery", () => {
  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("渡された URL で画像を出す", () => {
    render(<ProductGallery imageUrls={IMAGE_URLS} productName={PRODUCT_NAME} />);

    expect(screen.getByRole("img", { name: PRODUCT_NAME })).toHaveAttribute(
      "src",
      expect.stringContaining(encodeURIComponent(IMAGE_URL)),
    );
  });

  it("商品名で引ける面に画像を載せる", () => {
    render(<ProductGallery imageUrls={IMAGE_URLS} productName={PRODUCT_NAME} />);

    expect(screen.getByRole("region", { name: "深煎りブレンドの画像" })).toBeVisible();
  });

  it("画像の枚数だけ送り先の一覧を下に並べる", () => {
    render(<ProductGallery imageUrls={THREE_IMAGE_URLS} productName={PRODUCT_NAME} />);

    expect(screen.getAllByRole("group")).toHaveLength(3);
    expect(screen.getByRole("list", { name: "画像の一覧" })).toBeVisible();
    expect(screen.getByRole("link", { name: "2 枚目" })).toHaveAttribute(
      "href",
      "#product-image-2",
    );
  });

  it("画像が 1 枚でも送り先の一覧を出す", () => {
    render(<ProductGallery imageUrls={IMAGE_URLS} productName={PRODUCT_NAME} />);

    expect(screen.getByRole("link", { name: "1 枚目" })).toHaveAttribute(
      "href",
      "#product-image-1",
    );
  });

  it("同じ URL の画像が並んでも枚数どおりに並べる", () => {
    render(<ProductGallery imageUrls={[IMAGE_URL, IMAGE_URL]} productName={PRODUCT_NAME} />);

    expect(screen.getAllByRole("group")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "2 枚目" })).toBeVisible();
  });

  it("先頭では前へを出さず、末尾では次へを出さない", () => {
    render(<ProductGallery imageUrls={THREE_IMAGE_URLS} productName={PRODUCT_NAME} />);
    const first = screen.getByRole("group", { name: "1 / 3" });
    const middle = screen.getByRole("group", { name: "2 / 3" });
    const last = screen.getByRole("group", { name: "3 / 3" });

    expect(within(first).queryByRole("link", { name: "前へ" })).not.toBeInTheDocument();
    expect(within(first).getByRole("link", { name: "次へ" })).toBeVisible();
    expect(within(middle).getByRole("link", { name: "前へ" })).toBeVisible();
    expect(within(middle).getByRole("link", { name: "次へ" })).toBeVisible();
    expect(within(last).getByRole("link", { name: "前へ" })).toBeVisible();
    expect(within(last).queryByRole("link", { name: "次へ" })).not.toBeInTheDocument();
  });

  it("前へと次へは、隣の画像を指す", () => {
    render(<ProductGallery imageUrls={THREE_IMAGE_URLS} productName={PRODUCT_NAME} />);
    const slideOf = (position: number) => screen.getByRole("group", { name: `${position} / 3` });
    const targetOf = (position: number, name: string) => {
      const link = within(slideOf(position)).getByRole("link", { name });

      return document.querySelector(link.getAttribute("href") ?? "");
    };

    expect(targetOf(1, "次へ")).toBe(slideOf(2));
    expect(targetOf(2, "前へ")).toBe(slideOf(1));
    expect(targetOf(2, "次へ")).toBe(slideOf(3));
    expect(targetOf(3, "前へ")).toBe(slideOf(2));
  });

  it.each([
    { left: 0, position: 1, url: THREE_IMAGE_URLS[0] },
    { left: 300, position: 2, url: THREE_IMAGE_URLS[1] },
    { left: 600, position: 3, url: THREE_IMAGE_URLS[2] },
  ])("$position 枚目を拡大すると、拡大版もその画像から始まる", async ({ left, position, url }) => {
    render(<ProductGallery imageUrls={THREE_IMAGE_URLS} productName={PRODUCT_NAME} />);

    const trigger = within(screen.getByRole("group", { name: `${position} / 3` })).getByRole(
      "button",
      { name: `${PRODUCT_NAME}を拡大する` },
    );
    const scrollBy = watchFromMount();

    expect(within(trigger).getByRole("img")).toHaveAttribute(
      "src",
      expect.stringContaining(encodeURIComponent(url)),
    );

    await userEvent.click(trigger);

    const viewer = within(screen.getByRole("dialog"));
    const slide = viewer.getByRole("group", { name: `${position} / 3` });

    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ left });
    expect(scrollBy.mock.contexts[0]).toBe(slide.parentElement);
    expect(within(slide).getByRole("img")).toHaveAttribute(
      "src",
      expect.stringContaining(encodeURIComponent(url)),
    );
  });

  it("画像が 1 枚なら前へも次へも出さない", () => {
    render(<ProductGallery imageUrls={IMAGE_URLS} productName={PRODUCT_NAME} />);

    expect(screen.queryByRole("link", { name: "前へ" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "次へ" })).not.toBeInTheDocument();
  });

  it("先頭の画像だけ後回しにしない", () => {
    render(<ProductGallery imageUrls={THREE_IMAGE_URLS} productName={PRODUCT_NAME} />);

    const [first, , third] = screen.getAllByRole("img", { name: PRODUCT_NAME });

    expect(first).not.toHaveAttribute("loading");
    expect(third).toHaveAttribute("loading", "lazy");
  });

  it("紙には先頭の 1 枚だけを残す", () => {
    render(<ProductGallery imageUrls={THREE_IMAGE_URLS} productName={PRODUCT_NAME} />);

    const [first, second, third] = screen.getAllByRole("group");

    expect(first).not.toHaveClass("print-hidden");
    expect(second).toHaveClass("print-hidden");
    expect(third).toHaveClass("print-hidden");
  });

  it("実画像には拡大する操作を出す", () => {
    render(<ProductGallery imageUrls={IMAGE_URLS} productName={PRODUCT_NAME} />);

    expect(screen.getAllByRole("button", { name: /を拡大する/ })).toHaveLength(IMAGE_URLS.length);
  });

  it("画像が無ければ代替画像を 1 枚として置く", () => {
    render(<ProductGallery imageUrls={[]} productName={PRODUCT_NAME} />);

    expect(screen.getByRole("img", { name: "画像なし" })).toHaveAttribute("src", "/no-image.svg");
    expect(screen.getByRole("link", { name: "1 枚目" })).toBeVisible();
  });

  it("代替画像には拡大する操作を出さない", () => {
    render(<ProductGallery imageUrls={[]} productName={PRODUCT_NAME} />);

    expect(screen.queryByRole("button", { name: /を拡大する/ })).not.toBeInTheDocument();
  });

  it("アクセシビリティ違反を持たない", async () => {
    const { container } = render(
      <ProductGallery imageUrls={THREE_IMAGE_URLS} productName={PRODUCT_NAME} />,
    );

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
