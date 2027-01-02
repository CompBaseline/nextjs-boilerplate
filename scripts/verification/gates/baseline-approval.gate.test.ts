import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const [HEAD, POINTER, OTHER] = ["a", "b", "c"].map((letter) => letter.repeat(40));

let room: string;

beforeEach(() => {
  room = mkdtempSync(join(tmpdir(), "baseline-approval-"));
  writeFileSync(
    join(room, "gh"),
    `#!${process.execPath}
const { readFileSync } = require("node:fs");
const [, endpoint] = process.argv.slice(2);
const args = process.argv.slice(2).join(" ");
if (endpoint.includes("/events") && !(args.includes("--paginate") && args.includes('select(.label.name == "baseline-approve")') && args.includes('.event == "labeled" or .event == "unlabeled"'))) {
  console.error("gh: Bad Request (HTTP 400)"); process.exit(1);
}
const answers = JSON.parse(readFileSync(${JSON.stringify(join(room, "answers"))}, "utf8"));
const found = Object.entries(answers).find(([part]) => endpoint.includes(part));
if (!found) { console.error("gh: Server Error (HTTP 500)"); process.exit(1); }
console.log(typeof found[1] === "string" ? found[1] : JSON.stringify(found[1]));
`,
  );
  chmodSync(join(room, "gh"), 0o755);
});

afterEach(() => {
  rmSync(room, { recursive: true });
});

function approval(answers: object, ...options: readonly string[]) {
  writeFileSync(join(room, "answers"), JSON.stringify(answers));
  const { status, stdout, stderr } = spawnSync(
    join(ROOT, "node_modules/.bin/tsx"),
    ["scripts/delivery/baseline-store", "approval", ...options],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${room}:${process.env["PATH"]}`,
        GITHUB_REPOSITORY: "owner/name",
        PR: "7",
        HEAD_SHA: HEAD,
        QUEUE_PRS: JSON.stringify([
          { number: 7, sha: OTHER },
          { number: 9, sha: HEAD },
        ]),
      },
    },
  );

  return { status, stdout, stderr };
}

const EVENT = { id: 1, pullRequest: 7, action: "labeled", at: "2026-12-26T00:10:00Z" };

const UNLABELLED = {
  [`contents/baseline/images?ref=${HEAD}`]: POINTER,
  [`commits?path=baseline/images&sha=${HEAD}`]: [{ sha: HEAD }],
  [`commits/${HEAD}/pulls`]: [{ number: 7 }],
  "issues/7/events": "",
};

const LABELLED = {
  ...UNLABELLED,
  "issues/7/events": EVENT,
  "pulls/7": {
    head: { ref: "topic", sha: HEAD, repo: { full_name: "owner/name" } },
    closed_at: null,
  },
  "activity?ref=": { at: "2026-12-26T00:05:00Z", before: "0".repeat(40), after: HEAD },
};

const MOVED = {
  ...LABELLED,
  [`contents/baseline/images?ref=${OTHER}`]: OTHER,
  "activity?ref=": [
    { at: "2026-12-26T00:20:00Z", before: OTHER, after: HEAD },
    { at: "2026-12-26T00:05:00Z", before: "0".repeat(40), after: OTHER },
  ]
    .map((move) => JSON.stringify(move))
    .join("\n"),
};

const CASES = [
  {
    name: "いまの画像に承認が付いている",
    answers: LABELLED,
    status: 0,
    kind: "approved",
    recorded: true,
    message: "✅ #7 で 2026-12-26T00:10:00Z に、今の基準画像が承認されています。",
  },
  {
    name: "前の画像に承認が付いている",
    answers: MOVED,
    status: 1,
    kind: "other-images",
    recorded: true,
    message:
      "❌ #7 の baseline-approve（2026-12-26T00:10:00Z）は、今とは別の基準画像に付いています。画素を確かめ、この PR で一度外して付け直してください。",
  },
  {
    name: "画像を持ち込んだ別の PR にだけ、前の画像への承認が付いている",
    answers: {
      ...MOVED,
      [`commits/${HEAD}/pulls`]: [{ number: 9 }],
      "issues/7/events": "",
      "issues/9/events": { ...EVENT, pullRequest: 9 },
      "pulls/9": LABELLED["pulls/7"],
    },
    status: 1,
    kind: "other-images",
    recorded: false,
    message:
      "❌ #9 の baseline-approve（2026-12-26T00:10:00Z）は、今とは別の基準画像に付いています。画素を確かめ、この PR で一度外して付け直してください。",
  },
  {
    name: "この PR で付けた承認が、後から外されている",
    answers: {
      ...LABELLED,
      "issues/7/events": [
        EVENT,
        { ...EVENT, id: 2, action: "unlabeled", at: "2026-12-26T00:11:00Z" },
      ]
        .map((event) => JSON.stringify(event))
        .join("\n"),
    },
    status: 1,
    kind: "withdrawn",
    recorded: false,
    message:
      "❌ 今の基準画像への承認は、#7 で 2026-12-26T00:11:00Z に baseline-approve が外されて取り消されています。画素を確かめ直し、この PR に baseline-approve を付け直してください。",
  },
  {
    name: "承認の記録が無い",
    answers: UNLABELLED,
    status: 1,
    kind: "missing",
    recorded: false,
    message:
      "❌ 基準画像が変わっています。撮り直しのコメントが並べた前後の絵で画素を確かめ、baseline-approve ラベルを付けてください。",
  },
];

describe("基準画像の承認を判定するコマンド", { timeout: 30_000 }, () => {
  it("キューの最終画像を承認していれば、先行 PR が別の画像を指していても通す", () => {
    const result = approval(
      {
        ...LABELLED,
        [`contents/baseline/images?ref=${OTHER}`]: OTHER,
        [`commits/${HEAD}/pulls`]: [{ number: 9 }],
        "issues/7/events": "",
        "issues/9/events": { ...EVENT, pullRequest: 9 },
        "pulls/9": LABELLED["pulls/7"],
      },
      "--merge-group",
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("#9");
  });

  it("キューの最終画像と異なる先行 PR の承認だけでは通さない", () => {
    const result = approval(
      {
        ...MOVED,
        [`commits/${HEAD}/pulls`]: [{ number: 9 }],
        "issues/9/events": "",
      },
      "--merge-group",
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("今とは別の基準画像");
  });

  it.each(CASES)(
    "$name なら、終了コード $status と、人が読む 1 行だけを出す",
    ({ answers, status, message }) => {
      expect(approval(answers)).toEqual({ status, stdout: `${message}\n`, stderr: "" });
    },
  );

  it.each(CASES)(
    "--json では、$name ことを、同じ終了コード $status のまま種類も添えて出す",
    ({ answers, status, kind, recorded, message }) => {
      const answer = approval(answers, "--json");

      expect(answer.status).toBe(status);
      expect(JSON.parse(answer.stdout)).toEqual({ kind, recorded, message });
    },
  );

  it.each([[], ["--json"]])(
    "調べられなければ、指定 %j でも終了コード 2 で、標準出力は空",
    (...options) => {
      const { status, stdout, stderr } = approval({}, ...options.filter(Boolean));

      expect({ status, stdout }).toEqual({ status: 2, stdout: "" });
      expect(stderr).toContain("基準画像の承認を調べられませんでした");
    },
  );
});
