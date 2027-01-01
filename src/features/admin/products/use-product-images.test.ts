// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ATTACHMENT_STATE } from "@/components/app-starter/attachment/attachment.definition";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "@/components/personal-content.fixture";
import { ViewerBoundary } from "@/components/viewer-boundary";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { VIEWER_FIELD } from "@/model/viewer";
import { PRODUCT_FORM_NAMES } from "./form-names";

import type { ProductImageUploadState } from "./form-state";

import { useProductImages } from "./use-product-images";

beforeAll(() => {
  // jsdom は object URL を実装しないため、作成と解放の呼び出しを観測できるように補う。
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

const SAVED = [{ imagePath: "products/saved.png", url: "/saved.png" }];

function fileOf(name: string) {
  return new File(["x"], name, { type: "image/png" });
}

/** 送るたびに違うキーを返す口。 */
function uploader() {
  let count = 0;

  return vi.fn(() => {
    count += 1;

    return Promise.resolve(succeededActionState(`products/uploaded-${count}.png`));
  });
}

describe("useProductImages", () => {
  it("ログインの理由で断られたら、いまの人を 1 度だけ確かめさせる。ほかの失敗では確かめさせない", async () => {
    const { wrapper, countRefusals } = createRefusalRegion();
    const upload = vi
      .fn<() => Promise<ProductImageUploadState>>()
      .mockResolvedValueOnce(failedActionState({ formError: "大きすぎます。" }))
      .mockResolvedValueOnce(REFUSED_FOR_VIEWER);
    const { result } = renderHook(() => useProductImages(upload), { wrapper });

    await act(async () => result.current.add([fileOf("large.png")]));
    expect(result.current.failed).toBe(true);
    expect(countRefusals()).toBe(0);

    await act(async () => result.current.add([fileOf("cover.png")]));
    expect(countRefusals()).toBe(1);
  });

  // ----- 正常系 -----
  it("何も選ばれていなければ空から始まる", () => {
    const { result } = renderHook(() => useProductImages(uploader()));

    expect(result.current.items).toEqual([]);
    expect(result.current.imagePaths).toEqual([]);
  });

  it("保存済みの画像を最初から並べる", () => {
    const { result } = renderHook(() => useProductImages(uploader(), SAVED));

    expect(result.current.imagePaths).toEqual(["products/saved.png"]);
    expect(result.current.items[0]?.name).toBe("saved.png");
  });

  it("選んだ時点で送り、返ったキーを送信へ載せる", async () => {
    const upload = vi.fn((_state: ProductImageUploadState, _data: FormData) =>
      Promise.resolve(succeededActionState("products/uploaded.png")),
    );
    const cover = fileOf("cover.png");
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add([cover]));

    await waitFor(() => expect(result.current.imagePaths).toEqual(["products/uploaded.png"]));
    expect(upload.mock.calls.map(([, sent]) => sent.getAll(PRODUCT_FORM_NAMES.images))).toEqual([
      [cover],
    ]);
  });

  it("送り終えた画像は完了の姿になり、選んだファイルを縮小表示に使う", async () => {
    const cover = fileOf("cover.png");
    const { result } = renderHook(() => useProductImages(uploader()));

    act(() => result.current.add([cover]));
    await waitFor(() => expect(result.current.uploading).toBe(false));

    expect(result.current.items[0]).toMatchObject({
      description: undefined,
      preview: cover,
      state: ATTACHMENT_STATE.DONE,
    });
  });

  it("保存済みの画像は完了の姿で、保存先の URL を縮小表示に使う", () => {
    const { result } = renderHook(() => useProductImages(uploader(), SAVED));

    expect(result.current.items[0]).toMatchObject({
      preview: "/saved.png",
      state: ATTACHMENT_STATE.DONE,
    });
  });

  it("選んだときも送り直すときも、画面を開いた人の値を一緒に送る", async () => {
    const upload = vi
      .fn<(state: ProductImageUploadState, data: FormData) => Promise<ProductImageUploadState>>()
      .mockResolvedValueOnce(failedActionState({ formError: "送れませんでした。" }))
      .mockResolvedValue(succeededActionState("products/uploaded.png"));
    const { result } = renderHook(() => useProductImages(upload), {
      wrapper: ({ children }) => createElement(ViewerBoundary, { viewer: "person-1", children }),
    });

    act(() => result.current.add([fileOf("cover.png")]));
    await waitFor(() => expect(result.current.uploading).toBe(false));
    act(() => result.current.retry(result.current.items[0]?.id ?? ""));
    await waitFor(() => expect(result.current.imagePaths).toHaveLength(1));

    expect(upload.mock.calls.map(([, sent]) => sent.get(VIEWER_FIELD))).toEqual([
      "person-1",
      "person-1",
    ]);
  });

  it("送り終わるまでは送信に載せない", () => {
    const pending = vi.fn(() => new Promise<ProductImageUploadState>(() => {}));
    const { result } = renderHook(() => useProductImages(pending));

    act(() => result.current.add([fileOf("cover.png")]));

    expect(result.current.items).toHaveLength(1);
    expect(result.current.imagePaths).toEqual([]);
    expect(result.current.uploading).toBe(true);
    expect(result.current.items[0]).toMatchObject({
      description: "送信中",
      state: ATTACHMENT_STATE.UPLOADING,
    });
  });

  it("外した画像は送信からも消える", async () => {
    const { result } = renderHook(() => useProductImages(uploader(), SAVED));

    act(() => result.current.remove("products/saved.png"));

    expect(result.current.imagePaths).toEqual([]);
  });

  it("前後へ動かすと送信に載る並びも入れ替わる", async () => {
    const upload = uploader();
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add([fileOf("first.png"), fileOf("second.png")]));
    await waitFor(() => expect(result.current.imagePaths).toHaveLength(2));

    const [, second] = result.current.items;
    act(() => result.current.moveUp(second?.id ?? ""));

    expect(result.current.imagePaths).toEqual([
      "products/uploaded-2.png",
      "products/uploaded-1.png",
    ]);
  });

  it.each([
    { move: "moveUp", direction: "前", expected: ["b", "a", "c"] },
    { move: "moveDown", direction: "後ろ", expected: ["a", "c", "b"] },
  ] as const)("3 枚の中ほどを$directionへ動かすと、隣とだけ入れ替わる", ({ move, expected }) => {
    const saved = ["a", "b", "c"].map((name) => ({ imagePath: name, url: `/${name}.png` }));
    const { result } = renderHook(() => useProductImages(uploader(), saved));

    act(() => result.current[move]("b"));

    expect(result.current.imagePaths).toEqual(expected);
  });

  it("端の項目は、その先へ動かしても並びが変わらない", async () => {
    const { result } = renderHook(() => useProductImages(uploader(), SAVED));

    act(() => result.current.moveUp("products/saved.png"));
    act(() => result.current.moveDown("products/saved.png"));

    expect(result.current.imagePaths).toEqual(["products/saved.png"]);
  });

  it("読み込んだ時点から変わっていなければ書きかけではない", () => {
    const { result } = renderHook(() => useProductImages(uploader(), SAVED));

    expect(result.current.dirty).toBe(false);
  });

  it("顔ぶれが同じでも、並びが変われば書きかけになる", () => {
    const saved = [
      { imagePath: "products/a.png", url: "/a.png" },
      { imagePath: "products/b.png", url: "/b.png" },
    ];
    const { result } = renderHook(() => useProductImages(uploader(), saved));

    act(() => result.current.moveUp("products/b.png"));

    expect(result.current.imagePaths).toEqual(["products/b.png", "products/a.png"]);
    expect(result.current.dirty).toBe(true);
  });

  it("外せば書きかけになる", () => {
    const { result } = renderHook(() => useProductImages(uploader(), SAVED));

    act(() => result.current.remove("products/saved.png"));

    expect(result.current.dirty).toBe(true);
  });

  // ----- 異常系 -----
  it("送れなかった画像は理由を添えて残し、送信には載せない", async () => {
    const upload = vi.fn(() =>
      Promise.resolve(failedActionState<string>({ formError: "断られた" })),
    );
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add([fileOf("cover.png")]));

    await waitFor(() => expect(result.current.items[0]?.description).toBe("断られた"));
    expect(result.current.items[0]?.state).toBe(ATTACHMENT_STATE.ERROR);
    expect(result.current.imagePaths).toEqual([]);
    expect(result.current.uploading).toBe(false);
  });

  it("送信そのものが失敗しても、送信中のまま留まらせない", async () => {
    const upload = vi.fn(() => Promise.reject(new Error("切断")));
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add([fileOf("cover.png")]));

    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.uploading).toBe(false);
    expect(result.current.items[0]?.description).toBe("送信できませんでした。");
  });

  it("分類だけが返って文言が無くても、送れていないことを画面に出す", async () => {
    const upload = vi.fn(() => Promise.resolve(failedActionState<string>({ formError: null })));
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add([fileOf("cover.png")]));

    await waitFor(() =>
      expect(result.current.items[0]?.description).toBe("送信できませんでした。"),
    );
  });

  it("結果そのものが付かない場合も、送れていないことを画面に出す", async () => {
    const upload = vi.fn(() => Promise.resolve(idleActionState<string>()));
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add([fileOf("cover.png")]));

    await waitFor(() =>
      expect(result.current.items[0]?.description).toBe("送信できませんでした。"),
    );
  });

  it("送り直すと、載るところまで進む", async () => {
    let failing = true;
    const upload = vi.fn(() =>
      Promise.resolve(
        failing
          ? failedActionState<string>({ formError: "断られた" })
          : succeededActionState("products/ok.png"),
      ),
    );
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add([fileOf("cover.png")]));
    await waitFor(() => expect(result.current.items[0]?.description).toBe("断られた"));

    failing = false;
    const [first] = result.current.items;
    act(() => result.current.retry(first?.id ?? ""));

    await waitFor(() => expect(result.current.imagePaths).toEqual(["products/ok.png"]));
  });

  it("送り直しても、隣の枚は巻き添えにしない", async () => {
    const upload = vi
      .fn()
      .mockResolvedValueOnce(succeededActionState("products/first.png"))
      .mockResolvedValueOnce(failedActionState<string>({ formError: "断られた" }))
      .mockResolvedValueOnce(succeededActionState("products/second.png"));
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add([fileOf("first.png"), fileOf("second.png")]));
    await waitFor(() => expect(result.current.failed).toBe(true));

    const failedId = result.current.items[1]?.id ?? "";

    act(() => result.current.retry(failedId));

    await waitFor(() => expect(result.current.imagePaths).toHaveLength(2));
    expect(result.current.items[0]?.description).toBeUndefined();
  });

  it("送り直しの結果を待つあいだに続けて送り直しても、1 回だけ送る", async () => {
    const second = Promise.withResolvers<ProductImageUploadState>();
    const upload = vi
      .fn()
      .mockResolvedValueOnce(failedActionState<string>({ formError: "断られた" }))
      .mockReturnValueOnce(second.promise)
      .mockResolvedValueOnce(succeededActionState("products/ok.png"));
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add([fileOf("cover.png")]));
    await waitFor(() => expect(result.current.failed).toBe(true));

    const id = result.current.items[0]?.id ?? "";

    act(() => {
      result.current.retry(id);
      result.current.retry(id);
    });
    act(() => result.current.retry(id));

    expect(upload).toHaveBeenCalledTimes(2);
    expect(result.current.items[0]?.state).toBe(ATTACHMENT_STATE.UPLOADING);
    expect(result.current.failed).toBe(false);

    await act(async () => second.resolve(failedActionState<string>({ formError: "断られた" })));
    act(() => result.current.retry(id));

    await waitFor(() => expect(result.current.imagePaths).toEqual(["products/ok.png"]));
    expect(upload).toHaveBeenCalledTimes(3);
  });

  it("別の画像は、先の送り直しの結果を待たずに送り直せる", async () => {
    const first = Promise.withResolvers<ProductImageUploadState>();
    const files = [fileOf("first.png"), fileOf("second.png")];
    const refused = failedActionState<string>({ formError: "断られた" });
    const upload = vi
      .fn()
      .mockResolvedValueOnce(refused)
      .mockResolvedValueOnce(refused)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(succeededActionState("products/second.png"));
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add(files));
    await waitFor(() =>
      expect(result.current.items.map((item) => item.description)).toEqual([
        "断られた",
        "断られた",
      ]),
    );

    const [firstId = "", secondId = ""] = result.current.items.map((item) => item.id);

    act(() => result.current.retry(firstId));
    act(() => result.current.retry(secondId));

    await waitFor(() => expect(result.current.imagePaths).toEqual(["products/second.png"]));

    await act(async () => first.resolve(succeededActionState("products/first.png")));

    expect(result.current.imagePaths).toEqual(["products/first.png", "products/second.png"]);
    expect(
      upload.mock.calls.slice(2).map(([, sent]) => sent.get(PRODUCT_FORM_NAMES.images)),
    ).toEqual(files);
  });

  it("送り直しの通信が切れても、もう一度送り直せる", async () => {
    const upload = vi
      .fn()
      .mockResolvedValueOnce(failedActionState<string>({ formError: "断られた" }))
      .mockRejectedValueOnce(new Error("切れた"))
      .mockResolvedValueOnce(succeededActionState("products/ok.png"));
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add([fileOf("cover.png")]));
    await waitFor(() => expect(result.current.failed).toBe(true));

    const id = result.current.items[0]?.id ?? "";

    await act(async () => result.current.retry(id));
    await waitFor(() => expect(result.current.failed).toBe(true));
    await act(async () => result.current.retry(id));

    await waitFor(() => expect(result.current.imagePaths).toEqual(["products/ok.png"]));
  });

  it("初めて送っている間と、送り終えた後は送り直さない", async () => {
    const first = Promise.withResolvers<ProductImageUploadState>();
    const upload = vi.fn(() => first.promise);
    const { result } = renderHook(() => useProductImages(upload));

    act(() => result.current.add([fileOf("cover.png")]));

    const id = result.current.items[0]?.id ?? "";

    act(() => result.current.retry(id));
    await act(async () => first.resolve(succeededActionState("products/ok.png")));
    act(() => result.current.retry(id));

    expect(upload).toHaveBeenCalledTimes(1);
    expect(result.current.imagePaths).toEqual(["products/ok.png"]);
  });

  it("一覧に無い画像を送り直そうとしても何も起こさない", () => {
    const upload = uploader();
    const { result } = renderHook(() => useProductImages(upload, SAVED));

    act(() => result.current.retry("products/none.png"));

    expect(upload).not.toHaveBeenCalled();
    expect(result.current.imagePaths).toEqual(["products/saved.png"]);
  });

  it("保存済みの画像は送り直さない。既にキーを持っているため", () => {
    const upload = uploader();
    const { result } = renderHook(() => useProductImages(upload, SAVED));

    act(() => result.current.retry("products/saved.png"));

    expect(upload).not.toHaveBeenCalled();
  });
});
