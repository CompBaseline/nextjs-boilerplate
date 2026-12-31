// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useOptimistic } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";
import type { HeldFill } from "@/components/held-desk";
import { useHeldText } from "@/components/use-held-text";
import { failedActionState, idleActionState } from "@/model/action-state";
import { REPLY_BODY_FIELD } from "../../../form-names";
import { AdminInquiryReplyForm } from "./reply-form";

type Props = Omit<Parameters<typeof AdminInquiryReplyForm>[0], "body"> & { fill: HeldFill | null };

/** 本文を囲む側で持つ形で描く。 */
function Held({ fill, ...props }: Props) {
  return <AdminInquiryReplyForm {...props} body={useHeldText(fill, REPLY_BODY_FIELD)} />;
}

const PROPS: Props = {
  action: async () => undefined,
  bodyError: null,
  fill: null,
  formProps: {
    ref: { current: null },
    autoComplete: undefined,
    onInput: () => undefined,
    tabIndex: -1,
  },
  ignoresSend: () => false,
  isBlocked: false,
  outcomeOpen: false,
  pending: false,
  state: idleActionState<void, typeof REPLY_BODY_FIELD>(),
};

function renderForm(overrides: Partial<Props> = {}) {
  const props = { ...PROPS, action: vi.fn<Props["action"]>(async () => undefined), ...overrides };

  return { ...render(<Held {...props} />), props };
}

/** 送信が終わるまで、送信中として描く。 */
function Connected({ send }: { send: (formData: FormData) => Promise<void> }) {
  const [isPending, setIsPending] = useOptimistic(false);
  const sendPending = useCallback(
    async (formData: FormData) => {
      setIsPending(true);
      await send(formData);
    },
    [send, setIsPending],
  );

  return <Held {...PROPS} action={sendPending} isBlocked={isPending} pending={isPending} />;
}

