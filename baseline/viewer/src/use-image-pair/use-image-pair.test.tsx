// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageChange } from "../../../lib/comparison";
import type { CompareClient } from "../client/compare-client";
import type { Pixels } from "../pixel-diff/pixel-diff";
import { useImagePair } from "./use-image-pair";

const KEY = "7:a:b";
const CHANGED: ImageChange = { path: "a.png", kind: "changed", before: "old", after: "new" };
const ADDED: ImageChange = { path: "b.png", kind: "added", before: null, after: "new" };
const REMOVED: ImageChange = { path: "c.png", kind: "removed", before: "old", after: null };

const PICTURES: Readonly<Record<string, Pixels>> = {
  old: { width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 0, 255]) },
  new: { width: 2, height: 1, data: new Uint8ClampedArray([0, 0, 0, 255, 9, 9, 9, 255]) },
  wide: { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) },
  corner: { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255).fill(0, 12, 15) },
};

const contents = new WeakMap<Blob, Pixels>();

function blobOf(name: string): Blob {
  const blob = new Blob([name]);
  const pixels = PICTURES[name];
  if (pixels !== undefined) contents.set(blob, pixels);

  return blob;
}

type Bitmap = { width: number; height: number; pixels: Pixels; close: () => void };

const original = HTMLCanvasElement.prototype.getContext;
const originalUrls = Object.getOwnPropertyDescriptors(URL);
const getContext = vi.fn();
const createObjectURL = vi.fn();
const revokeObjectURL = vi.fn();
const closeBitmap = vi.fn();

function drawingContext(this: HTMLCanvasElement) {
  let drawn: Pixels | undefined;
  let at = { left: 0, top: 0 };

  return {
    drawImage: ({ pixels }: Bitmap, left: number, top: number) => {
      drawn = pixels;
      at = { left, top };
    },
    getImageData: (left: number, top: number, width: number, height: number) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < Math.min(height, this.height - top); y += 1) {
        for (let x = 0; x < Math.min(width, this.width - left); x += 1) {
          const [column, row] = [left + x - at.left, top + y - at.top];
          if (column < 0 || column >= (drawn?.width ?? 0)) continue;
          const from = (row * (drawn?.width ?? 0) + column) * 4;
          data.set(drawn?.data.subarray(from, from + 4) ?? [], (y * width + x) * 4);
        }
      }

      return { width, height, data };
    },
  };
}

function clientOf(image: CompareClient["image"] = async (_key, sha) => blobOf(sha)) {
  return { open: vi.fn<CompareClient["open"]>(), image: vi.fn(image) };
}

beforeEach(() => {
  getContext.mockReset().mockImplementation(drawingContext);
  createObjectURL.mockReset().mockImplementation((blob: Blob) => `blob:${blob.size}`);
  revokeObjectURL.mockReset();
  closeBitmap.mockReset();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: getContext,
  });
  Object.assign(URL, { createObjectURL, revokeObjectURL });
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => {
    const pixels = contents.get(blob);
    if (pixels === undefined) throw new Error("用意の無い画像です");

    return { width: pixels.width, height: pixels.height, pixels, close: closeBitmap };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: original,
  });
  for (const name of ["createObjectURL", "revokeObjectURL"]) {
    Reflect.deleteProperty(URL, name);
    const descriptor = Object.entries(originalUrls).find(([key]) => key === name)?.[1];
    if (descriptor !== undefined) Object.defineProperty(URL, name, descriptor);
  }
});

