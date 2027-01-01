// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "@/components/personal-content.fixture";
import { ToastProvider } from "@/components/shell/toaster/toaster";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { fetchAddresses, updateProfileAction } = vi.hoisted(() => ({
  fetchAddresses: vi.fn(),
  updateProfileAction: vi.fn<(previous: unknown, formData: FormData) => Promise<unknown>>(),
}));

vi.mock("@/adapters/client/api/addresses", () => ({ fetchAddresses }));
vi.mock("../../../actions", () => ({ updateProfileAction }));

import { ADDRESS_LOOKUP, PREFECTURES, PROFILE } from "../../../account.fixture";
import { MYPAGE_PATH } from "../../../facade/paths/paths";
import { PROFILE_TARGET } from "../../../form-state";
import { ProfileForm } from "./profile-form";

const LABELS = [
  "名字",
  "名前",
  "メールアドレス",
  "電話番号",
  "郵便番号",
  "都道府県",
  "市区町村",
  "丁目・番地",
  "建物名・部屋番号",
] as const;

/** 登録済みの住所とは別の候補。補完が当たれば、欄の値が変わる。 */
const OTHER_ADDRESS = { prefecture: "神奈川県", city: "横浜市西区", town: "みなとみらい" } as const;

/** さらに別の候補。続けて引いたとき、どちらの応答が入ったかを見分ける。 */
const ANOTHER_ADDRESS = { prefecture: "宮城県", city: "仙台市青葉区", town: "中央" } as const;

/** 返していない保存の応答を返す操作。 */
const heldSaves: (() => void)[] = [];

/**
 * 保存の応答を、返す操作を呼ぶまで待たせる。
 *
 * @returns 応答を返す操作
 */
function holdSave(): () => void {
  let answer = () => {};

  updateProfileAction.mockReturnValue(
    new Promise((resolve) => {
      answer = () => resolve(succeededActionState(undefined));
    }),
  );
  heldSaves.push(() => answer());

  return () => answer();
}

/**
 * 住所の応答を 1 回だけ、返す操作を呼ぶまで待たせる。
 *
 * @param candidate - 返す候補
 * @returns 応答を返す操作
 */
function holdAddress(candidate: typeof OTHER_ADDRESS | typeof ANOTHER_ADDRESS): () => void {
  let answer = () => {};

  fetchAddresses.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = () => resolve({ ...ADDRESS_LOOKUP, candidates: [candidate] });
    }),
  );

  return () => answer();
}

function renderForm() {
  return render(
    <ToastProvider>
      <ProfileForm prefectures={PREFECTURES} profile={PROFILE} />
    </ToastProvider>,
    { wrapper: ScreenPersonBoundary },
  );
}

beforeEach(() => {
  fetchAddresses.mockReset().mockResolvedValue(ADDRESS_LOOKUP);
  updateProfileAction.mockReset().mockResolvedValue(succeededActionState(undefined));
});

// 応答の無い保存が残ると、後のケースの送信まで待たされる。途中で落ちても返す。
afterEach(async () => {
  await act(async () => {
    for (const answer of heldSaves.splice(0)) {
      answer();
    }
  });
});

