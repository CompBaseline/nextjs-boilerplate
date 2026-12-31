import { beforeEach, describe, expect, it, vi } from "vitest";

import { PARSED_ENVIRONMENT } from "@/config/environment.fixture";
import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import {
  serveJson,
  serveNoResponseOnce,
  serveStatus,
  serveWrite,
} from "../../../../vitest.setup.msw";
import type { SignedInPerson } from "../auth/session";

const {
  getAccessToken,
  getEnvironment,
  guestReference,
  identifyPerson,
  readCartSession,
  storeCartSession,
  clearCartSession,
} = vi.hoisted(() => ({
  getAccessToken: vi.fn(async (): Promise<string | null> => null),
  getEnvironment: vi.fn(() => PARSED_ENVIRONMENT),
  guestReference: vi.fn(async (): Promise<string | null> => null),
  identifyPerson: vi.fn((identify: () => Promise<SignedInPerson>) => identify()),
  readCartSession: vi.fn(async (): Promise<string | null> => null),
  storeCartSession: vi.fn(async (): Promise<void> => undefined),
  clearCartSession: vi.fn(async (): Promise<void> => undefined),
}));

vi.mock("@/config/environment", () => ({ getEnvironment }));
vi.mock("../auth/session", async () => {
  const { signedInAs } = await import("../auth/session.fixture");

  const session = signedInAs(getAccessToken);

  return {
    ...session,
    identifyPerson: () => identifyPerson(session.identifyPerson),
    readDrawnPair: async () => "a.b",
  };
});
vi.mock("./cart-session", () => ({
  guestReference,
  readCartSession,
  storeCartSession,
  clearCartSession,
}));

import { toProductId } from "@/model/product/product";
import { OTHER_PERSON, SCREEN_PERSON } from "@/model/viewer.fixture";
import { ignoreAttempts } from "../http/submission-tally.fixture";
import {
  addToMyCart,
  clearMyCart,
  getMyCart,
  getSignedInCart,
  mergeGuestCart,
  readCartStamp,
  readCartViewer,
  removeMyCartItem,
  setMyCartItem,
} from "./cart";

const PRODUCT_ID = toProductId("0195f0c2-0000-7000-8000-000000000001");
/** カートをまだ持たない、ログインしていない人。 */
const GUEST = { kind: "guest", reference: null } as const;
/** カートを持つ、ログインしていない人。 */
const CART_GUEST = { kind: "guest", reference: "guest-reference-000001" } as const;
const TOKEN = "2LOUdXuXEQ7Yg2nJRAgDA9yQbLyjGvoITuwDse3u9Z0";

const CART_URL = `${PARSED_ENVIRONMENT.APP_API_BASE_URL}/v1/carts/me`;
const CART_ITEM_URL = `${CART_URL}/items/:productId`;
const CART_MERGE_URL = `${CART_URL}/merge`;

const wireCart = {
  sessionToken: null,
  items: [
    {
      productId: PRODUCT_ID,
      productName: "ワイヤレスイヤホン",
      imagePath: "products/abc.png",
      quantity: 3,
      unitPrice: "19.99",
      issues: [],
      availableQuantity: null,
    },
  ],
  subtotalAmount: 5997,
  expiresAt: null,
};

/** 前のケースの失敗を数えていない client で送るよう、module を読み直す。 */
async function loadWithFreshClient() {
  vi.resetAllMocks();
  vi.resetModules();
  getAccessToken.mockResolvedValue("access-token");
  readCartSession.mockResolvedValue(TOKEN);

  return import("./cart");
}

beforeEach(() => {
  vi.clearAllMocks();
  getAccessToken.mockResolvedValue(null);
  readCartSession.mockResolvedValue(null);
  guestReference.mockResolvedValue(null);
});

