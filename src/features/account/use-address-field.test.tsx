// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchAddresses } = vi.hoisted(() => ({ fetchAddresses: vi.fn() }));

vi.mock("@/adapters/client/api/addresses", () => ({ fetchAddresses }));

import { idleActionState } from "@/model/action-state";
import type { ProfileField } from "@/model/user/profile-schema";
import type { UserProfile } from "@/model/user/user";

import {
  ADDRESS_LOOKUP,
  EMPTY_ADDRESS_LOOKUP,
  PROFILE,
  SINGLE_ADDRESS_LOOKUP,
  UNAVAILABLE_ADDRESS_LOOKUP,
} from "./account.fixture";
import { useAddressField } from "./use-address-field";
import { useProfileFields } from "./use-profile-fields";

const FILLED_FIELDS = ["prefecture", "city", "street"] as const satisfies readonly ProfileField[];

/**
 * 郵便番号の欄と検索の操作、補完が書き込む 3 項目を出す。
 *
 * @remarks
 * `useProfileFields` を実物のまま使います。この hook が持つのは「補完をフォームへどう当てるか」
 * なので、当てる先を差し替えると検証したいものが残りません。
 */
function Probe({ profile }: { profile: UserProfile }) {
  const fields = useProfileFields(profile, idleActionState());
  const address = useAddressField(fields);
  const postalCode = fields.fieldOf("postalCode");

  return (
    <div>
      <label htmlFor={postalCode.controlId}>郵便番号</label>
      <input id={postalCode.controlId} {...address.registration} />
      <p data-testid="postalCode-message">{postalCode.message ?? ""}</p>
      <button
        disabled={address.searching || address.unavailable}
        onClick={address.onSearch}
        type="button"
      >
        住所を検索
      </button>
      {FILLED_FIELDS.map((field) => {
        const props = fields.fieldOf(field);

        return (
          <div key={field}>
            <label htmlFor={props.controlId}>{field}</label>
            <input id={props.controlId} {...props.registration} />
          </div>
        );
      })}
      <p data-testid="message">{address.message}</p>
    </div>
  );
}

function renderProbe(overrides: Partial<UserProfile> = {}) {
  return render(
    <Probe profile={{ ...PROFILE, prefecture: "", city: "", street: "", ...overrides }} />,
  );
}

beforeEach(() => {
  fetchAddresses.mockReset();
  fetchAddresses.mockResolvedValue(ADDRESS_LOOKUP);
});