describe("AdminInquiryReplyForm", () => {
  // ----- ほかの送信を扱っているとき -----
  it("捨てる送信なら渡さず、打った本文を欄に残す", async () => {
    const user = userEvent.setup();
    const { props } = renderForm({ ignoresSend: () => true });
    await user.type(screen.getByLabelText("回答"), "書きかけ");

    await user.click(screen.getByRole("button", { name: "回答する" }));

    expect(props.action).not.toHaveBeenCalled();
    expect(screen.getByLabelText("回答")).toHaveValue("書きかけ");
  });

  it("同じ欄を持つ画面が裏に残っていても、名前と案内が自分の欄だけを指す", () => {
    const { container } = render(
      <>
        <Held {...PROPS} bodyError="1 つ目の誤り" outcomeOpen />
        <Held {...PROPS} bodyError="2 つ目の誤り" outcomeOpen />
      </>,
    );
    const [first, second] = screen.getAllByLabelText("回答");
    const ids = [...container.querySelectorAll("[id]")].map(({ id }) => id);

    expect(first).toHaveAccessibleDescription(/1 つ目の誤り$/);
    expect(second).toHaveAccessibleDescription(/2 つ目の誤り$/);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("空でも送信の操作は押せる", () => {
    renderForm();

    expect(screen.getByRole("button", { name: "回答する" })).toBeEnabled();
  });

  it("本文が必須であることを入力欄と印で伝える", () => {
    renderForm();

    expect(screen.getByLabelText("回答")).toHaveAttribute("aria-required", "true");
    expect(screen.getByText("必須")).toBeVisible();
  });

  it.each([
    ["空", ""],
    ["空白だけ", "   "],
  ])("%sのまま押したら送らず、入力を促す文言を欄に紐づけて出す", async (_label, body) => {
    const user = userEvent.setup();
    const action = vi.fn<Props["action"]>(async () => undefined);

    renderForm({ action });

    const textarea = screen.getByLabelText("回答");

    if (body !== "") {
      await user.type(textarea, body);
    }
    await user.click(screen.getByRole("button", { name: "回答する" }));

    expect(action).not.toHaveBeenCalled();
    expect(textarea).toHaveAttribute("aria-invalid", "true");
    expect(textarea).toHaveAccessibleDescription("本文を入力してください。");
  });

  it("空のまま押した後に書き始めると、入力を促す文言を消す", async () => {
    const user = userEvent.setup();

    renderForm();
    await user.click(screen.getByRole("button", { name: "回答する" }));
    await user.type(screen.getByLabelText("回答"), "回");

    expect(screen.queryByText("本文を入力してください。")).not.toBeInTheDocument();
  });

  it("書きかけがあれば、押したら送り、入力を促す文言は出さない", async () => {
    const action = vi.fn<Props["action"]>(async () => undefined);

    renderForm({ action });

    await userEvent.type(screen.getByLabelText("回答"), "承知しました。");
    await userEvent.click(screen.getByRole("button", { name: "回答する" }));

    expect(action).toHaveBeenCalledOnce();
    expect(screen.queryByText("本文を入力してください。")).not.toBeInTheDocument();
  });

  it("送信中は二重に送れない", () => {
    renderForm({ isBlocked: true, pending: true });

    expect(screen.getByRole("button", { name: "送信中" })).toHaveAttribute("aria-disabled", "true");
  });

  it("送信中は本文を書き換えさせず、値は送信に載せ続ける", () => {
    renderForm({ isBlocked: true, pending: true });

    expect(screen.getByLabelText("回答")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("回答")).toBeEnabled();
  });

  it("押した後に書き換えていても、応答を待つあいだも応答の後も、送った本文を欄に出す", async () => {
    let answer: () => void = () => undefined;
    const send = vi.fn(
      (_formData: FormData) =>
        new Promise<void>((resolve) => {
          answer = () => resolve();
        }),
    );
    render(<Connected send={send} />);
    const textarea = screen.getByLabelText<HTMLTextAreaElement>("回答");
    await userEvent.setup().type(textarea, "書き換えた本文");
    const PlainFormData = FormData;
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    vi.stubGlobal(
      "FormData",
      class extends PlainFormData {
        constructor(form?: HTMLFormElement, submitter?: HTMLElement | null) {
          super(form, submitter);
          textarea.value = "書き換えた本文";
        }
      },
    );

    await act(async () => {
      textarea.value = "送った本文";
      textarea.form?.requestSubmit();
    });

    expect(send.mock.calls[0]?.[0].get(REPLY_BODY_FIELD)).toBe("送った本文");
    expect(textarea).toHaveAttribute("readOnly");
    expect(textarea).toHaveValue("送った本文");

    await act(async () => answer());

    expect(textarea).not.toHaveAttribute("readOnly");
    expect(textarea).toHaveValue("送った本文");
  });

  it("修飾キーつきの Enter では送らない", async () => {
    renderForm();

    const textarea = screen.getByLabelText("回答");
    const submit = vi.fn((event: SubmitEvent) => event.preventDefault());

    textarea.closest("form")?.addEventListener("submit", submit);
    await userEvent.type(textarea, "回答");
    await userEvent.type(textarea, "{Meta>}{Enter}{/Meta}");

    expect(submit).not.toHaveBeenCalled();
  });

  it("空の中身を渡されたら、書きかけを片付ける", async () => {
    const { props, rerender } = renderForm();
    const textarea = screen.getByLabelText("回答");

    await userEvent.type(textarea, "回答");
    rerender(<Held {...props} fill={{ content: null }} />);

    expect(textarea).toHaveValue("");
  });

  it("通らなかった送信では書きかけを残す", async () => {
    const { props, rerender } = renderForm();
    const textarea = screen.getByLabelText("回答");

    await userEvent.type(textarea, "打ち直したくない回答");
    rerender(
      <Held
        {...props}
        state={failedActionState<void, typeof REPLY_BODY_FIELD>({ formError: "失敗" })}
      />,
    );

    expect(textarea).toHaveValue("打ち直したくない回答");
  });

  it("結果が定まらないあいだは本文を書き換えさせず、理由を欄に結ぶ", async () => {
    const { props, rerender } = renderForm();
    const textarea = screen.getByLabelText("回答");

    await userEvent.type(textarea, "送った本文");
    rerender(
      <Held
        {...props}
        outcomeOpen
        state={failedActionState<void, typeof REPLY_BODY_FIELD>({ formError: "失敗" })}
      />,
    );
    await userEvent.type(textarea, "を書き換える");

    expect(textarea).toHaveValue("送った本文");
    expect(textarea).toHaveAccessibleDescription(
      "前回の回答の結果が分かるまで、本文は書き換えられません。同じ本文でもう一度回答してください。",
    );
  });

  it("結果が定まったら、また書き換えられる", async () => {
    const { props, rerender } = renderForm();
    const textarea = screen.getByLabelText("回答");

    rerender(
      <Held
        {...props}
        outcomeOpen
        state={failedActionState<void, typeof REPLY_BODY_FIELD>({ formError: "失敗" })}
      />,
    );
    rerender(
      <Held
        {...props}
        state={failedActionState<void, typeof REPLY_BODY_FIELD>({ formError: "失敗" })}
      />,
    );
    await userEvent.type(textarea, "本文");

    expect(textarea).toHaveValue("本文");
    expect(
      screen.queryByText(
        "前回の回答の結果が分かるまで、本文は書き換えられません。同じ本文でもう一度回答してください。",
      ),
    ).not.toBeInTheDocument();
  });

  it("本文の項目エラーを入力欄へ紐づける", () => {
    renderForm({
      state: failedActionState<void, typeof REPLY_BODY_FIELD>({
        fieldErrors: { [REPLY_BODY_FIELD]: ["本文を入力してください。"] },
      }),
    });

    expect(screen.getByLabelText("回答")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("本文を入力してください。")).toBeVisible();
  });

  it("項目に紐づかない失敗では、入力欄に不正の印を付けない", () => {
    renderForm({ state: failedActionState<void, typeof REPLY_BODY_FIELD>({ formError: "失敗" }) });

    const textarea = screen.getByLabelText("回答");

    expect(textarea).not.toHaveAttribute("aria-invalid");
    expect(textarea).toBeEnabled();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderForm();

    expect((await axe(container)).violations).toEqual([]);
  });

  // ----- 前の送信を戻したとき -----
  it("戻した本文を欄に出す", () => {
    renderForm({ fill: { content: [[REPLY_BODY_FIELD, "前に送った本文"]] } });

    expect(screen.getByLabelText("回答")).toHaveValue("前に送った本文");
  });

  it("送信を受けられないあいだは、送信中でなくても本文を書き換えさせない", () => {
    renderForm({ isBlocked: true });

    expect(screen.getByLabelText("回答")).toHaveAttribute("readOnly");
    expect(screen.getByRole("button", { name: "回答する" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("欄の復元を止める指定を、フォームに付ける", async () => {
    const onInput = vi.fn();
    renderForm({
      formProps: { ref: { current: null }, autoComplete: "off", onInput, tabIndex: -1 },
    });
    const textarea = screen.getByLabelText<HTMLTextAreaElement>("回答");

    expect(textarea.form).toHaveAttribute("autocomplete", "off");

    await userEvent.type(textarea, "本");

    expect(onInput).toHaveBeenCalledOnce();
  });

  it("送る前に分かった誤りを、サーバーの項目エラーより先に入力欄へ紐づける", () => {
    renderForm({
      bodyError: "長すぎます。",
      state: failedActionState<void, typeof REPLY_BODY_FIELD>({
        fieldErrors: { [REPLY_BODY_FIELD]: ["受け付けられませんでした。"] },
      }),
    });

    expect(screen.getByLabelText("回答")).toHaveAccessibleDescription("長すぎます。");
  });
});