describe("getMyCart", () => {
  // ----- 正常系 -----
  it("契約の応答を表示用の明細へ写す", async () => {
    serveJson(CART_URL, wireCart);

    await expect(getMyCart()).resolves.toEqual({
      lines: [
        {
          productId: PRODUCT_ID,
          name: "ワイヤレスイヤホン",
          imageUrl: "https://media.example.test/products/abc.png",
          unitPrice: "19.99",
          quantity: 3,
          issues: [],
          availableQuantity: null,
        },
      ],
      subtotalAmount: 5997,
    });
  });

  it("カートを見ている人を読み終えるまで、中身を取得しない", async () => {
    const reads = serveJson(CART_URL, wireCart);
    const { promise: identified, resolve: identify } = Promise.withResolvers<null>();
    guestReference.mockReturnValue(identified);

    const cart = getMyCart();
    await vi.waitFor(() => expect(guestReference).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reads).toHaveLength(0);

    identify(null);
    await cart;
    expect(reads).toHaveLength(1);
  });

  it("ログインしている人のカートは、資格情報を取れなければ送らずに投げる", async () => {
    getAccessToken.mockResolvedValueOnce("access-token").mockResolvedValue(null);
    const requests = serveJson(CART_URL, wireCart);

    const error = await getMyCart().catch((cause: unknown) => cause);

    expect(findAppError(error)?.kind).toBe(ErrorKind.UNAUTHENTICATED);
    expect(requests).toHaveLength(0);
  });

  it("誰かを言い切れないログイン中の人のカートも、資格情報を取れなければ送らずに投げる", async () => {
    identifyPerson.mockResolvedValueOnce({ kind: "unidentified" });
    const requests = serveJson(CART_URL, wireCart);

    const error = await getMyCart().catch((cause: unknown) => cause);

    expect(findAppError(error)?.kind).toBe(ErrorKind.UNAUTHENTICATED);
    expect(requests).toHaveLength(0);
  });

  it("欠けている名前と単価と画像を null として渡す", async () => {
    serveJson(CART_URL, {
      ...wireCart,
      items: [{ productId: PRODUCT_ID, quantity: 2, issues: ["notFound"] }],
    });

    const cart = await getMyCart();

    expect(cart.lines[0]).toMatchObject({
      name: null,
      imageUrl: null,
      unitPrice: null,
      availableQuantity: null,
    });
  });

  it("ゲストの識別子を持っているとき、ヘッダへ載せて送る", async () => {
    readCartSession.mockResolvedValue(TOKEN);
    const requests = serveJson(CART_URL, wireCart);

    await getMyCart();

    expect(requests[0]?.headers.get("X-Cart-Session")).toBe(TOKEN);
  });

  it("識別子を持っていないとき、認証なしで送る", async () => {
    const requests = serveJson(CART_URL, wireCart);

    await getMyCart();

    expect(requests[0]?.headers.get("X-Cart-Session")).toBeNull();
    expect(requests[0]?.headers.get("Authorization")).toBeNull();
  });

  it("認証済みのとき Bearer を載せる", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveJson(CART_URL, wireCart);

    await getMyCart();

    expect(requests[0]?.headers.get("Authorization")).toBe("Bearer access-token");
  });

  // ----- 異常系 -----
  it("契約と違う応答のとき internal として投げる", async () => {
    serveJson(CART_URL, { items: "壊れた形" });

    await expect(getMyCart()).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.INTERNAL,
    );
  });
});