describe("useAddressField", () => {
  it("何も起きていないうちは読み上げる文言を持たない", () => {
    renderProbe();

    expect(screen.getByTestId("message")).toBeEmptyDOMElement();
  });

  it("形式の合う値から焦点が外れたとき、その値で引く", async () => {
    const user = userEvent.setup();

    renderProbe({ postalCode: "" });
    await user.type(screen.getByLabelText("郵便番号"), "150-0001");
    await user.tab();

    await waitFor(() => expect(screen.getByLabelText("city")).toHaveValue("渋谷区"));
    expect(fetchAddresses).toHaveBeenCalledExactlyOnceWith("150-0001", expect.any(AbortSignal));
    expect(screen.getByTestId("postalCode-message")).toBeEmptyDOMElement();
  });

  it.each([
    { typed: "", message: "郵便番号を入力してください。" },
    { typed: "150-000", message: "郵便番号は 123-4567 の形式で入力してください。" },
    { typed: "1500001", message: "郵便番号は 123-4567 の形式で入力してください。" },
    { typed: "150-00a1", message: "郵便番号は 123-4567 の形式で入力してください。" },
  ])("「$typed」から焦点が外れたとき、引かずに欄の誤りだけを出す", async ({ message, typed }) => {
    const user = userEvent.setup();

    renderProbe({ postalCode: typed });
    await user.click(screen.getByLabelText("郵便番号"));
    await user.tab();

    await waitFor(() =>
      expect(screen.getByTestId("postalCode-message")).toHaveTextContent(message),
    );
    expect(fetchAddresses).not.toHaveBeenCalled();
    expect(screen.getByTestId("message")).toBeEmptyDOMElement();
  });

  it("形式の合わない値のまま検索を押すと、引かずに欄の誤りを出し、直せばその場で消す", async () => {
    const user = userEvent.setup();

    renderProbe({ postalCode: "150-000a" });
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    await waitFor(() =>
      expect(screen.getByTestId("postalCode-message")).toHaveTextContent(
        "郵便番号は 123-4567 の形式で入力してください。",
      ),
    );
    expect(fetchAddresses).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("郵便番号"), "{Backspace}1");

    await waitFor(() => expect(screen.getByTestId("postalCode-message")).toBeEmptyDOMElement());
    expect(screen.getByLabelText("郵便番号")).toHaveFocus();
  });

  it.each([
    { edit: "形式の合わない値", keys: "{Backspace}" },
    { edit: "別の郵便番号", keys: "{Backspace}2" },
  ])("取得の最中に$editへ直したら、欄に居るあいだに届いた前の住所を入れない", async ({ keys }) => {
    const user = userEvent.setup();
    let settle = () => {};

    fetchAddresses.mockReturnValue(
      new Promise((resolve) => {
        settle = () => resolve(ADDRESS_LOOKUP);
      }),
    );

    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));
    await user.type(screen.getByLabelText("郵便番号"), keys);
    await act(async () => settle());

    expect(screen.getByRole("button", { name: "住所を検索" })).toBeEnabled();
    expect(screen.getByLabelText("prefecture")).toHaveValue("");
    expect(screen.getByLabelText("city")).toHaveValue("");
    expect(screen.getByTestId("message")).toBeEmptyDOMElement();
  });

  it("引いた郵便番号から変えたら補完した知らせを下げ、戻したらまた出す", async () => {
    const user = userEvent.setup();

    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));
    await waitFor(() => expect(screen.getByTestId("message")).not.toBeEmptyDOMElement());
    await user.type(screen.getByLabelText("郵便番号"), "{Backspace}2");

    expect(screen.getByTestId("message")).toBeEmptyDOMElement();

    await user.type(screen.getByLabelText("郵便番号"), "{Backspace}1");

    expect(screen.getByTestId("message")).toHaveTextContent("郵便番号から住所を補完しました。");
  });

  it("別の郵便番号の取得を打ち切っても、その番号へ前の知らせを出さない", async () => {
    const user = userEvent.setup();
    let settle = () => {};

    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));
    await waitFor(() => expect(screen.getByTestId("message")).not.toBeEmptyDOMElement());

    fetchAddresses.mockReturnValue(
      new Promise((resolve) => {
        settle = () => resolve(SINGLE_ADDRESS_LOOKUP);
      }),
    );
    await user.type(screen.getByLabelText("郵便番号"), "{Backspace}2");
    await user.tab();
    await waitFor(() => expect(fetchAddresses).toHaveBeenCalledTimes(2));
    await user.type(screen.getByLabelText("郵便番号"), "{Backspace}");
    await act(async () => settle());
    await user.type(screen.getByLabelText("郵便番号"), "2");

    expect(screen.getByLabelText("郵便番号")).toHaveValue("150-0002");
    expect(screen.getByTestId("message")).toBeEmptyDOMElement();
    expect(screen.getByLabelText("city")).toHaveValue("渋谷区");

    await user.type(screen.getByLabelText("郵便番号"), "{Backspace}1");

    expect(screen.getByTestId("message")).toHaveTextContent("郵便番号から住所を補完しました。");
  });

  it("別の郵便番号に該当が無ければ、前に引いた番号へ戻しても前の知らせを出さない", async () => {
    const user = userEvent.setup();

    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));
    await waitFor(() => expect(screen.getByTestId("message")).not.toBeEmptyDOMElement());

    fetchAddresses.mockResolvedValue(EMPTY_ADDRESS_LOOKUP);
    await user.type(screen.getByLabelText("郵便番号"), "{Backspace}2");
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    await waitFor(() =>
      expect(screen.getByTestId("message")).toHaveTextContent(
        "この郵便番号に該当する住所が見つかりませんでした。",
      ),
    );

    await user.type(screen.getByLabelText("郵便番号"), "{Backspace}1");

    expect(screen.getByTestId("message")).toBeEmptyDOMElement();
  });

  it("別の郵便番号で機構が使えなければ、前の住所を残し、使えないことを伝える", async () => {
    const user = userEvent.setup();

    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));
    await waitFor(() => expect(screen.getByTestId("message")).not.toBeEmptyDOMElement());

    fetchAddresses.mockResolvedValue(UNAVAILABLE_ADDRESS_LOOKUP);
    await user.type(screen.getByLabelText("郵便番号"), "{Backspace}2");
    await user.tab();

    await waitFor(() =>
      expect(screen.getByTestId("message")).toHaveTextContent("住所の自動入力がいま使えません。"),
    );
    expect(screen.getByLabelText("city")).toHaveValue("渋谷区");
  });

  it("取得が始まった直後、取得中の表示より先に直しても、前の住所を入れない", async () => {
    renderProbe();
    const input = screen.getByLabelText("郵便番号");

    fetchAddresses.mockImplementation(async () => {
      fireEvent.change(input, { target: { value: "150-0002" } });

      return ADDRESS_LOOKUP;
    });
    await act(async () => fireEvent.blur(input));

    expect(fetchAddresses).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("city")).toHaveValue("");
    expect(screen.getByTestId("message")).toBeEmptyDOMElement();
    expect(screen.getByRole("button", { name: "住所を検索" })).toBeEnabled();
  });

  it("焦点が外れた直後に直したら、始めた取得を打ち切り、前の住所を入れない", async () => {
    renderProbe();
    const input = screen.getByLabelText("郵便番号");

    await act(async () => {
      fireEvent.blur(input);
      fireEvent.change(input, { target: { value: "150-0002" } });
    });

    expect(fetchAddresses).toHaveBeenCalledExactlyOnceWith("150-0001", expect.any(AbortSignal));
    expect(fetchAddresses.mock.calls[0]?.[1].aborted).toBe(true);
    expect(screen.getByLabelText("city")).toHaveValue("");
    expect(screen.getByTestId("message")).toBeEmptyDOMElement();
  });

  it("焦点が外れた直後に画面を離れたら、始めた取得を打ち切る", async () => {
    const { unmount } = renderProbe();

    await act(async () => {
      fireEvent.blur(screen.getByLabelText("郵便番号"));
      unmount();
    });

    expect(fetchAddresses).toHaveBeenCalledOnce();
    expect(fetchAddresses.mock.calls[0]?.[1].aborted).toBe(true);
  });

  it("引いた郵便番号のまま焦点が外れ直しても、2 度は引かない", async () => {
    const user = userEvent.setup();

    renderProbe();
    await user.click(screen.getByLabelText("郵便番号"));
    await user.tab();
    await waitFor(() => expect(screen.getByTestId("message")).not.toBeEmptyDOMElement());
    await user.click(screen.getByLabelText("郵便番号"));
    await user.tab();

    expect(fetchAddresses).toHaveBeenCalledOnce();
  });

  it("補完の機構が使えないことは、形式の合わない値へ直しても伝え続ける", async () => {
    const user = userEvent.setup();

    fetchAddresses.mockResolvedValue(UNAVAILABLE_ADDRESS_LOOKUP);
    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));
    await waitFor(() => expect(screen.getByTestId("message")).not.toBeEmptyDOMElement());
    await user.type(screen.getByLabelText("郵便番号"), "{Backspace}");

    expect(screen.getByTestId("message")).toHaveTextContent("住所の自動入力がいま使えません。");
  });

  it("取得の最中は検索の操作を押せなくする", async () => {
    const user = userEvent.setup();
    let settle: (() => void) | undefined;

    fetchAddresses.mockReturnValue(
      new Promise((resolve) => {
        settle = () => resolve(ADDRESS_LOOKUP);
      }),
    );

    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(screen.getByRole("button", { name: "住所を検索" })).toBeDisabled();

    settle?.();

    await waitFor(() => expect(screen.getByRole("button", { name: "住所を検索" })).toBeEnabled());
    expect(screen.getByTestId("message")).not.toBeEmptyDOMElement();
  });

  it("一致した都道府県と市区町村をフォームへ書き込む", async () => {
    const user = userEvent.setup();

    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(await screen.findByTestId("message")).not.toBeEmptyDOMElement();
    expect(screen.getByLabelText("prefecture")).toHaveValue("東京都");
    expect(screen.getByLabelText("city")).toHaveValue("渋谷区");
  });

  it("候補が割れた町域を書き込まない", async () => {
    const user = userEvent.setup();

    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(await screen.findByTestId("message")).not.toBeEmptyDOMElement();
    expect(screen.getByLabelText("street")).toHaveValue("");
  });

  it("丁目・番地が空のときだけ町域を書き込む", async () => {
    const user = userEvent.setup();

    fetchAddresses.mockResolvedValue(SINGLE_ADDRESS_LOOKUP);
    renderProbe({ postalCode: "220-0012" });
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(await screen.findByTestId("message")).not.toBeEmptyDOMElement();
    expect(screen.getByLabelText("street")).toHaveValue("みなとみらい");
  });

  it("丁目・番地が書いてあるとき町域で上書きしない", async () => {
    const user = userEvent.setup();

    fetchAddresses.mockResolvedValue(SINGLE_ADDRESS_LOOKUP);
    renderProbe({ postalCode: "220-0012", street: "みなとみらい 2-2-1" });
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(await screen.findByTestId("message")).not.toBeEmptyDOMElement();
    expect(screen.getByLabelText("street")).toHaveValue("みなとみらい 2-2-1");
  });

  it("都道府県と市区町村まで割れているとき、どちらも書き込まない", async () => {
    const user = userEvent.setup();

    fetchAddresses.mockResolvedValue({
      candidates: [
        { prefecture: "東京都", city: "渋谷区", town: "神宮前" },
        { prefecture: "神奈川県", city: "横浜市西区", town: "みなとみらい" },
      ],
      isFallback: false,
    });
    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(await screen.findByTestId("message")).not.toBeEmptyDOMElement();
    expect(screen.getByLabelText("prefecture")).toHaveValue("");
    expect(screen.getByLabelText("city")).toHaveValue("");
  });

  it("補完の機構が動いていないとき、手入力を促して操作を閉じる", async () => {
    const user = userEvent.setup();

    fetchAddresses.mockResolvedValue(UNAVAILABLE_ADDRESS_LOOKUP);
    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(await screen.findByTestId("message")).toHaveTextContent(
      "住所の自動入力がいま使えません。都道府県から先を手入力してください。",
    );
    expect(screen.getByRole("button", { name: "住所を検索" })).toBeDisabled();
  });

  it("補完したことと残りの入力を文言で伝える", async () => {
    const user = userEvent.setup();

    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(await screen.findByTestId("message")).toHaveTextContent(
      "郵便番号から住所を補完しました。番地から先を入力してください。",
    );
  });

  it("該当が無いとき手入力を続けるよう伝える", async () => {
    const user = userEvent.setup();

    fetchAddresses.mockResolvedValue(EMPTY_ADDRESS_LOOKUP);
    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(await screen.findByTestId("message")).toHaveTextContent(
      "この郵便番号に該当する住所が見つかりませんでした。手入力を続けてください。",
    );
  });

  it("待機中の文言を挟まず、結果の文言を 1 度だけ変える", async () => {
    const user = userEvent.setup();

    renderProbe();

    const message = screen.getByTestId("message");
    const changes: string[] = [];
    const observer = new MutationObserver(() => changes.push(message.textContent ?? ""));

    observer.observe(message, { characterData: true, childList: true, subtree: true });
    await user.click(screen.getByRole("button", { name: "住所を検索" }));
    observer.disconnect();

    expect(changes).toHaveLength(1);
  });

  it("操作で引き直すとき、同じ郵便番号でも引き直す", async () => {
    const user = userEvent.setup();

    renderProbe();
    await user.click(screen.getByRole("button", { name: "住所を検索" }));
    await user.click(screen.getByRole("button", { name: "住所を検索" }));

    expect(fetchAddresses).toHaveBeenCalledTimes(2);
  });
});
