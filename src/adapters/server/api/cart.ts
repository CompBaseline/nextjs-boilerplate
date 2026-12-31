import "server-only";

import { cache } from "react";
import type { z } from "zod";

import type { Cart, CartMergeResult } from "@/model/cart/cart";
import type { ProductId } from "@/model/product/product";
import { toProductId } from "@/model/product/product";
import { type PersonalStamp, type ScreenViewer, toViewerValue } from "@/model/viewer";

import {
  DeleteCartsMeItemResponse,
  DeleteCartsMeResponse,
  GetCartsMeResponse,
  PostCartsMeMergeResponse,
  PutCartsMeItemResponse,
} from "../../gen/api/endpoints.zod";
import type { CartItemPutRequest } from "../../gen/api/model";
import { createRandomToken } from "../auth/random-token";
import { readDrawnPair } from "../auth/session";
import { type GuestPass, readViewer } from "../auth/viewer";
import { type AttemptObserver, IDEMPOTENCY_KEY_HEADER } from "../http/request";
import {
  getCarryOverClient,
  getUserScopedClient,
  getViewerWriteClient,
} from "../http/user-scoped-client";
import { resolveMediaUrl } from "../media/media-url";
import {
  clearCartSession,
  guestReference,
  readCartSession,
  storeCartSession,
} from "./cart-session";

/** ゲストのカートを指すヘッダの名前。 */
const CART_SESSION_HEADER = "X-Cart-Session";

const CART_PATH = "/v1/carts/me";

type WireCart = z.infer<typeof GetCartsMeResponse>;

/**
 * ゲストの識別子をヘッダへ組む。まだ発行されていなければ何も付けない。
 *
 * @remarks
 * 認証済みの呼び出しでも付けたままにします。契約は両方が提示された場合に認証済みの主体を採ると
 * 定めており、こちらで優先順位を判断すると同じ規則が 2 箇所に生まれます。
 *
 * @returns ゲストの識別子ヘッダ。未発行なら undefined
 */
async function cartSessionHeader(): Promise<Readonly<Record<string, string>> | undefined> {
  const token = await readCartSession();

  return token === null ? undefined : { [CART_SESSION_HEADER]: token };
}

/**
 * ログインしていない人としてカートを操作するときの、相手の見分け方を組む。
 *
 * @returns 相手の見分け方
 */
async function guestPass(): Promise<GuestPass> {
  return { reference: await guestReference() };
}

/**
 * カートを見ている人を読む。
 *
 * @remarks
 * ログインしていなければ、ゲストのカートで見分けます。カートの中身と同じ描画の中で読みます。
 *
 * @returns カートを見ている人
 */
export async function readCartViewer(): Promise<ScreenViewer> {
  const viewer = await readViewer();

  return viewer.kind === "guest" ? { kind: "guest", reference: await guestReference() } : viewer;
}

/**
 * カートの中身や、カートへの操作の結果を、その人の物として囲むための値を読む。
 *
 * @returns カートを見ている人と、いまの組と、読むたびに替わる値
 */
export async function readCartStamp(): Promise<PersonalStamp> {
  const [viewer, pair] = await Promise.all([readCartViewer(), readDrawnPair()]);

  return {
    viewer: toViewerValue(viewer),
    viewedAs: viewer.kind === "guest" ? "guest" : "person",
    attempt: null,
    pair,
    renderId: createRandomToken(),
  };
}

/**
 * 契約の応答を表示用の型へ写す。画像はオブジェクトキーのまま渡さず、ここで表示 URL へ解決する。
 *
 * @param wire - 契約のカート応答
 * @returns 表示用のカート
 */
function toCart(wire: WireCart): Cart {
  return {
    lines: wire.items.map((item) => ({
      productId: toProductId(item.productId),
      name: item.productName ?? null,
      imageUrl: resolveMediaUrl(item.imagePath ?? null),
      unitPrice: item.unitPrice ?? null,
      quantity: item.quantity,
      issues: item.issues,
      availableQuantity: item.availableQuantity ?? null,
    })),
    subtotalAmount: wire.subtotalAmount,
  };
}