describe("getSignedInCart", () => {
  // ----- 正常系 -----
  it("認証済みの主体のカートを、表示用の明細へ写す", async () => {
    getAccessToken.mockResolvedValue("access-token");
    serveJson(CART_URL, {
      ...wireCart,
      items: [
        {
          ...wireCart.items[0],
          issues: ["priceIncreased", "insufficientStock"],
          availableQuantity: 2,
        },
      ],
    });

    expect(await getSignedInCart()).toEqual({
      lines: [
        {
          productId: PRODUCT_ID,
          name: "ワイヤレスイヤホン",
          imageUrl: "https://media.example.test/products/abc.png",
          unitPrice: "19.99",
          quantity: 3,
          issues: ["priceIncreased", "insufficientStock"],
          availableQuantity: 2,
        },
      ],
      subtotalAmount: 5997,
    });
  });

  it("ゲストの識別子が残っていても、資格情報だけを載せて送る", async () => {
    getAccessToken.mockResolvedValue("access-token");
    readCartSession.mockResolvedValue(TOKEN);
    const requests = serveJson(CART_URL, wireCart);

    await getSignedInCart();

    expect(requests[0]?.headers.get("Authorization")).toBe("Bearer access-token");
    expect(requests[0]?.headers.get("X-Cart-Session")).toBeNull();
  });

  it("続けて読んでも前の応答を使い回さず、読んだ時点のカートを返す", async () => {
    getAccessToken.mockResolvedValue("access-token");
    serveJson(CART_URL, wireCart);
    await getSignedInCart();
    const requests = serveJson(CART_URL, { ...wireCart, items: [], subtotalAmount: 0 });

    expect(await getSignedInCart()).toEqual({ lines: [], subtotalAmount: 0 });
    expect(requests).toHaveLength(1);
  });

  // ----- 異常系 -----
  it.each([
    ["無い", null],
    ["残っている", TOKEN],
  ])(
    "資格情報が無ければ、ゲストの識別子が%sときも送らず unauthenticated で落とす",
    async (_presence, guest) => {
      readCartSession.mockResolvedValue(guest);
      const requests = serveJson(CART_URL, { ...wireCart, items: [], subtotalAmount: 0 });

      await expect(getSignedInCart()).rejects.toSatisfy(
        (error: unknown) => findAppError(error)?.kind === ErrorKind.UNAUTHENTICATED,
      );
      expect(requests).toHaveLength(0);
    },
  );

  it("接続先が 401 を返したら、送り直さず unauthenticated で落とす", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveStatus("get", CART_URL, 401);

    await expect(getSignedInCart()).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.UNAUTHENTICATED,
    );
    expect(requests).toHaveLength(1);
  });
});

