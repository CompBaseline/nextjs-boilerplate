import { describe, expect, it } from "vitest";

import { IDEMPOTENCY_KEY_FIELD } from "../idempotency-key";
import { VIEWER_FIELD } from "../viewer";
import {
  formDataOf,
  HELD_SEAL_FIELD,
  heldTextOf,
  readHeldSeal,
  toHeldFormData,
  withHeldContent,
} from "./held-form";
import type { HeldContent } from "./held-value";

const CONTENT: HeldContent = [
  ["body", "本文"],
  ["tags", ["a", "b"]],
];

describe("formDataOf", () => {
  // ----- 正常系 -----
  it("値の並びは、同じ名前の項目を並べて載せる", () => {
    const formData = formDataOf(CONTENT);

    expect(formData.get("body")).toBe("本文");
    expect(formData.getAll("tags")).toStrictEqual(["a", "b"]);
  });
});

describe("toHeldFormData", () => {
  // ----- 正常系 -----
  it("キー、封、画面を開いた人と、控えに入れない値だけを載せる", () => {
    const formData = toHeldFormData({ key: "key", seal: "seal" }, "viewer", {
      returnUrl: "/mypage",
    });

    expect([...formData.entries()]).toStrictEqual([
      ["returnUrl", "/mypage"],
      [VIEWER_FIELD, "viewer"],
      [IDEMPOTENCY_KEY_FIELD, "key"],
      [HELD_SEAL_FIELD, "seal"],
    ]);
  });

  it("控えに入れない値を渡さなければ、キー、封、画面を開いた人だけを載せる", () => {
    const formData = toHeldFormData({ key: "key", seal: "seal" }, "viewer");

    expect([...formData.entries()]).toStrictEqual([
      [VIEWER_FIELD, "viewer"],
      [IDEMPOTENCY_KEY_FIELD, "key"],
      [HELD_SEAL_FIELD, "seal"],
    ]);
  });

  // ----- 異常系 -----
  it("控えに入れない値にキー、封、人と同じ名前があっても、この送信の値にする", () => {
    const formData = toHeldFormData({ key: "key", seal: "seal" }, "viewer", {
      [VIEWER_FIELD]: "x",
      [IDEMPOTENCY_KEY_FIELD]: "x",
      [HELD_SEAL_FIELD]: "x",
    });

    expect(formData.getAll(VIEWER_FIELD)).toStrictEqual(["viewer"]);
    expect(formData.getAll(IDEMPOTENCY_KEY_FIELD)).toStrictEqual(["key"]);
    expect(formData.getAll(HELD_SEAL_FIELD)).toStrictEqual(["seal"]);
  });
});

describe("withHeldContent", () => {
  // ----- 正常系 -----
  it("封の中の内容に、届いたキーと、名指しした項目を足す", () => {
    const received = toHeldFormData({ key: "key", seal: "seal" }, "viewer", {
      returnUrl: "/mypage",
      other: "x",
    });

    expect([...withHeldContent(CONTENT, received, ["returnUrl"]).entries()]).toStrictEqual([
      ["body", "本文"],
      ["tags", "a"],
      ["tags", "b"],
      [IDEMPOTENCY_KEY_FIELD, "key"],
      ["returnUrl", "/mypage"],
    ]);
  });

  it("form として届いた改行は CRLF に変わるが、封の中の改行は変わらない", async () => {
    const body = "1 行目\n2 行目";
    const received = await new Response(formDataOf([["body", body]])).formData();

    expect(received.get("body")).toBe("1 行目\r\n2 行目");
    expect(withHeldContent([["body", body]], received, []).get("body")).toBe(body);
  });

  // ----- 異常系 -----
  it("内容の項目が封の外で届いても、封の中の値にする", () => {
    const received = formDataOf([
      ["body", "別の本文"],
      ["tags", ["c"]],
    ]);

    const formData = withHeldContent(CONTENT, received, []);

    expect(formData.getAll("body")).toStrictEqual(["本文"]);
    expect(formData.getAll("tags")).toStrictEqual(["a", "b"]);
  });

  it("封の中にキーや名指しした項目があっても、届いた値にする", () => {
    const content: HeldContent = [
      [IDEMPOTENCY_KEY_FIELD, "x"],
      ["returnUrl", "/x"],
    ];

    const formData = withHeldContent(content, new FormData(), ["returnUrl"]);

    expect([...formData.keys()]).toStrictEqual([]);
  });
});

describe("readHeldSeal", () => {
  // ----- 正常系 -----
  it("載っている封を読む", () => {
    expect(readHeldSeal(formDataOf([[HELD_SEAL_FIELD, "seal"]]))).toBe("seal");
  });

  // ----- 異常系 -----
  it("封が無ければ、空文字を返す", () => {
    expect(readHeldSeal(new FormData())).toBe("");
  });

  it("封の項目がファイルなら、空文字を返す", () => {
    const formData = new FormData();
    formData.set(HELD_SEAL_FIELD, new File(["seal"], "seal.txt"));

    expect(readHeldSeal(formData)).toBe("");
  });
});

describe("heldTextOf", () => {
  // ----- 正常系 -----
  it("名前の合う欄の文を返す", () => {
    expect(heldTextOf(CONTENT, "body")).toBe("本文");
  });

  // ----- 異常系 -----
  it.each(["missing", "tags"])("欄が無いか、文でなければ（%s）空文字を返す", (name) => {
    expect(heldTextOf(CONTENT, name)).toBe("");
  });
});
