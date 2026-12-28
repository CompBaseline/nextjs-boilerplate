import { useEffect, useState } from "react";

import type { ImageChange } from "../../../lib/comparison";
import type { CompareClient } from "../client/compare-client";
import { diffPixels, type PixelDiff, type Pixels } from "../pixel-diff/pixel-diff";

/** 画面に置ける画像。 */
export type Picture = {
  /** この画面の中だけで使える URL。別の画像へ移ると使えなくなる。 */
  readonly url: string;
  readonly width: number;
  readonly height: number;
};

/** 前後の画像と、その差。 */
export type ImagePair = {
  /** 変更前の画像。新規の画像では null。 */
  readonly before: Picture | null;
  /** 変更後の画像。削除された画像では null。 */
  readonly after: Picture | null;
  /** 違う所。片方しか無い画像では null。 */
  readonly diff: PixelDiff | null;
};

/** 前後の画像の、読み込みの状態。 */
export type ImagePairState =
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "ready"; readonly pair: ImagePair };

/** 読み終えた結果と、その画像。今の画像のものでなければ使わない。 */
type Settled = { readonly image: ImageChange; readonly state: ImagePairState };

const LOADING: ImagePairState = { status: "loading" };

/**
 * 画像の前後を読み込み、違う所を求める。
 *
 * @param client - 比較のサーバーの呼び出し
 * @param comparisonKey - 開いている比較の鍵
 * @param image - 読み込む画像。同じ画像には、同じ参照を渡し続ける
 * @returns 読み込みの状態。画像が替わったら、読み終えるまで `loading` に戻る
 */
export function useImagePair(
  client: Pick<CompareClient, "image">,
  comparisonKey: string,
  image: ImageChange,
): ImagePairState {
  const [settled, setSettled] = useState<Settled | null>(null);

  useEffect(() => {
    let left = false;
    const urls: string[] = [];
    /**
     * 片方の画像を読み込む。
     *
     * @param sha - 画像の中身の SHA。その側に画像が無ければ null
     * @returns 画像と画素。画像が無いか、読む間に離れたら null
     */
    const load = async (sha: string | null) => {
      if (sha === null) return null;
      const blob = await client.image(comparisonKey, sha);
      const pixels = await readPixels(blob);
      if (left) return null;
      const url = URL.createObjectURL(blob);
      urls.push(url);

      return { picture: { url, width: pixels.width, height: pixels.height }, pixels };
    };

    Promise.all([load(image.before), load(image.after)])
      .then(([before, after]) => {
        if (left) return;
        const diff = before && after ? diffPixels(before.pixels, after.pixels) : null;
        const pair = { before: before?.picture ?? null, after: after?.picture ?? null, diff };
        setSettled({ image, state: { status: "ready", pair } });
      })
      .catch((error: unknown) => {
        if (left) return;
        const message = error instanceof Error ? error.message : "画像を読み込めませんでした。";
        setSettled({ image, state: { status: "failed", message } });
      });

    return () => {
      left = true;
      for (const url of urls) URL.revokeObjectURL(url);
      setSettled(null);
    };
  }, [client, comparisonKey, image]);

  return settled?.image === image ? settled.state : LOADING;
}

/**
 * 画像の画素を読む。
 *
 * @param blob - 画像
 * @returns 画素
 * @throws 画像として開けないとき。ブラウザーが画素を渡さないとき
 */
async function readPixels(blob: Blob): Promise<Pixels> {
  const bitmap = await createImageBitmap(blob);
  try {
    const { width, height } = bitmap;
    const context = Object.assign(document.createElement("canvas"), { width, height }).getContext(
      "2d",
      { willReadFrequently: true },
    );
    if (context === null) throw new Error("このブラウザーでは画像を比べられません。");
    context.drawImage(bitmap, 0, 0);

    return context.getImageData(0, 0, width, height);
  } finally {
    bitmap.close();
  }
}