describe("setMyCartItem", () => {
  // ----- 正常系 -----
  it("数量を本文へ載せて設定を送る", async () => {
    const requests = serveWrite("put", CART_ITEM_URL, wireCart);

    await setMyCartItem(GUEST, PRODUCT_ID, 3, ignoreAttempts);

    expect(requests[0]?.url).toBe(`${CART_URL}/items/${PRODUCT_ID}`);
    await expect(requests[0]?.json()).resolves.toEqual({ quantity: 3 });
  });

  it("対象の書き込みの行方だけを知らせる", async () => {
    const onAttempt = vi.fn();
    serveWrite("put", CART_ITEM_URL, wireCart);

    await setMyCartItem(GUEST, PRODUCT_ID, 3, onAttempt);

    expect(onAttempt.mock.calls).toEqual([["sent"], ["completed"]]);
  });

  it("設定後のカートを、取得と同じ表示用の明細へ写して返す", async () => {
    serveWrite("put", CART_ITEM_URL, wireCart);

    await expect(setMyCartItem(GUEST, PRODUCT_ID, 3, ignoreAttempts)).resolves.toMatchObject({
      lines: [{ imageUrl: "https://media.example.test/products/abc.png" }],
    });
  });

  it("発行された識別子を cookie へ引き取る", async () => {
    serveWrite("put", CART_ITEM_URL, {
      ...wireCart,
      sessionToken: TOKEN,
      expiresAt: "2026-09-14T16:31:59+09:00",
    });

    await setMyCartItem(GUEST, PRODUCT_ID, 1, ignoreAttempts);

    expect(storeCartSession).toHaveBeenCalledWith(TOKEN, new Date("2026-09-14T16:31:59+09:00"));
  });

  it.each([
    ["null の", null],
    ["項目ごと無い", undefined],
  ])("識別子が%s応答では cookie を触らない", async (_label, sessionToken) => {
    serveWrite("put", CART_ITEM_URL, { ...wireCart, sessionToken });

    await setMyCartItem(GUEST, PRODUCT_ID, 1, ignoreAttempts);

    expect(storeCartSession).not.toHaveBeenCalled();
    expect(clearCartSession).not.toHaveBeenCalled();
  });

  it.each([
    ["null の", null],
    ["項目ごと無い", undefined],
  ])("有効期限が%s応答に識別子だけ載っているとき、寿命を渡さない", async (_label, expiresAt) => {
    serveWrite("put", CART_ITEM_URL, { ...wireCart, sessionToken: TOKEN, expiresAt });

    await setMyCartItem(GUEST, PRODUCT_ID, 1, ignoreAttempts);

    expect(storeCartSession).toHaveBeenCalledWith(TOKEN, null);
  });

  it("ログインして開いた画面からは、その人の資格情報で送る", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveWrite("put", CART_ITEM_URL, wireCart);

    await setMyCartItem(SCREEN_PERSON, PRODUCT_ID, 3, ignoreAttempts);

    expect(requests[0]?.headers.get("Authorization")).toBe("Bearer access-token");
  });

  it("画面を開いたときと同じゲストのカートには、資格情報なしで送る", async () => {
    readCartSession.mockResolvedValue(TOKEN);
    guestReference.mockResolvedValue(CART_GUEST.reference);
    const requests = serveWrite("put", CART_ITEM_URL, wireCart);

    await setMyCartItem(CART_GUEST, PRODUCT_ID, 3, ignoreAttempts);

    expect(requests[0]?.headers.get("X-Cart-Session")).toBe(TOKEN);
    expect(requests[0]?.headers.get("Authorization")).toBeNull();
  });

  // ----- 異常系 -----
  it("ログインせずに開いた画面からは、その後にログインした人のカートへ送らない", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveWrite("put", CART_ITEM_URL, wireCart);

    await expect(setMyCartItem(GUEST, PRODUCT_ID, 3, ignoreAttempts)).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.VIEWER_CHANGED,
    );
    expect(requests).toHaveLength(0);
  });

  it("画面を開いたときと違うゲストのカートへ送らない", async () => {
    readCartSession.mockResolvedValue(TOKEN);
    guestReference.mockResolvedValue("guest-reference-000002");
    const requests = serveWrite("put", CART_ITEM_URL, wireCart);

    await expect(setMyCartItem(CART_GUEST, PRODUCT_ID, 3, ignoreAttempts)).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.VIEWER_CHANGED,
    );
    expect(requests).toHaveLength(0);
  });

  it("契約が拒んだとき invalid-argument として投げる", async () => {
    serveStatus("put", CART_ITEM_URL, 400);

    await expect(setMyCartItem(GUEST, PRODUCT_ID, 0, ignoreAttempts)).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.INVALID_ARGUMENT,
    );
  });
});

describe("removeMyCartItem", () => {
  // ----- 正常系 -----
  it("対象の明細へ削除を送る", async () => {
    const requests = serveStatus("delete", CART_ITEM_URL, 204);

    await removeMyCartItem(GUEST, PRODUCT_ID, ignoreAttempts);

    expect(requests[0]?.url).toBe(`${CART_URL}/items/${PRODUCT_ID}`);
    expect(requests[0]?.method).toBe("DELETE");
  });

  it("対象の書き込みの行方だけを知らせる", async () => {
    const onAttempt = vi.fn();
    serveStatus("delete", CART_ITEM_URL, 204);

    await removeMyCartItem(GUEST, PRODUCT_ID, onAttempt);

    expect(onAttempt.mock.calls).toEqual([["sent"], ["completed"]]);
  });

  // ----- 異常系 -----
  it("上流が落ちているとき unavailable として投げる", async () => {
    serveStatus("delete", CART_ITEM_URL, 503);

    await expect(removeMyCartItem(GUEST, PRODUCT_ID, ignoreAttempts)).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.UNAVAILABLE,
    );
  });

  it("画面を開いたときと違う人なら送らない", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveStatus("delete", CART_ITEM_URL, 204);

    await expect(removeMyCartItem(GUEST, PRODUCT_ID, ignoreAttempts)).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.VIEWER_CHANGED,
    );
    expect(requests).toHaveLength(0);
  });
});