describe("useImagePair", () => {
  it("前後の 2 枚を読み込み、違う画素を数える", async () => {
    const client = clientOf();
    const { result } = renderHook(() => useImagePair(client, KEY, CHANGED));

    expect(result.current).toEqual({ status: "loading" });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current).toMatchObject({
      pair: {
        before: { width: 1, height: 1 },
        after: { width: 2, height: 1 },
        diff: { width: 2, height: 1, count: 1 },
      },
    });
    expect(client.image.mock.calls).toEqual([
      [KEY, "old"],
      [KEY, "new"],
    ]);
    expect(closeBitmap).toHaveBeenCalledTimes(2);
  });

  it.each([
    { image: ADDED, pair: { before: null, after: { width: 2 }, diff: null } },
    { image: REMOVED, pair: { before: { width: 1 }, after: null, diff: null } },
  ])("$image.kind の画像は、ある 1 枚だけを読み込む", async ({ image, pair }) => {
    const client = clientOf();
    const { result } = renderHook(() => useImagePair(client, KEY, image));

    await waitFor(() => expect(result.current).toMatchObject({ status: "ready", pair }));
    expect(client.image).toHaveBeenCalledTimes(1);
  });

  it("別の画像へ移ったら、読み終えるまで前の画像を見せず、前の画像を手放す", async () => {
    const client = clientOf();
    const { result, rerender } = renderHook(({ image }) => useImagePair(client, KEY, image), {
      initialProps: { image: REMOVED },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const url = createObjectURL.mock.results[0]?.value;

    rerender({ image: ADDED });

    expect(result.current).toEqual({ status: "loading" });
    expect(revokeObjectURL.mock.calls).toEqual([[url]]);
    await waitFor(() =>
      expect(result.current).toMatchObject({ status: "ready", pair: { before: null } }),
    );
  });

  it("読み終える前の画像を挟んで戻ったら、手放した画像を見せずに読み直す", async () => {
    const pending = Promise.withResolvers<Blob>();
    const client = clientOf(async (_key, sha) => (sha === "new" ? pending.promise : blobOf(sha)));
    const { result, rerender } = renderHook(({ image }) => useImagePair(client, KEY, image), {
      initialProps: { image: REMOVED },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));

    rerender({ image: ADDED });
    rerender({ image: REMOVED });

    expect(result.current).toEqual({ status: "loading" });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const shown = result.current;
    await act(async () => {
      pending.resolve(blobOf("new"));
      await new Promise((resolve) => setTimeout(resolve));
    });

    expect(result.current).toBe(shown);
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it("右下の 1 画素だけの違いも見つける", async () => {
    const client = clientOf();
    const image: ImageChange = { ...CHANGED, before: "wide", after: "corner" };
    const { result } = renderHook(() => useImagePair(client, KEY, image));

    await waitFor(() =>
      expect(result.current).toMatchObject({ pair: { diff: { width: 2, height: 2, count: 1 } } }),
    );
    const { pair } = result.current.status === "ready" ? result.current : { pair: null };
    const reds = Array.from({ length: 4 }, (_, index) => pair?.diff?.data[index * 4]);
    expect(reds.slice(0, 3)).toEqual([251, 251, 251]);
    expect(reds[3]).not.toBe(251);
  });

  it("読み込む途中で離れたら、画像の URL を作らない", async () => {
    const blob = Promise.withResolvers<Blob>();
    const client = clientOf(() => blob.promise);
    const { unmount } = renderHook(() => useImagePair(client, KEY, ADDED));

    unmount();
    blob.resolve(blobOf("new"));

    await waitFor(() => expect(closeBitmap).toHaveBeenCalled());
    await Promise.resolve();
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("離れた画像の失敗を、移った先の画像に出さない", async () => {
    const abandoned = Promise.withResolvers<Blob>();
    const client = clientOf(async (_key, sha) => (sha === "old" ? abandoned.promise : blobOf(sha)));
    const { result, rerender } = renderHook(({ image }) => useImagePair(client, KEY, image), {
      initialProps: { image: REMOVED },
    });

    rerender({ image: ADDED });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      abandoned.reject(new Error("切断"));
      await new Promise((resolve) => setTimeout(resolve));
    });

    expect(result.current.status).toBe("ready");
  });

  it.each([
    { failure: new Error("切断"), message: "切断" },
    { failure: "切断", message: "画像を読み込めませんでした。" },
  ])("読み込めなければ「$message」を返す", async ({ failure, message }) => {
    const client = clientOf(() => Promise.reject(failure));
    const { result } = renderHook(() => useImagePair(client, KEY, ADDED));

    await waitFor(() => expect(result.current).toEqual({ status: "failed", message }));
  });

  it("画素を読めないブラウザーでは、比べられないと伝える", async () => {
    getContext.mockReset().mockReturnValue(null);
    const client = clientOf();
    const { result } = renderHook(() => useImagePair(client, KEY, ADDED));

    await waitFor(() =>
      expect(result.current).toEqual({
        status: "failed",
        message: "このブラウザーでは画像を比べられません。",
      }),
    );
    expect(closeBitmap).toHaveBeenCalledTimes(1);
  });
});
