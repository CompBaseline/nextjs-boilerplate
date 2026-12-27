import { describe, expect, it } from "vitest";

import type { ImageChange } from "../../../lib/comparison";
import {
  dropSent,
  EMPTY_REVIEW,
  hasComment,
  isAccepted,
  isSeen,
  markSeen,
  outgoingComments,
  removeComment,
  restoreComment,
  setAccepted,
  writeComment,
} from "./review";

const pointers = { before: "p1", after: "p2" };
const image: ImageChange = { path: "a.png", kind: "changed", before: "x1", after: "x2" };
const added: ImageChange = { path: "b.png", kind: "added", before: null, after: "y2" };
const retaken: ImageChange = { ...image, after: "x3" };

const written = writeComment(EMPTY_REVIEW, pointers, image, "余白");

describe("writeComment", () => {
  it("書いたときに見えていた前後の版と一緒に残す", () => {
    const review = writeComment(written, pointers, added, "追加");

    expect(review.comments).toEqual({
      "a.png": {
        text: "余白",
        before: { pointer: "p1", sha: "x1" },
        after: { pointer: "p2", sha: "x2" },
      },
      "b.png": { text: "追加", before: null, after: { pointer: "p2", sha: "y2" } },
    });
  });

  it("置き場が無い側の版は残さない", () => {
    const review = writeComment(EMPTY_REVIEW, { before: null, after: "p2" }, image, "余白");

    expect(review.comments["a.png"]?.before).toBeNull();
  });

  it("空にしたら、コメントが無い状態に戻す", () => {
    expect(writeComment(written, pointers, image, "").comments).toEqual({});
  });

  it("消した後に書いたら、消したコメントはもう戻せない", () => {
    const review = writeComment(removeComment(written, image), pointers, image, "色");

    expect(restoreComment(review, image)).toBe(review);
    expect(review.comments["a.png"]?.text).toBe("色");
  });
});

describe("removeComment", () => {
  it("消したコメントを取っておく", () => {
    const review = removeComment(written, image);

    expect(review.comments).toEqual({});
    expect(review.removed).toEqual(written.comments);
  });

  it("コメントが無ければ何も変えない", () => {
    expect(removeComment(EMPTY_REVIEW, image)).toBe(EMPTY_REVIEW);
  });
});

describe("restoreComment", () => {
  it("消したコメントを元に戻す", () => {
    expect(restoreComment(removeComment(written, image), image)).toEqual(written);
  });
});

describe("dropSent", () => {
  it("送ったコメントだけを片付け、送った後に直したものは残す", () => {
    const both = writeComment(written, pointers, added, "追加");
    const sent = outgoingComments(both, [image, added]);
    const edited = writeComment(both, pointers, added, "追加を直した");

    expect(Object.keys(dropSent(edited, sent).comments)).toEqual(["b.png"]);
  });

  it("前後の空白だけが違うコメントも、送ったものとして片付ける", () => {
    const spaced = writeComment(EMPTY_REVIEW, pointers, image, " 余白\n");

    expect(dropSent(spaced, outgoingComments(spaced, [image])).comments).toEqual({});
  });
});

describe("setAccepted", () => {
  it("画像ごとに承認を付け外しする", () => {
    const accepted = setAccepted(EMPTY_REVIEW, image, true);

    expect(isAccepted(accepted, image)).toBe(true);
    expect(isAccepted(accepted, added)).toBe(false);
    expect(isAccepted(setAccepted(accepted, image, false), image)).toBe(false);
  });
});

describe("isAccepted", () => {
  it("承認した後に画像が変わったら、承認していないものとみなす", () => {
    expect(isAccepted(setAccepted(EMPTY_REVIEW, image, true), retaken)).toBe(false);
  });
});

describe("markSeen", () => {
  it("見た画像を残し、もう見た画像では何も変えない", () => {
    const seen = markSeen(EMPTY_REVIEW, image);

    expect(isSeen(seen, image)).toBe(true);
    expect(markSeen(seen, image)).toBe(seen);
  });
});

describe("isSeen", () => {
  it("見た後に画像が変わったら、まだ見ていないものとみなす", () => {
    expect(isSeen(markSeen(EMPTY_REVIEW, image), retaken)).toBe(false);
  });
});

describe("hasComment", () => {
  it.each([
    { text: "余白", has: true },
    { text: " \n", has: false },
  ])("$text なら、コメントがあるかは $has", ({ text, has }) => {
    expect(hasComment(writeComment(EMPTY_REVIEW, pointers, image, text), image)).toBe(has);
  });

  it("書いていなければ、無い", () => {
    expect(hasComment(EMPTY_REVIEW, image)).toBe(false);
  });
});

describe("outgoingComments", () => {
  it("一覧の順に、前後の空白を除いて並べる。空白だけのものと、一覧に無い画像のものは送らない", () => {
    const review = [
      { target: added, text: " 追加 " },
      { target: image, text: "余白" },
      { target: { ...image, path: "blank.png" }, text: "  " },
      { target: { ...image, path: "gone.png" }, text: "もう無い画像" },
    ].reduce(
      (current, { target, text }) => writeComment(current, pointers, target, text),
      EMPTY_REVIEW,
    );
    const images = [image, added, { ...image, path: "blank.png" }, { ...image, path: "none.png" }];

    expect(outgoingComments(review, images).map(({ path, text }) => [path, text])).toEqual([
      ["a.png", "余白"],
      ["b.png", "追加"],
    ]);
  });
});