describe("clearMyCart", () => {
  // ----- 正常系 -----
  it("カートを空にする要求を送る", async () => {
    const requests = serveStatus("delete", CART_URL, 204);

    await clearMyCart(GUEST, ignoreAttempts);

    expect(requests[0]?.url).toBe(CART_URL);
    expect(requests[0]?.method).toBe("DELETE");
  });

  it("対象の書き込みの行方だけを知らせる", async () => {
    const onAttempt = vi.fn();
    serveStatus("delete", CART_URL, 204);

    await clearMyCart(GUEST, onAttempt);

    expect(onAttempt.mock.calls).toEqual([["sent"], ["completed"]]);
  });

  // ----- 異常系 -----
  it("画面を開いたときと違う人なら送らない", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveStatus("delete", CART_URL, 204);

    await expect(clearMyCart(GUEST, ignoreAttempts)).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.VIEWER_CHANGED,
    );
    expect(requests).toHaveLength(0);
  });
});

describe("addToMyCart", () => {
  // ----- 正常系 -----
  it("カートに無い商品なら、数量 1 を設定する", async () => {
    serveJson(CART_URL, { ...wireCart, items: [], subtotalAmount: 0 });
    const requests = serveWrite("put", CART_ITEM_URL, wireCart);

    await addToMyCart(GUEST, PRODUCT_ID, ignoreAttempts);

    await expect(requests[0]?.json()).resolves.toEqual({ quantity: 1 });
  });

  it("対象の書き込みの行方だけを知らせる", async () => {
    const onAttempt = vi.fn();
    serveJson(CART_URL, { ...wireCart, items: [], subtotalAmount: 0 });
    serveWrite("put", CART_ITEM_URL, wireCart);

    await addToMyCart(GUEST, PRODUCT_ID, onAttempt);

    expect(onAttempt.mock.calls).toEqual([["sent"], ["completed"]]);
  });

  it("既に入っている商品なら、いまの数量に 1 を足して設定する", async () => {
    serveJson(CART_URL, wireCart);
    const requests = serveWrite("put", CART_ITEM_URL, wireCart);

    await addToMyCart(GUEST, PRODUCT_ID, ignoreAttempts);

    await expect(requests[0]?.json()).resolves.toEqual({ quantity: 4 });
  });

  it("カートを持つ前に開いた画面からでも、その後に持ったカートへ足す", async () => {
    guestReference.mockResolvedValue(CART_GUEST.reference);
    readCartSession.mockResolvedValue(TOKEN);
    const reads = serveJson(CART_URL, wireCart);
    const requests = serveWrite("put", CART_ITEM_URL, wireCart);

    await addToMyCart(GUEST, PRODUCT_ID, ignoreAttempts);

    expect(reads[0]?.headers.get("X-Cart-Session")).toBe(TOKEN);
    expect(requests[0]?.headers.get("X-Cart-Session")).toBe(TOKEN);
    await expect(requests[0]?.json()).resolves.toEqual({ quantity: 4 });
  });

  it("ログインせずに開いた画面からでも、その後にログインした人のカートへ足す", async () => {
    getAccessToken.mockResolvedValue("access-token");
    serveJson(CART_URL, wireCart);
    const requests = serveWrite("put", CART_ITEM_URL, wireCart);

    await addToMyCart(GUEST, PRODUCT_ID, ignoreAttempts);

    expect(requests[0]?.headers.get("Authorization")).toBe("Bearer access-token");
  });

  it("いまの数量を、照合した人の資格情報で読む", async () => {
    getAccessToken.mockResolvedValueOnce("checked-token").mockResolvedValue("later-token");
    const reads = serveJson(CART_URL, wireCart);
    serveWrite("put", CART_ITEM_URL, wireCart);

    await addToMyCart(SCREEN_PERSON, PRODUCT_ID, ignoreAttempts);

    expect(reads[0]?.headers.get("Authorization")).toBe("Bearer checked-token");
  });

  // ----- 異常系 -----
  it.each([{ kind: "unreadable" }, { kind: "unidentified" }] as const)(
    "画面を開いた人が $kind なら、カートを読まず、送りもしない",
    async (viewer) => {
      getAccessToken.mockResolvedValue("access-token");
      const reads = serveJson(CART_URL, wireCart);
      const writes = serveWrite("put", CART_ITEM_URL, wireCart);

      await expect(addToMyCart(viewer, PRODUCT_ID, ignoreAttempts)).rejects.toSatisfy(
        (error: unknown) => findAppError(error)?.kind === ErrorKind.VIEWER_CHANGED,
      );
      expect(reads).toHaveLength(0);
      expect(writes).toHaveLength(0);
    },
  );

  it("画面を開いたときと違う人なら、カートを読まず、送りもしない", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const reads = serveJson(CART_URL, wireCart);
    const writes = serveWrite("put", CART_ITEM_URL, wireCart);

    await expect(addToMyCart(OTHER_PERSON, PRODUCT_ID, ignoreAttempts)).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.VIEWER_CHANGED,
    );
    expect(reads).toHaveLength(0);
    expect(writes).toHaveLength(0);
  });

  it("数量を読めても、書き込みの資格情報を取れなければ送らない", async () => {
    const reads = serveJson(CART_URL, wireCart);
    getAccessToken.mockImplementation(async () => (reads.length === 0 ? "access-token" : null));
    const writes = serveWrite("put", CART_ITEM_URL, wireCart);

    await expect(addToMyCart(GUEST, PRODUCT_ID, ignoreAttempts)).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.UNAUTHENTICATED,
    );
    expect(writes).toHaveLength(0);
  });

  it("決めた相手の資格情報を取れなければ、カートを読まず、送りもしない", async () => {
    getAccessToken.mockResolvedValueOnce("access-token");
    const reads = serveJson(CART_URL, wireCart);
    const writes = serveWrite("put", CART_ITEM_URL, wireCart);

    await expect(addToMyCart(GUEST, PRODUCT_ID, ignoreAttempts)).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.UNAUTHENTICATED,
    );
    expect(reads).toHaveLength(0);
    expect(writes).toHaveLength(0);
  });

  it("カートを読めなければ送らない", async () => {
    serveStatus("get", CART_URL, 400);
    const writes = serveWrite("put", CART_ITEM_URL, wireCart);

    await expect(addToMyCart(GUEST, PRODUCT_ID, ignoreAttempts)).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.INVALID_ARGUMENT,
    );
    expect(writes).toHaveLength(0);
  });
});