/**
 * 発行されたばかりの識別子を cookie へ引き取る。
 *
 * @remarks
 * 識別子が載るのは、その呼び出しがゲストのカートを新しく作ったときだけです。載っていない応答で
 * 手元の cookie を消さないのは、既に持っている識別子がそのまま生きているためです。
 *
 * @param wire - カート操作の契約応答
 */
async function keepIssuedSession(wire: WireCart): Promise<void> {
  if (wire.sessionToken === undefined || wire.sessionToken === null) {
    return;
  }

  await storeCartSession(
    wire.sessionToken,
    wire.expiresAt === undefined || wire.expiresAt === null ? null : new Date(wire.expiresAt),
  );
}

/**
 * 自分のカートを、明細ごとの再評価つきで取得する。
 *
 * @remarks
 * この取得はカートを作りません。ゲストの識別子がまだ無い利用者にも、空のカートが返ります。
 *
 * 1 リクエストの中で外枠と画面の双方がカートを読むため memo 化します。
 *
 * @returns 自分のカート
 * @throws ログインしている人のカートなのに資格情報を取れなければ、`UNAUTHENTICATED` で投げる
 */
export const getMyCart = cache(async (): Promise<Cart> => {
  const viewer = await readCartViewer();

  return toCart(
    await getUserScopedClient().request({
      path: CART_PATH,
      allowAnonymous: viewer.kind === "guest",
      headers: await cartSessionHeader(),
      schema: GetCartsMeResponse,
    }),
  );
});

/**
 * ログイン中の主体のカートを取得する。
 *
 * @remarks
 * 資格情報が無ければ、送らずに `UNAUTHENTICATED` で投げます。{@link getMyCart} は、ログインしていない
 * 人にはゲストのカートを返します。
 *
 * @returns ログイン中の主体のカート
 */
export async function getSignedInCart(): Promise<Cart> {
  return toCart(
    await getUserScopedClient().request({
      path: CART_PATH,
      schema: GetCartsMeResponse,
    }),
  );
}

/**
 * カートの明細の数量を設定する。
 *
 * @remarks
 * 加算ではなく設定です。同じ要求が 2 度届いても結果が変わらないため、`Idempotency-Key` を
 * 要しません（冪等性は明細の自然キーから来ます）。
 *
 * ゲストの識別子はこの操作でだけ発行されます。取得や削除はカートを作らないため、発行された値を
 * 受け取れる口がここしかありません。
 *
 * 在庫を超えた数量も拒まれません。買えるかどうかは明細の `issues` として返ります。
 *
 * @param viewer - 画面を開いた人
 * @param productId - 対象の商品
 * @param quantity - 設定後の数量
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数
 * @returns 設定後のカート（取得と同じく再評価つき）
 */
export async function setMyCartItem(
  viewer: ScreenViewer,
  productId: ProductId,
  quantity: number,
  onAttempt: AttemptObserver,
): Promise<Cart> {
  return putItem(viewer, productId, quantity, onAttempt);
}

/**
 * 商品を、いまのカートに 1 つ足す。
 *
 * @remarks
 * ログインせずに開いた画面からは、その後にログインした人のカートにも足せます。ログイン前の
 * カートの内容も、画面に出ている数量も使わないためです。数を設定する {@link setMyCartItem} には、この例外を
 * 使いません。
 *
 * 足す相手は始めに 1 人に決めます。途中でログインが切れたら、別のカートへ書かずに止めます。
 *
 * 契約の設定は絶対値を取るため、いまの数量を読んでから 1 を足して送ります。読んでから送るまでの間に
 * 別の画面が同じ商品を操作した場合、後から届いた側の数量になります。
 *
 * @param viewer - 画面を開いた人
 * @param productId - 足す商品
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数
 */
export async function addToMyCart(
  viewer: ScreenViewer,
  productId: ProductId,
  onAttempt: AttemptObserver,
): Promise<void> {
  const target = viewer.kind === "guest" ? await readCartViewer() : viewer;
  const { items } = await getUserScopedClient().request({
    path: CART_PATH,
    viewer: target,
    guest: await guestPass(),
    headers: await cartSessionHeader(),
    schema: GetCartsMeResponse,
  });
  const inCart = items.find((item) => item.productId === productId)?.quantity ?? 0;

  await putItem(target, productId, inCart + 1, onAttempt);
}

