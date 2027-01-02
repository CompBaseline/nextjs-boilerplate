// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

const { reportShown } = vi.hoisted(() => ({ reportShown: vi.fn() }));

vi.mock("@/adapters/client/api/submissions", () => ({ submissionRecordPorts: { reportShown } }));

import { shownCompletions } from "@/components/known-completions";
import { PersonalContent, PersonalWatch } from "@/components/personal-content";
import {
  recordedActions,
  SeenObserver,
  stoppedReply,
} from "@/components/recorded-submission.fixture";
import { ToastProvider } from "@/components/shell/toaster/toaster";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import type { PersonalView } from "@/model/viewer";

import { CLAIM_ACTIONS, ClaimStage, claimAnswer } from "../../../claim-stage.fixture";
import { CLAIM_CODE_FIELD } from "../../../form-names";
import { CLAIM_CONFLICT, type ClaimCouponFormState } from "../../../form-state";
import { ClaimForm } from "./claim-form";

/** 送り直しへの拒否を、サーバーが結果の分からない失敗に替えたときの文言。 */
const UNCLEAR_MESSAGE = getDefaultErrorMeta(ErrorKind.INTERNAL).message;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REJECTED_MESSAGE = "このコードでは受け取れません。コードを確かめてください。";

const LOCKED_MESSAGE =
  "前回の受け取りの結果が分かるまで、コードは書き換えられません。同じコードでもう一度お試しください。";

function renderForm() {
  return render(
    <ToastProvider>
      <ClaimStage>
        <ClaimForm actions={CLAIM_ACTIONS} />
      </ClaimStage>
    </ToastProvider>,
  );
}

/** 欄へコードを入れて受け取る。 */
async function claim(code: string): Promise<void> {
  const user = userEvent.setup();
  const field = screen.getByLabelText("キャンペーンコード");

  await user.clear(field);
  await user.type(field, code);
  await user.click(screen.getByRole("button", { name: "受け取る" }));
  await act(() => new Promise((resolve) => setTimeout(resolve)));
}

/** 欄に触れずに、もう一度受け取る。 */
async function resend(): Promise<void> {
  await userEvent.setup().click(screen.getByRole("button", { name: "受け取る" }));
}

/** n 回目の送信に載っていた内容。 */
function sentAt(index: number): FormData {
  const formData = claimAnswer.mock.calls[index]?.[0];

  if (formData === undefined) {
    throw new Error(`${index + 1} 回目の送信がありません。`);
  }

  return formData;
}

function keySentAt(index: number): FormDataEntryValue | null {
  return sentAt(index).get(IDEMPOTENCY_KEY_FIELD);
}

vi.stubGlobal("IntersectionObserver", SeenObserver);

beforeEach(() => {
  claimAnswer.mockReset().mockResolvedValue(succeededActionState(undefined));
  reportShown.mockReset().mockResolvedValue(undefined);
});

/** 区画の中で受け取り、知らせが見えたことを、後から伝えられるようにする。 */
async function claimInRegion() {
  const seen: (() => void)[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(notify: (entries: readonly object[]) => void) {
        const box = { height: 10 };
        seen.push(() =>
          notify([{ isIntersecting: true, boundingClientRect: box, intersectionRect: box }]),
        );
      }
      observe() {}
      disconnect() {}
    },
  );
  onTestFinished(() => void vi.stubGlobal("IntersectionObserver", SeenObserver));
  shownCompletions.clear();

  let view: PersonalView = { kind: "shown" };
  const arrive = vi.fn<(id: string) => void>();
  const watcher = {
    arrive,
    leave: vi.fn(),
    isShown: () => view.kind === "shown",
    reveal: () => view.kind === "shown",
    isConfirmed: () => view.kind === "shown",
    hear: vi.fn(),
  };
  const draw = () => (
    <PersonalWatch
      views={{ views: new Map(arrive.mock.calls.map(([id]) => [id, view])), reasons: new Set() }}
      watcher={watcher}
    >
      <ToastProvider>
        <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
          <ClaimStage>
            <ClaimForm actions={CLAIM_ACTIONS} />
          </ClaimStage>
        </PersonalContent>
      </ToastProvider>
    </PersonalWatch>
  );
  const { rerender } = render(draw());
  await claim("SPRING");
  await screen.findByText("クーポンを受け取りました");

  return {
    turn: (next: PersonalView) => {
      view = next;
      rerender(draw());
    },
    notifySeen: () =>
      act(async () => {
        for (const notify of seen) notify();
        await new Promise((resolve) => setTimeout(resolve));
      }),
  };
}