describe("readCartViewer", () => {
  // ----- 正常系 -----
  it("ログインしていれば、その人を返す", async () => {
    getAccessToken.mockResolvedValue("access-token");
    guestReference.mockResolvedValue(CART_GUEST.reference);

    await expect(readCartViewer()).resolves.toEqual(SCREEN_PERSON);
  });

  it.each([
    { name: "カートを持つ", guest: CART_GUEST },
    { name: "カートを持たない", guest: GUEST },
  ])("ログインしていなければ、$nameゲストとして返す", async ({ guest }) => {
    guestReference.mockResolvedValue(guest.reference);

    await expect(readCartViewer()).resolves.toEqual(guest);
  });
});

describe("readCartStamp", () => {
  it.each([
    {
      name: "ログインしている人",
      token: "access-token",
      stamp: { viewer: SCREEN_PERSON.reference, viewedAs: "person" },
    },
    {
      name: "ログインしていない人",
      token: null,
      stamp: { viewer: `guest.${CART_GUEST.reference}`, viewedAs: "guest" },
    },
  ])("$name の値と組を読み、読むたびに違う値を付ける", async ({ token, stamp }) => {
    getAccessToken.mockResolvedValue(token);
    guestReference.mockResolvedValue(CART_GUEST.reference);

    const first = await readCartStamp();
    const second = await readCartStamp();

    expect(first).toEqual({ ...stamp, attempt: null, pair: "a.b", renderId: expect.any(String) });
    expect(second.renderId).not.toBe(first.renderId);
  });
});

