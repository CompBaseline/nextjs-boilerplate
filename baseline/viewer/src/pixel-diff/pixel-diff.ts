/** 画素の並び。`ImageData` をそのまま渡せる。 */
export type Pixels = {
  readonly width: number;
  readonly height: number;
  /** 左上から行ごとに、赤、緑、青、不透明度を並べたもの。 */
  readonly data: Uint8ClampedArray;
};

/** 違う所を塗った画像と、違う画素の数。 */
export type PixelDiff = Pixels & { readonly count: number };

const CHANGED = [230, 0, 90] as const;

/** 画像の外を表す値。どの画素とも一致しない。 */
const OUTSIDE = -1;

/**
 * 2 枚の画像を 1 画素ずつ比べ、違う所を塗る。
 *
 * @remarks
 * 少しでも違えば数える。CI の比較が許す差もここには出る。同じ画素は、塗った所が目立つように薄くする。
 *
 * @param before - 変更前の画素
 * @param after - 変更後の画素
 * @returns 前後の広いほうに合わせた大きさの画像。片方にしか無い所は、違う画素に数える
 */
export function diffPixels(before: Pixels, after: Pixels): PixelDiff {
  const width = Math.max(before.width, after.width);
  const height = Math.max(before.height, after.height);
  const data = new Uint8ClampedArray(width * height * 4);
  const beforeAt = pixelReader(before);
  const afterAt = pixelReader(after);
  let count = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = beforeAt(x, y);
      const to = afterAt(x, y);
      const at = (y * width + x) * 4;

      if (from === to) {
        data.fill(200 + brightness(to) / 5, at, at + 3);
      } else {
        count++;
        data.set(CHANGED, at);
      }
      data[at + 3] = 255;
    }
  }

  return { width, height, data, count };
}

/**
 * 位置から画素を読む関数を作る。
 *
 * @returns 画素を 1 つの数にまとめて返す関数。画像の外では `OUTSIDE` を返す
 */
function pixelReader({ width, height, data }: Pixels): (x: number, y: number) => number {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  return (x, y) => (x < width && y < height ? view.getUint32((y * width + x) * 4) : OUTSIDE);
}

/**
 * 画素の明るさを求める。
 *
 * @param pixel - 1 つの数にまとめた画素
 * @returns 0 から 255 の明るさ
 */
function brightness(pixel: number): number {
  return ((pixel >>> 24) + ((pixel >>> 16) & 255) + ((pixel >>> 8) & 255)) / 3;
}