/** サーバーが描いた HTML から始める。アプリの React に揃え、hydration のあいだ鍵の欄を書かせない。 */
function hydrateServed() {
  const tree = (
    <ToastProvider>
      <ClaimStage>
        <ClaimForm actions={CLAIM_ACTIONS} />
      </ClaimStage>
    </ToastProvider>
  );
  const container = document.createElement("div");
  const markup = renderToString(tree);
  container.append(...new DOMParser().parseFromString(markup, "text/html").body.childNodes);
  document.body.append(container);
  const field = container.querySelector<HTMLInputElement>(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`);

  if (field === null) {
    throw new Error("鍵の欄がありません。");
  }

  const served = field.value;
  Object.defineProperty(field, "defaultValue", { configurable: true, set: () => undefined });
  render(tree, { container, hydrate: true });
  Reflect.deleteProperty(field, "defaultValue");

  return { field, served };
}

describe("ClaimForm", () => {
  // ----- まだ送っていないとき -----
  it("サーバーが描いた画面では、HTML に載った鍵を送り、結果が定まらなければ同じ鍵で送り直す", async () => {
    claimAnswer.mockResolvedValue(failedActionState({ kind: ErrorKind.UNAVAILABLE }));
    const { served } = hydrateServed();

    await claim("WELCOME");
    await resend();

    expect(served).toMatch(UUID);
    expect(keySentAt(0)).toBe(served);
    expect(keySentAt(1)).toBe(served);
  });

  it("サーバーが描いた HTML では、form の送信先をページごとの POST にしない", () => {
    const markup = renderToString(
      <ToastProvider>
        <ClaimStage>
          <ClaimForm actions={CLAIM_ACTIONS} />
        </ClaimStage>
      </ToastProvider>,
    );

    expect(markup).toContain("<form");
    expect(markup).not.toContain('method="POST"');
  });

  it("応答を待つあいだはコードを書き換えさせず、2 回目の送信を捨てる", async () => {
    let answer: () => void = () => undefined;
    claimAnswer.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(failedActionState({ kind: ErrorKind.UNAVAILABLE }));
        }),
    );
    renderForm();
    const field = screen.getByLabelText<HTMLInputElement>("キャンペーンコード");
    await userEvent.setup().type(field, "WELCOME");

    await act(async () => {
      field.form?.requestSubmit();
      field.form?.requestSubmit();
    });

    expect(field).toHaveAttribute("readOnly");
    expect(field).toBeEnabled();

    await act(async () => answer());

    expect(claimAnswer).toHaveBeenCalledOnce();
  });

  it("押した後に書き換えていても、応答を待つあいだも結果が定まらない後も、送ったコードを欄に出す", async () => {
    let answer: () => void = () => undefined;
    claimAnswer.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(failedActionState({ kind: ErrorKind.UNAVAILABLE }));
        }),
    );
    renderForm();
    const field = screen.getByLabelText<HTMLInputElement>("キャンペーンコード");
    await userEvent.setup().type(field, "EDITED");
    const PlainFormData = FormData;
    onTestFinished(() => {
      vi.stubGlobal("FormData", PlainFormData);
    });
    vi.stubGlobal(
      "FormData",
      class extends PlainFormData {
        constructor(form?: HTMLFormElement, submitter?: HTMLElement | null) {
          super(form, submitter);
          field.value = "EDITED";
        }
      },
    );

    await act(async () => {
      field.value = "PRESSED";
      field.form?.requestSubmit();
    });

    expect(sentAt(0).get(CLAIM_CODE_FIELD)).toBe("PRESSED");
    expect(field).toHaveAttribute("readOnly");
    expect(field).toHaveValue("PRESSED");

    await act(async () => answer());

    expect(field).toHaveValue("PRESSED");

    await resend();

    expect(sentAt(1).get(CLAIM_CODE_FIELD)).toBe("PRESSED");
    expect(keySentAt(1)).toBe(keySentAt(0));
  });

  it("入力が空でも受け取りの操作は押せる", () => {
    renderForm();

    expect(screen.getByRole("button", { name: "受け取る" })).not.toHaveAttribute("aria-disabled");
  });

  it("コードが必須であることを入力欄が伝える", () => {
    renderForm();

    expect(screen.getByLabelText("キャンペーンコード")).toHaveAttribute("aria-required", "true");
    expect(screen.getByText("必須")).toBeVisible();
  });

  it.each([
    ["空", ""],
    ["空白だけ", "   "],
  ])("%sのまま押したら送らず、入力を促す文言を欄に紐づけて出す", async (_label, code) => {
    const user = userEvent.setup();

    renderForm();

    const field = screen.getByLabelText("キャンペーンコード");

    if (code !== "") {
      await user.type(field, code);
    }
    await user.click(screen.getByRole("button", { name: "受け取る" }));

    expect(claimAnswer).not.toHaveBeenCalled();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription("キャンペーンコードを入力してください。");
  });

  it("空のまま押した後に入力し直すと、入力を促す文言を消す", async () => {
    const user = userEvent.setup();

    renderForm();
    await user.click(screen.getByRole("button", { name: "受け取る" }));
    await user.type(screen.getByLabelText("キャンペーンコード"), "S");

    expect(screen.queryByText("キャンペーンコードを入力してください。")).not.toBeInTheDocument();
    expect(screen.getByLabelText("キャンペーンコード")).not.toHaveAttribute("aria-invalid");
  });

  it("入れたコードと uuid の冪等キーを送る", async () => {
    renderForm();

    await claim("SPRING");

    expect(sentAt(0).get(CLAIM_CODE_FIELD)).toBe("SPRING");
    expect(keySentAt(0)).toMatch(UUID);
  });

  it("項目の誤りが無ければ、入力欄に不正のマーカーを付けない", () => {
    renderForm();

    expect(screen.getByLabelText("キャンペーンコード")).not.toHaveAttribute("aria-invalid");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderForm();

    expect((await axe(container)).violations).toEqual([]);
  });

  // ----- 送っているとき -----
  it("送信中は待っている旨の名前に替わり、押せなくなる", async () => {
    let settle: (() => void) | undefined;

    claimAnswer.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = () => resolve(succeededActionState(undefined));
        }),
    );
    renderForm();

    try {
      await claim("SPRING");

      expect(await screen.findByRole("button", { name: "受け取っています" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    } finally {
      await act(async () => {
        settle?.();
      });
    }
  });

  // ----- 受け取れたとき -----
  it("成立したら、入力を片付けて toast で知らせる", async () => {
    renderForm();

    await claim("SPRING");

    expect(await screen.findByText("クーポンを受け取りました")).toBeVisible();
    expect(screen.getByLabelText("キャンペーンコード")).toHaveValue("");
  });

  it("残されていた画面へ戻っても、同じ成立は 1 度だけ知らせる", async () => {
    const draw = (mode: "visible" | "hidden") => (
      <ToastProvider>
        <Activity mode={mode}>
          <ClaimStage>
            <ClaimForm actions={CLAIM_ACTIONS} />
          </ClaimStage>
        </Activity>
      </ToastProvider>
    );
    const { rerender } = render(draw("visible"));
    await claim("SPRING");
    expect(await screen.findAllByText("クーポンを受け取りました")).toHaveLength(1);

    rerender(draw("hidden"));
    rerender(draw("visible"));

    expect(screen.getAllByText("クーポンを受け取りました")).toHaveLength(1);
  });

  it("区画が隠れている間は、知らせを見せたと数えず、戻って見えたら 1 度だけ数える", async () => {
    const { notifySeen, turn } = await claimInRegion();
    turn({ kind: "hidden" });
    await notifySeen();
    expect(shownCompletions.size).toBe(0);
    expect(reportShown).not.toHaveBeenCalled();

    turn({ kind: "shown" });
    await notifySeen();
    await notifySeen();

    expect([...shownCompletions]).toEqual([expect.any(String)]);
    expect(reportShown).toHaveBeenCalledExactlyOnceWith({
      operation: "claim",
      ref: [...shownCompletions][0],
      proof: expect.any(String),
    });
  });

  it("見せる前に区画が捨てられたら、遅れて届いた通知でも、見せたと数えない", async () => {
    const { notifySeen, turn } = await claimInRegion();
    turn({ kind: "discarded", reason: "changed" });
    await notifySeen();

    expect(shownCompletions.size).toBe(0);
    expect(reportShown).not.toHaveBeenCalled();
  });

  it("成立したら、次の受け取りは別のキーで送る", async () => {
    renderForm();

    await claim("SPRING");
    await claim("SUMMER");

    expect(keySentAt(1)).toMatch(UUID);
    expect(keySentAt(1)).not.toBe(keySentAt(0));
  });

  // ----- 受け取れなかったとき -----
  it("コードが弾かれたら、理由を言わない 1 つの文言を欄に紐づけて出す", async () => {
    claimAnswer.mockResolvedValue(
      failedActionState({
        fieldErrors: { [CLAIM_CODE_FIELD]: [REJECTED_MESSAGE] },
        kind: ErrorKind.VALIDATION,
      }),
    );
    renderForm();

    await claim("UNKNOWN");

    const field = screen.getByLabelText("キャンペーンコード");

    expect(await screen.findByText(REJECTED_MESSAGE)).toBeVisible();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(REJECTED_MESSAGE);
    expect(field).toHaveValue("UNKNOWN");
    expect(screen.queryByText("受け取れませんでした")).not.toBeInTheDocument();
  });

  it("弾かれた後に空にして押すと、弾かれた文言に代えて入力を促す文言だけを出す", async () => {
    const user = userEvent.setup();

    claimAnswer.mockResolvedValue(
      failedActionState({
        fieldErrors: { [CLAIM_CODE_FIELD]: [REJECTED_MESSAGE] },
        kind: ErrorKind.VALIDATION,
      }),
    );
    renderForm();

    await claim("UNKNOWN");
    await screen.findByText(REJECTED_MESSAGE);
    await user.clear(screen.getByLabelText("キャンペーンコード"));
    await user.click(screen.getByRole("button", { name: "受け取る" }));

    expect(claimAnswer).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("キャンペーンコード")).toHaveAccessibleDescription(
      "キャンペーンコードを入力してください。",
    );
    expect(screen.queryByText(REJECTED_MESSAGE)).not.toBeInTheDocument();
  });

  it("空のまま押した表示も a11y 自動検査に違反しない", async () => {
    const user = userEvent.setup();
    const { container } = renderForm();

    await user.click(screen.getByRole("button", { name: "受け取る" }));
    await screen.findByText("キャンペーンコードを入力してください。");

    expect((await axe(container)).violations).toEqual([]);
  });

  it("コードが弾かれたら、直したコードは別のキーで送る", async () => {
    claimAnswer.mockResolvedValueOnce(
      failedActionState({
        fieldErrors: { [CLAIM_CODE_FIELD]: [REJECTED_MESSAGE] },
        kind: ErrorKind.VALIDATION,
      }),
    );
    renderForm();

    await claim("UNKNOWN");
    await claim("SPRING");

    expect(keySentAt(1)).toMatch(UUID);
    expect(keySentAt(1)).not.toBe(keySentAt(0));
  });

  it("読めない要求（400）で拒まれたら、次の送信は別のキーで送る", async () => {
    claimAnswer.mockResolvedValueOnce(
      failedActionState({ formError: "読めない", kind: ErrorKind.INVALID_ARGUMENT }),
    );
    renderForm();

    await claim("SPRING");
    await claim("SPRING");

    expect(keySentAt(1)).toMatch(UUID);
    expect(keySentAt(1)).not.toBe(keySentAt(0));
  });

  it.each<[string, ClaimCouponFormState]>([
    ["処理中（409）", failedActionState({ formError: "処理中", kind: ErrorKind.CONFLICT })],
    ["使えない（503）", failedActionState({ formError: "使えない", kind: ErrorKind.UNAVAILABLE })],
    ["空のコード", failedActionState({ fieldErrors: { [CLAIM_CODE_FIELD]: ["空"] } })],
  ])("%sの後は、同じキーで送り直す", async (_label, failed) => {
    claimAnswer.mockResolvedValueOnce(failed);
    renderForm();

    await claim("SPRING");
    await resend();

    expect(keySentAt(1)).toBe(keySentAt(0));
  });

  it.each<[string, ClaimCouponFormState]>([
    ["処理中（409）", failedActionState({ formError: "処理中", kind: ErrorKind.CONFLICT })],
    ["使えない（503）", failedActionState({ formError: "使えない", kind: ErrorKind.UNAVAILABLE })],
  ])(
    "%sの後は、結果が分かるまでコードを書き換えさせず、理由を欄に紐づける",
    async (_label, failed) => {
      const user = userEvent.setup();

      claimAnswer.mockResolvedValueOnce(failed);
      renderForm();

      await claim("SPRING");

      const field = screen.getByLabelText("キャンペーンコード");

      expect(await screen.findByText(LOCKED_MESSAGE)).toBeVisible();
      expect(field).toHaveAttribute("readonly");
      expect(field).toHaveAccessibleDescription(LOCKED_MESSAGE);

      await user.type(field, "X");
      await resend();

      expect(sentAt(1).get(CLAIM_CODE_FIELD)).toBe("SPRING");
    },
  );

  it("書き換えを止めている表示も a11y 自動検査に違反しない", async () => {
    claimAnswer.mockResolvedValueOnce(
      failedActionState({ formError: "使えない", kind: ErrorKind.UNAVAILABLE }),
    );
    const { container } = renderForm();

    await claim("SPRING");
    await screen.findByText(LOCKED_MESSAGE);

    expect((await axe(container)).violations).toEqual([]);
  });

  it("結果が定まらなかった受け取りが送り直しで成立したら、書き換えの止めを解く", async () => {
    claimAnswer.mockResolvedValueOnce(
      failedActionState({ formError: "使えない", kind: ErrorKind.UNAVAILABLE }),
    );
    renderForm();

    await claim("SPRING");
    await screen.findByText(LOCKED_MESSAGE);
    await resend();

    expect(await screen.findByText("クーポンを受け取りました")).toBeVisible();
    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();

    await claim("SUMMER");

    expect(sentAt(2).get(CLAIM_CODE_FIELD)).toBe("SUMMER");
  });

  it("結果が定まらなかった受け取りの送り直しが弾かれても、書き換えを止めたままにし、終わらせた後は別のキーで送る", async () => {
    claimAnswer
      .mockResolvedValueOnce(
        failedActionState({ formError: "使えない", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValueOnce(
        failedActionState({
          fieldErrors: { [CLAIM_CODE_FIELD]: [REJECTED_MESSAGE] },
          kind: ErrorKind.VALIDATION,
        }),
      );
    renderForm();

    await claim("UNKNOWN");
    await screen.findByText(LOCKED_MESSAGE);
    await resend();

    expect(await screen.findByText(UNCLEAR_MESSAGE)).toBeVisible();
    expect(screen.queryByText(REJECTED_MESSAGE)).not.toBeInTheDocument();
    expect(screen.getByText(LOCKED_MESSAGE)).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "確かめたので、新しく始める" }));
    await waitFor(() => expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument());
    await claim("SPRING");

    expect(sentAt(2).get(CLAIM_CODE_FIELD)).toBe("SPRING");
    expect(keySentAt(2)).not.toBe(keySentAt(1));
  });

  it("コードが弾かれた後は、コードを書き換えられる", async () => {
    claimAnswer.mockResolvedValueOnce(
      failedActionState({
        fieldErrors: { [CLAIM_CODE_FIELD]: [REJECTED_MESSAGE] },
        kind: ErrorKind.VALIDATION,
      }),
    );
    renderForm();

    await claim("UNKNOWN");
    await screen.findByText(REJECTED_MESSAGE);

    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();

    await claim("SPRING");

    expect(sentAt(1).get(CLAIM_CODE_FIELD)).toBe("SPRING");
  });

  it.each<[string, ClaimCouponFormState, string]>([
    [
      "読めない要求（400）",
      failedActionState({ formError: "読めない", kind: ErrorKind.INVALID_ARGUMENT }),
      "読めない",
    ],
    [
      "分類を持たない失敗",
      failedActionState({ fieldErrors: { [CLAIM_CODE_FIELD]: ["空"] } }),
      "空",
    ],
  ])("%sの後は、コードを書き換えられる", async (_label, failed, message) => {
    claimAnswer.mockResolvedValueOnce(failed);
    renderForm();

    await claim("UNKNOWN");
    await screen.findByText(message);

    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();

    await claim("SPRING");

    expect(sentAt(1).get(CLAIM_CODE_FIELD)).toBe("SPRING");
  });

  it("項目に紐づかない失敗はフォームの脇に出し、欄には紐づけない", async () => {
    claimAnswer.mockResolvedValue(
      failedActionState({
        formError: "しばらくしてからお試しください。",
        kind: ErrorKind.INVALID_ARGUMENT,
      }),
    );
    renderForm();

    await claim("SPRING");

    const field = screen.getByLabelText("キャンペーンコード");

    expect(await screen.findByText("受け取れませんでした")).toBeVisible();
    expect(screen.getByText("しばらくしてからお試しください。")).toBeVisible();
    expect(field).not.toHaveAttribute("aria-invalid");
    expect(field).not.toHaveAccessibleDescription(/しばらくしてからお試しください。/);
  });

  it("通らなかったら入力を残し、toast は出さない", async () => {
    claimAnswer.mockResolvedValue(
      failedActionState({
        formError: "しばらくしてからお試しください。",
        kind: ErrorKind.UNAVAILABLE,
      }),
    );
    renderForm();

    await claim("SPRING");

    expect(await screen.findByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.getByLabelText("キャンペーンコード")).toHaveValue("SPRING");
    expect(screen.queryByText("クーポンを受け取りました")).not.toBeInTheDocument();
  });

  it("前の受け取りが別の画面で成立していて止まったら、結果の表示は出さず、入力を残す", async () => {
    const actions = recordedActions(claimAnswer, {
      conflict: CLAIM_CONFLICT,
      stoppedBy: stoppedReply("already-completed"),
    });
    render(
      <ToastProvider>
        <ClaimStage actions={actions}>
          <ClaimForm actions={actions} />
        </ClaimStage>
      </ToastProvider>,
    );

    await claim("SPRING");

    expect(await screen.findByText("前の受け取りは、別の画面で成立しています。")).toBeVisible();
    expect(screen.getByLabelText("キャンペーンコード")).toHaveValue("SPRING");
    expect(screen.queryByText("クーポンを受け取りました")).not.toBeInTheDocument();
    expect(claimAnswer).not.toHaveBeenCalled();
  });

  it("通らなかった表示も a11y 自動検査に違反しない", async () => {
    claimAnswer.mockResolvedValue(
      failedActionState({
        fieldErrors: { [CLAIM_CODE_FIELD]: [REJECTED_MESSAGE] },
        kind: ErrorKind.VALIDATION,
      }),
    );
    const { container } = renderForm();

    await claim("UNKNOWN");
    await screen.findByText(REJECTED_MESSAGE);

    expect((await axe(container)).violations).toEqual([]);
  });
});