describe("mergeGuestCart", () => {
  // ----- 正常系 -----
  it("引き継ぎの結果を表示用の形へ写す", async () => {
    readCartSession.mockResolvedValue(TOKEN);
    getAccessToken.mockResolvedValue("access-token");
    serveWrite("post", CART_MERGE_URL, { clamped: [PRODUCT_ID], dropped: [] });

    await expect(mergeGuestCart()).resolves.toEqual({
      clampedProductIds: [PRODUCT_ID],
      droppedProductIds: [],
    });
  });

  it.each([
    { name: "登録から継続するとき", attempt: "registration-attempt", key: "registration-attempt" },
    { name: "通常の認証のとき", attempt: undefined, key: null },
  ])("$name のカート識別子と冪等キーを送信条件に合わせる", async ({ attempt, key }) => {
    readCartSession.mockResolvedValue(TOKEN);
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveWrite("post", CART_MERGE_URL, { clamped: [], dropped: [] });

    await mergeGuestCart(attempt);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.get("X-Cart-Session")).toBe(TOKEN);
    expect(requests[0]?.headers.get("Idempotency-Key")).toBe(key);
  });

  it("成功したとき、引き継ぎ元の識別子を破棄する", async () => {
    readCartSession.mockResolvedValue(TOKEN);
    getAccessToken.mockResolvedValue("access-token");
    serveWrite("post", CART_MERGE_URL, { clamped: [], dropped: [] });

    await mergeGuestCart();

    expect(clearCartSession).toHaveBeenCalledOnce();
  });

  it("引き継ぐ識別子が無いとき、何も送らず null を返す", async () => {
    const requests = serveWrite("post", CART_MERGE_URL, { clamped: [], dropped: [] });

    await expect(mergeGuestCart()).resolves.toBeNull();
    expect(requests).toHaveLength(0);
  });

  // ----- 異常系 -----
  it("失敗したとき、識別子を残したまま投げる", async () => {
    readCartSession.mockResolvedValue(TOKEN);
    getAccessToken.mockResolvedValue("access-token");
    serveStatus("post", CART_MERGE_URL, 401);

    await expect(mergeGuestCart()).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.UNAUTHENTICATED,
    );
    expect(clearCartSession).not.toHaveBeenCalled();
  });

  it("資格情報が無ければ送らず、識別子を残したまま未認証で落とす", async () => {
    readCartSession.mockResolvedValue(TOKEN);
    const requests = serveWrite("post", CART_MERGE_URL, { clamped: [], dropped: [] });

    await expect(mergeGuestCart()).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.UNAUTHENTICATED,
    );
    expect(requests).toHaveLength(0);
    expect(clearCartSession).not.toHaveBeenCalled();
  });

  it("試行の識別子があれば、応答の無い試行のあと、同じ冪等キーで自動で再送する", async () => {
    const fresh = await loadWithFreshClient();
    const answered = serveWrite("post", CART_MERGE_URL, { clamped: [], dropped: [] });
    const lost = serveNoResponseOnce("post", CART_MERGE_URL);

    await fresh.mergeGuestCart("registration-attempt");

    expect(lost).toHaveLength(1);
    expect(answered).toHaveLength(1);
    expect(lost[0]?.headers.get("Idempotency-Key")).toBe("registration-attempt");
    expect(answered[0]?.headers.get("Idempotency-Key")).toBe("registration-attempt");
  });

  it("試行の識別子が無ければ、失敗しても送り直さず、冪等キーも載せない", async () => {
    const fresh = await loadWithFreshClient();
    const requests = serveStatus("post", CART_MERGE_URL, 503);

    await expect(fresh.mergeGuestCart()).rejects.toThrow();

    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.get("Idempotency-Key")).toBeNull();
  });
});
