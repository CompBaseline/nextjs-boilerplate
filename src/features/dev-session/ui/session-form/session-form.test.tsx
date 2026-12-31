// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, onTestFinished } from "vitest";
import { axe } from "vitest-axe";

import { failedActionState, idleActionState } from "@/model/action-state";

import { AUTHORIZE_ERROR } from "../../authorize-error";
import type { IssueDevSessionAction } from "../../form-state";
import { DevSessionForm } from "./session-form";

/** 何も起きない送信先。表示だけを見る試験で使う。 */
const issue: IssueDevSessionAction = async () => idleActionState();

describe("DevSessionForm", () => {
  it("認可の往復の途中なら、認可 endpoint へ素の form で送る", () => {
    const { container } = render(
      <DevSessionForm
        action={issue}
        authorization={{ state: "tx-state", notice: null }}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    const form = container.querySelector("form");

    expect(form).toHaveAttribute("action", "/dev/session/authorize");
    expect(form).toHaveAttribute("method", "post");
  });

  it('直接開かれた場合は form に method="post" を設定しない', () => {
    const { container } = render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(container.querySelector("form")).not.toHaveAttribute("method", "post");
  });

  it("取りに行けなかった理由も、その文言で出す", () => {
    render(
      <DevSessionForm
        action={issue}
        authorization={{ state: "tx-state", notice: AUTHORIZE_ERROR.UNAVAILABLE }}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(
      screen.getByText(
        "IdP からトークンを取れませんでした。接続先を確かめてから、もう一度お試しください。",
      ),
    ).toBeVisible();
  });

  it("URL から届いた理由を、送信の下に出す", () => {
    render(
      <DevSessionForm
        action={issue}
        authorization={{ state: "tx-state", notice: AUTHORIZE_ERROR.INVALID }}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(screen.getByText("発行の指定を確認してください。")).toBeVisible();
  });

  it("認可の往復の途中なら、対応づける値を送信へ載せる", () => {
    const { container } = render(
      <DevSessionForm
        action={issue}
        authorization={{ state: "tx-state", notice: null }}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(container.querySelector('input[name="state"]')).toHaveValue("tx-state");
  });

  it("直接開かれたなら、対応づける値を送信へ載せない", () => {
    const { container } = render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(container.querySelector('input[name="state"]')).toBeNull();
  });

  it("発行の指定を並べる", () => {
    render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(screen.getByLabelText("誰として入るか")).toHaveValue("dev-user");
    expect(screen.getByLabelText("失効までの秒数")).toHaveValue("3600");
    expect(screen.getByLabelText("Access Token（任意）")).toHaveValue("");
  });

  it("役割は、管理者、一般利用者の順に並べる", () => {
    render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    const roles = within(screen.getByRole("group", { name: "役割" })).getAllByRole("radio");

    expect(roles.map((role) => role.getAttribute("value"))).toEqual(["admin", "user"]);
  });

  it("役割は一般利用者を既定にする", () => {
    render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(screen.getByRole("radio", { name: "一般利用者" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "管理者" })).not.toBeChecked();
  });

  it("戻り先を送信へ載せる", () => {
    const { container } = render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/account"
      />,
    );

    expect(container.querySelector('input[name="returnUrl"]')).toHaveValue("/account");
  });

  it("発行中はボタンを無効にし、アクセシブルな名前で進行を示す", async () => {
    const user = userEvent.setup();
    let settle: (() => void) | undefined;
    const pendingIssue: IssueDevSessionAction = () =>
      new Promise((resolve) => {
        settle = () => resolve(idleActionState());
      });

    render(
      <DevSessionForm
        action={pendingIssue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );
    await user.click(screen.getByRole("button", { name: "この内容で入る" }));

    expect(await screen.findByRole("button", { name: "session を発行しています" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    settle?.();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "この内容で入る" })).not.toHaveAttribute(
        "aria-disabled",
      ),
    );
  });
  it("項目ごとの理由は、その項目の隣に出す", async () => {
    const user = userEvent.setup();
    const failingIssue: IssueDevSessionAction = async () =>
      failedActionState({
        fieldErrors: {
          accessToken: ["トークンの形が違います。"],
          expiresInSeconds: ["秒数は 1 以上で指定してください。"],
          subject: ["誰として入るかを指定してください。"],
        },
      });

    render(
      <DevSessionForm
        action={failingIssue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );
    await user.click(screen.getByRole("button", { name: "この内容で入る" }));

    expect(await screen.findByText("誰として入るかを指定してください。")).toBeVisible();
    expect(screen.getByText("秒数は 1 以上で指定してください。")).toBeVisible();
    expect(screen.getByText("トークンの形が違います。")).toBeVisible();

    for (const label of ["誰として入るか", "失効までの秒数", "Access Token（任意）"]) {
      expect(screen.getByLabelText(label)).toHaveAttribute("aria-invalid", "true");
    }

    expect(screen.queryByText("session を発行できませんでした")).not.toBeInTheDocument();
  });

  it("認可の理由も送信の理由も無ければ、送信の下に何も出さない", () => {
    render(
      <DevSessionForm
        action={issue}
        authorization={{ state: "tx-state", notice: null }}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(screen.queryByText("session を発行できませんでした")).not.toBeInTheDocument();
  });

  it("実物の API へ繋ぐとき、接続先の理由もその欄の隣に出す", async () => {
    const user = userEvent.setup();
    const failingIssue: IssueDevSessionAction = async () =>
      failedActionState({ fieldErrors: { issuerUrl: ["接続先の形が違います。"] } });

    render(
      <DevSessionForm
        action={failingIssue}
        authorization={null}
        connectsLiveApi
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );
    await user.click(screen.getByRole("button", { name: "この内容で入る" }));

    expect(await screen.findByText("接続先の形が違います。")).toBeVisible();
    expect(screen.getByLabelText("IdP の接続先")).toHaveAttribute("aria-invalid", "true");
  });

  it("理由の届いていない項目には印を付けない", async () => {
    const user = userEvent.setup();
    const failingIssue: IssueDevSessionAction = async () =>
      failedActionState({ fieldErrors: { subject: ["誰として入るかを指定してください。"] } });

    render(
      <DevSessionForm
        action={failingIssue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );
    await user.click(screen.getByRole("button", { name: "この内容で入る" }));

    expect(await screen.findByText("誰として入るかを指定してください。")).toBeVisible();
    expect(screen.getByLabelText("失効までの秒数")).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByLabelText("Access Token（任意）")).toHaveAttribute("aria-invalid", "false");
  });

  it("弾かれた後も、打った値と選んだ役割を残し、次の送信に載せる", async () => {
    const user = userEvent.setup();
    const sent: FormData[] = [];
    const failingIssue: IssueDevSessionAction = async (_state, formData) => {
      sent.push(formData);

      return failedActionState({
        fieldErrors: { expiresInSeconds: ["秒数は 86400 以下で指定してください。"] },
      });
    };

    render(
      <DevSessionForm
        action={failingIssue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );
    await user.clear(screen.getByLabelText("誰として入るか"));
    await user.type(screen.getByLabelText("誰として入るか"), "alice-0001");
    await user.click(screen.getByRole("radio", { name: "管理者" }));
    await user.clear(screen.getByLabelText("失効までの秒数"));
    await user.type(screen.getByLabelText("失効までの秒数"), "90000");
    await user.type(screen.getByLabelText("Access Token（任意）"), "pasted-token");
    await user.click(screen.getByRole("button", { name: "この内容で入る" }));

    expect(await screen.findByText("秒数は 86400 以下で指定してください。")).toBeVisible();
    expect(screen.getByLabelText("誰として入るか")).toHaveValue("alice-0001");
    expect(screen.getByRole("radio", { name: "管理者" })).toBeChecked();
    expect(screen.getByLabelText("失効までの秒数")).toHaveValue("90000");
    expect(screen.getByLabelText("Access Token（任意）")).toHaveValue("pasted-token");

    await user.click(screen.getByRole("button", { name: "この内容で入る" }));

    await waitFor(() => expect(sent).toHaveLength(2));
    expect(Object.fromEntries(sent[1] ?? [])).toMatchObject({
      subject: "alice-0001",
      role: "admin",
      expiresInSeconds: "90000",
      accessToken: "pasted-token",
    });
  });

  it("画面がつながる前に 2 つの欄へ打った文は、つながった後に片方を直しても残る", async () => {
    const user = userEvent.setup();
    const form = (
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />
    );
    const container = document.body.appendChild(document.createElement("div"));
    container.append(
      ...new DOMParser().parseFromString(renderToString(form), "text/html").body.childNodes,
    );
    onTestFinished(() => container.remove());

    fireEvent.input(screen.getByLabelText("誰として入るか"), { target: { value: "alice" } });
    fireEvent.input(screen.getByLabelText("Access Token（任意）"), {
      target: { value: "pasted-token" },
    });
    const root = await act(async () => hydrateRoot(container, form));
    onTestFinished(() => act(() => root.unmount()));
    await user.type(screen.getByLabelText("誰として入るか"), "-0001");

    expect(screen.getByLabelText("誰として入るか")).toHaveValue("alice-0001");
    expect(screen.getByLabelText("Access Token（任意）")).toHaveValue("pasted-token");
  });

  it("弾かれた後も、書き換えた接続先を残す", async () => {
    const user = userEvent.setup();
    const failingIssue: IssueDevSessionAction = async () =>
      failedActionState({ formError: "接続先からトークンを取れませんでした。" });

    render(
      <DevSessionForm
        action={failingIssue}
        authorization={null}
        connectsLiveApi
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );
    await user.clear(screen.getByLabelText("IdP の接続先"));
    await user.type(screen.getByLabelText("IdP の接続先"), "https://other.example.test");
    await user.click(screen.getByRole("button", { name: "この内容で入る" }));

    expect(await screen.findByText("接続先からトークンを取れませんでした。")).toBeVisible();
    expect(screen.getByLabelText("IdP の接続先")).toHaveValue("https://other.example.test");
  });

  // sample:begin
  it("弾かれた後も、選んだ登録状態を残す", async () => {
    const user = userEvent.setup();
    const failingIssue: IssueDevSessionAction = async () =>
      failedActionState({ formError: "指定を確認してください。" });

    render(
      <DevSessionForm
        action={failingIssue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );
    await user.click(screen.getByRole("radio", { name: "未登録" }));
    await user.click(screen.getByRole("button", { name: "この内容で入る" }));

    expect(await screen.findByText("指定を確認してください。")).toBeVisible();
    expect(screen.getByRole("radio", { name: "未登録" })).toBeChecked();
  });
  // sample:end

  it("項目に紐づかない理由は、操作の隣に出す", async () => {
    const user = userEvent.setup();
    const failingIssue: IssueDevSessionAction = async () =>
      failedActionState({ formError: "この口は、開発と CI の手元の宛先でだけ開きます。" });

    render(
      <DevSessionForm
        action={failingIssue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );
    await user.click(screen.getByRole("button", { name: "この内容で入る" }));

    expect(await screen.findByText("session を発行できませんでした")).toBeVisible();
    expect(screen.getByText("この口は、開発と CI の手元の宛先でだけ開きます。")).toBeVisible();
  });

  it("貼ったトークンを読み返す口を持たない", () => {
    render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(screen.getByLabelText("Access Token（任意）")).toHaveAttribute("name", "accessToken");
    expect(screen.queryByText(/いまのトークン/)).not.toBeInTheDocument();
  });

  it("実物の API へ繋いでいるときは、取りに行く指定を既定にする", () => {
    render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(screen.getByLabelText("API 接続モード")).toBeChecked();
  });

  it("モックへ繋いでいるときは、取りに行かない", () => {
    render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(screen.getByLabelText("API 接続モード")).not.toBeChecked();
  });

  it("取りに行く間は、貼る欄を出さない", () => {
    render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect(screen.getByLabelText("Access Token（任意）")).not.toBeVisible();
    expect(screen.getByLabelText("IdP の接続先")).toBeVisible();
  });

  it("取りに行くのをやめると、貼る欄が戻る", async () => {
    const user = userEvent.setup();

    render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );
    await user.click(screen.getByLabelText("API 接続モード"));

    expect(screen.getByLabelText("Access Token（任意）")).toBeVisible();
    expect(screen.getByLabelText("IdP の接続先")).not.toBeVisible();
  });

  it.each([
    {
      startsLive: true,
      label: "IdP の接続先",
      typed: "https://other.example.test",
      field: "issuerUrl",
      unused: "accessToken",
    },
    {
      startsLive: false,
      label: "Access Token（任意）",
      typed: "pasted-token",
      field: "accessToken",
      unused: "issuerUrl",
    },
  ])(
    "API 接続モードを往復しても「$label」に打った値が残り、使わない方の欄は送らない",
    async ({ startsLive, label, typed, field, unused }) => {
      const user = userEvent.setup();
      const sent: FormData[] = [];
      const recordingIssue: IssueDevSessionAction = async (_state, formData) => {
        sent.push(formData);

        return idleActionState();
      };

      render(
        <DevSessionForm
          action={recordingIssue}
          authorization={null}
          connectsLiveApi={startsLive}
          defaultIssuer="https://idp.example.test"
          returnUrl="/"
        />,
      );
      await user.clear(screen.getByLabelText(label));
      await user.type(screen.getByLabelText(label), typed);
      await user.click(screen.getByLabelText("API 接続モード"));
      await user.click(screen.getByRole("button", { name: "この内容で入る" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      await user.click(screen.getByLabelText("API 接続モード"));
      await user.click(screen.getByRole("button", { name: "この内容で入る" }));
      await waitFor(() => expect(sent).toHaveLength(2));

      expect(sent[0]?.has(field)).toBe(false);
      expect(sent[0]?.has(unused)).toBe(true);
      expect(screen.getByLabelText(label)).toHaveValue(typed);
      expect(sent[1]?.get(field)).toBe(typed);
      expect(sent[1]?.has(unused)).toBe(false);
    },
  );

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <DevSessionForm
        action={issue}
        authorization={null}
        connectsLiveApi={false}
        defaultIssuer="https://idp.example.test"
        returnUrl="/"
      />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });
});