describe("ProfileForm", () => {
  it("ログインの理由で断られたら、いまの人を 1 度だけ確かめさせる", async () => {
    const { wrapper, countRefusals } = createRefusalRegion();
    updateProfileAction.mockResolvedValue(REFUSED_FOR_VIEWER);
    render(
      <ToastProvider>
        <ProfileForm prefectures={PREFECTURES} profile={PROFILE} />
      </ToastProvider>,
      { wrapper },
    );

    await userEvent.click(screen.getByRole("button", { name: "保存する" }));

    await waitFor(() => expect(countRefusals()).toBe(1));
  });

  it("プロフィールの 9 項目を表示する", () => {
    renderForm();

    for (const label of LABELS) {
      expect(screen.getByLabelText(label)).toBeVisible();
    }
  });

  it("受け取ったプロフィールを初期値にする", () => {
    renderForm();

    expect(screen.getByLabelText("名字")).toHaveValue("山田");
    expect(screen.getByLabelText("メールアドレス")).toHaveValue(PROFILE.email);
  });

  it("項目を関心ごとに束ね、それぞれに名前を与える", () => {
    renderForm();

    for (const legend of ["基本情報", "連絡先", "住所"]) {
      expect(screen.getByRole("group", { name: legend })).toBeVisible();
    }
  });

  it("受け取った都道府県のすべてと、未選択を表す項目を選択肢にする", () => {
    renderForm();

    expect(
      within(screen.getByLabelText("都道府県"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["選択してください", ...PREFECTURES.map(({ name }) => name)]);
  });

  it("都道府県を検索つきの client island にせず、native の選択にする", () => {
    renderForm();

    expect(screen.getByLabelText("都道府県").tagName).toBe("SELECT");
  });

  it("郵便番号の欄の中に住所を検索する操作を置く", () => {
    renderForm();

    expect(screen.getByRole("button", { name: "住所を検索" })).toBeVisible();
  });

  it("補完が起きたことを読み上げる領域へ出す", async () => {
    const user = userEvent.setup();

    renderForm();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "郵便番号から住所を補完しました。番地から先を入力してください。",
    );
  });

  it("補完した値を対応する入力欄へ入れる", async () => {
    const user = userEvent.setup();

    renderForm();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(await screen.findByRole("status")).not.toBeEmptyDOMElement();
    expect(screen.getByLabelText("市区町村")).toHaveValue("渋谷区");
  });

  it("送信すると更新を実行する", async () => {
    const user = userEvent.setup();

    renderForm();
    await user.click(screen.getByRole("button", { name: "保存する" }));

    expect(updateProfileAction).toHaveBeenCalledOnce();
  });

  it("入力した内容をそのまま送信へ載せる", async () => {
    const user = userEvent.setup();

    renderForm();
    await user.clear(screen.getByLabelText("市区町村"));
    await user.type(screen.getByLabelText("市区町村"), "港区");
    await user.click(screen.getByRole("button", { name: "保存する" }));

    expect(updateProfileAction.mock.calls[0]?.[1].get("city")).toBe("港区");
  });

  it("保存が成功したときに toast で伝える", async () => {
    const user = userEvent.setup();

    renderForm();
    await user.click(screen.getByRole("button", { name: "保存する" }));

    expect(await screen.findByText("プロフィールを保存しました")).toBeVisible();
  });

  it("残されていた画面へ戻っても、同じ保存は 1 度だけ伝える", async () => {
    const draw = (mode: "visible" | "hidden") => (
      <ToastProvider>
        <Activity mode={mode}>
          <ProfileForm prefectures={PREFECTURES} profile={PROFILE} />
        </Activity>
      </ToastProvider>
    );
    const { rerender } = render(draw("visible"), { wrapper: ScreenPersonBoundary });
    await userEvent.click(screen.getByRole("button", { name: "保存する" }));
    expect(await screen.findAllByText("プロフィールを保存しました")).toHaveLength(1);

    rerender(draw("hidden"));
    rerender(draw("visible"));

    expect(screen.getAllByText("プロフィールを保存しました")).toHaveLength(1);
  });

  it("失敗したときは見出しと理由を表示する", async () => {
    const user = userEvent.setup();

    updateProfileAction.mockResolvedValue(
      failedActionState({ formError: "現在の状態ではこの操作を実行できません。" }),
    );
    renderForm();
    await user.click(screen.getByRole("button", { name: "保存する" }));

    expect(await screen.findByText("保存できませんでした")).toBeVisible();
    expect(screen.getByText("現在の状態ではこの操作を実行できません。")).toBeVisible();
  });

  it("失敗した後も選び直した都道府県を残し、押し直すとその値を送る", async () => {
    const user = userEvent.setup();

    updateProfileAction.mockResolvedValue(failedActionState({ formError: "失敗しました。" }));
    renderForm();
    await user.selectOptions(screen.getByLabelText("都道府県"), "宮城県");
    await user.click(screen.getByRole("button", { name: "保存する" }));
    await screen.findByText("失敗しました。");

    expect(screen.getByLabelText("都道府県")).toHaveValue("宮城県");

    await user.click(screen.getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(updateProfileAction).toHaveBeenCalledTimes(2));

    expect(updateProfileAction.mock.calls[1]?.[1].get("prefecture")).toBe("宮城県");
  });

  it("送信した時点で取得中の補完を打ち切り、送った内容のあとに値を変えない", async () => {
    const user = userEvent.setup();
    const answerAddress = holdAddress(OTHER_ADDRESS);
    const answerSave = holdSave();

    renderForm();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));
    await user.click(screen.getByRole("button", { name: "保存する" }));
    await screen.findByRole("button", { name: "保存しています…" });
    await act(async () => answerAddress());

    expect(screen.getByLabelText("市区町村")).toHaveValue(PROFILE.city);

    await act(async () => answerSave());

    expect(updateProfileAction.mock.calls[0]?.[1].get("city")).toBe(PROFILE.city);
    expect(screen.getByLabelText("市区町村")).toHaveValue(PROFILE.city);
  });

  it("郵便番号の欄から焦点が外れた直後に送っても、送った内容のあとに値を変えない", async () => {
    fetchAddresses.mockResolvedValue({ ...ADDRESS_LOOKUP, candidates: [OTHER_ADDRESS] });
    renderForm();

    await act(async () => {
      fireEvent.blur(screen.getByLabelText("郵便番号"));
      fireEvent.click(screen.getByRole("button", { name: "保存する" }));
    });
    await screen.findByText("プロフィールを保存しました");

    expect(fetchAddresses).toHaveBeenCalledOnce();
    expect(updateProfileAction.mock.calls[0]?.[1].get("city")).toBe(PROFILE.city);
    expect(screen.getByLabelText("市区町村")).toHaveValue(PROFILE.city);
  });

  it("作り直したフォームに、前の取得の応答を入れない", async () => {
    const answerAddress = holdAddress(OTHER_ADDRESS);
    const draw = (key: string) => (
      <ToastProvider>
        <ProfileForm key={key} prefectures={PREFECTURES} profile={PROFILE} />
      </ToastProvider>
    );
    const { rerender } = render(draw("前"), { wrapper: ScreenPersonBoundary });
    await userEvent.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(fetchAddresses).toHaveBeenCalledOnce();

    rerender(draw("後"));
    await act(async () => answerAddress());

    expect(screen.getByLabelText("都道府県")).toHaveValue(PROFILE.prefecture);
    expect(screen.getByLabelText("市区町村")).toHaveValue(PROFILE.city);
    expect(screen.queryByText(/郵便番号から住所を補完しました。/)).not.toBeInTheDocument();
  });

  it("郵便番号の欄から検索を直接押しても、欄を離れたときの 1 回だけで住所が入る", async () => {
    const user = userEvent.setup();
    const answerAddress = holdAddress(OTHER_ADDRESS);

    renderForm();
    const search = screen.getByRole("button", { name: "住所を検索" });
    await user.click(screen.getByLabelText("郵便番号"));
    await user.pointer({ keys: "[MouseLeft>]", target: search });

    expect(fetchAddresses).toHaveBeenCalledOnce();
    expect(search).toHaveAttribute("aria-disabled", "true");

    await user.pointer({ keys: "[/MouseLeft]", target: search });
    await act(async () => answerAddress());

    expect(fetchAddresses).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("市区町村")).toHaveValue(OTHER_ADDRESS.city);
    expect(screen.getByText(/郵便番号から住所を補完しました。/)).toBeInTheDocument();
  });

  it("検索を押し終える前に住所が届いても引き直さず、押し直したときだけ引き直す", async () => {
    const user = userEvent.setup();
    const answerFirst = holdAddress(OTHER_ADDRESS);
    const answerSecond = holdAddress(ANOTHER_ADDRESS);

    renderForm();
    const search = screen.getByRole("button", { name: "住所を検索" });
    await user.click(screen.getByLabelText("郵便番号"));
    await user.pointer({ keys: "[MouseLeft>]", target: search });
    await act(async () => answerFirst());

    expect(screen.getByLabelText("市区町村")).toHaveValue(OTHER_ADDRESS.city);

    await user.pointer({ keys: "[/MouseLeft]", target: search });

    expect(fetchAddresses).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("市区町村")).toHaveValue(OTHER_ADDRESS.city);

    await user.click(search);
    await act(async () => answerSecond());

    expect(fetchAddresses).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("市区町村")).toHaveValue(ANOTHER_ADDRESS.city);
  });

  it("送信中は押せなくなり、進行中であることを文言で示す", async () => {
    const user = userEvent.setup();
    const answerSave = holdSave();

    renderForm();
    await user.click(screen.getByRole("button", { name: "保存する" }));

    const pending = await screen.findByRole("button", { name: "保存しています…" });

    expect(pending).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("button", { name: "保存する" })).not.toBeInTheDocument();

    await act(async () => answerSave());
    expect(await screen.findByRole("button", { name: "保存する" })).not.toHaveAttribute(
      "aria-disabled",
    );
  });

  it("送信していない間は失敗の文言を出さない", () => {
    renderForm();

    expect(screen.queryByText("保存できませんでした")).not.toBeInTheDocument();
  });

  it("server が返した項目の文言を対応する入力欄へ出す", async () => {
    const user = userEvent.setup();

    updateProfileAction.mockResolvedValue(
      failedActionState({
        formError: "入力内容を確認してください。",
        fieldErrors: { email: ["このメールアドレスは登録できません。"] },
      }),
    );
    renderForm();
    await user.click(screen.getByRole("button", { name: "保存する" }));

    expect(await screen.findByText("このメールアドレスは登録できません。")).toBeVisible();
  });

  it.each([
    { label: "郵便番号", message: "この郵便番号は登録できません。" },
    { label: "都道府県", message: "この都道府県は登録できません。" },
  ] as const)(
    "$label の誤りを、外枠を持たないその入力欄から指させる",
    async ({ label, message }) => {
      const user = userEvent.setup();
      const field = label === "郵便番号" ? "postalCode" : "prefecture";

      updateProfileAction.mockResolvedValue(
        failedActionState({
          formError: "入力内容を確認してください。",
          fieldErrors: { [field]: [message] },
        }),
      );
      renderForm();
      await user.click(screen.getByRole("button", { name: "保存する" }));

      const error = await screen.findByText(message);

      expect(screen.getByLabelText(label)).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByLabelText(label)).toHaveAttribute(
        "aria-describedby",
        error.getAttribute("id"),
      );
    },
  );

  it("送信を取りやめる導線をマイページへ向ける", () => {
    renderForm();

    expect(screen.getByRole("link", { name: "キャンセル" })).toHaveAttribute("href", MYPAGE_PATH);
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderForm();

    expect((await axe(container)).violations).toEqual([]);
  });

  it("送信に、画面を開いた人の値を載せる", () => {
    renderForm();

    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);
  });

  it("結果の分からない保存が残っていれば、保存できなかったとは言い切らない", async () => {
    updateProfileAction.mockResolvedValue(
      withOpenSubmission(failedActionState({ formError: "応答がありません。" }), PROFILE_TARGET),
    );
    renderForm();
    await userEvent.click(screen.getByRole("button", { name: "保存する" }));

    expect(await screen.findByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.queryByText("保存できませんでした")).not.toBeInTheDocument();
  });
});