/**
 * 明細の数量を設定する要求を送る。
 *
 * @param viewer - 画面を開いた人
 * @param productId - 対象の商品
 * @param quantity - 設定後の数量
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数
 * @returns 設定後のカート
 */
async function putItem(
  viewer: ScreenViewer,
  productId: ProductId,
  quantity: number,
  onAttempt: AttemptObserver,
): Promise<Cart> {
  const wire = await getViewerWriteClient().request({
    path: `${CART_PATH}/items/${encodeURIComponent(productId)}`,
    method: "PUT",
    viewer,
    guest: await guestPass(),
    headers: await cartSessionHeader(),
    body: { quantity } satisfies CartItemPutRequest,
    onAttempt,
    schema: PutCartsMeItemResponse,
  });

  await keepIssuedSession(wire);

  return toCart(wire);
}

/**
 * カートから明細を取り除く。
 *
 * @remarks
 * 対象が無くても成功します。公開が止まった商品も取り除けます（そうでないと、買えない明細を
 * 利用者が片付けられません）。
 *
 * @param viewer - 画面を開いた人
 * @param productId - 取り除く商品
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数
 */
export async function removeMyCartItem(
  viewer: ScreenViewer,
  productId: ProductId,
  onAttempt?: AttemptObserver,
): Promise<void> {
  await getViewerWriteClient().request({
    path: `${CART_PATH}/items/${encodeURIComponent(productId)}`,
    method: "DELETE",
    viewer,
    guest: await guestPass(),
    headers: await cartSessionHeader(),
    onAttempt,
    schema: DeleteCartsMeItemResponse,
  });
}

/**
 * ゲストのカートを、いま認証されている利用者へ引き継ぐ。
 *
 * @remarks
 * この操作だけが認証を要します。所有者を確定させる操作であり、匿名では成り立たないためです。
 *
 * バックエンド上に引き継ぐカートが無い場合（引き継ぎ済み・期限切れ・未知の識別子）は、
 * 失われた明細がない結果を返します。引き継げた場合は数量や明細数の上限を超えた分だけが結果に載ります。
 *
 * **成功したら手元の識別子を破棄します。** 引き継いだ時点でゲストのカートは消え、
 * その識別子はどこも指さなくなります。残すと二重適用の経路になります。失敗したときは残します。
 * 指していたカートがまだ生きており、次の機会に引き継げるためです。
 *
 * @param attempt - 登録から継続する場合に再送を照合する試行。通常の認証の往復では省略する
 * @returns 引き継ぐ識別子を持っていなければ null
 */
export async function mergeGuestCart(attempt?: string): Promise<CartMergeResult | null> {
  const token = await readCartSession();

  if (token === null) {
    return null;
  }

  const wire = await getCarryOverClient().request({
    path: `${CART_PATH}/merge`,
    method: "POST",
    headers:
      attempt === undefined
        ? { [CART_SESSION_HEADER]: token }
        : { [CART_SESSION_HEADER]: token, [IDEMPOTENCY_KEY_HEADER]: attempt },
    idempotent: attempt !== undefined,
    schema: PostCartsMeMergeResponse,
  });

  await clearCartSession();

  return {
    clampedProductIds: wire.clamped.map(toProductId),
    droppedProductIds: wire.dropped.map(toProductId),
  };
}

/**
 * カートを空にする。
 *
 * @remarks
 * カートそのものは残ります。空のカートは正当な状態であり、行ごと消すと識別子が発行し直されて
 * 利用者の同一性が切れます。
 *
 * @param viewer - 画面を開いた人
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数
 */
export async function clearMyCart(viewer: ScreenViewer, onAttempt: AttemptObserver): Promise<void> {
  await getViewerWriteClient().request({
    path: CART_PATH,
    method: "DELETE",
    viewer,
    guest: await guestPass(),
    headers: await cartSessionHeader(),
    onAttempt,
    schema: DeleteCartsMeResponse,
  });
}
