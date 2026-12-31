// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import { UnsavedChangesGuard } from "../../ui/unsaved-changes-guard/unsaved-changes-guard";
import type { ProductImageUploadState, UploadProductImageAction } from "../form-state";
import { PRODUCT_DRAFT_OPEN_MESSAGE, PRODUCT_DRAFT_TARGET } from "../form-state";
import { AdminProductCreateView } from "./view";

// 申告の宛先は器で、器が何を見張っているかは `NavigationGuard` へ渡る `when` に現れる。
const guard = vi.hoisted(() => ({ when: false }));

// 編集面は ProseMirror で、合成した input に応じない。編集面自身の振る舞いはその部品の
// テストが持つので、ここは同じ役割と名前を持つ入力欄へ差し替え、画面の配線だけを確かめる。
vi.mock("@/components/design-system/rich-text/rich-text-editor/rich-text-editor", async () => {
  const { useCallback } = await import("react");

  return {
    RichTextEditor: ({
      id,
      label,
      onChange,
    }: {
      id?: string;
      label: string;
      onChange: (html: string) => void;
    }) => {
      const handleChange = useCallback(
        (event: { target: { value: string } }) => onChange(event.target.value),
        [onChange],
      );

      return <textarea aria-label={label} id={id} onChange={handleChange} value="" />;
    },
  };
});

vi.mock("@/components/app-starter/navigation-guard/navigation-guard", () => ({
  NavigationGuard: ({ children, when }: { children: ReactNode; when: boolean }) => {
    guard.when = when;

    return children;
  },
}));

// 確認の段は `next/dynamic` で読まれる。先に解決しておかないと、要素を待つ時間の中に module の
// 読み込みが入る（`docs/testing-conventions.md#rendering-a-tree-that-contains-nextdynamic`）。
beforeAll(async () => {
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();

  await import("../ui/confirm-section/confirm-details");
});

beforeEach(() => {
  guard.when = false;
});

const CATEGORY_OPTIONS = [{ value: "category-1", label: "電子機器" }];
const STATUS_OPTIONS = [
  { value: "status-1", label: "在庫あり" },
  { value: "status-2", label: "予約受付中" },
];

const idle = () => Promise.resolve(idleActionState<void>());
const uploaded = () => Promise.resolve(succeededActionState("products/uploaded.png"));

type CreateAction = ComponentProps<typeof AdminProductCreateView>["createAction"];

function renderView(
  createAction: CreateAction = idle,
  uploadAction: UploadProductImageAction = uploaded,
) {
  return render(
    <UnsavedChangesGuard>
      <AdminProductCreateView
        categoryOptions={CATEGORY_OPTIONS}
        createAction={createAction}
        maxUploadBytes={4 * 1024 * 1024}
        statusOptions={STATUS_OPTIONS}
        uploadAction={uploadAction}
      />
    </UnsavedChangesGuard>,
    { wrapper: ScreenPersonBoundary },
  );
}

/** 基本情報の必須をすべて埋める。 */
async function fillBasics() {
  await userEvent.type(screen.getByLabelText("商品名"), "商品");
  await userEvent.type(screen.getByLabelText("価格"), "19.99");
  await userEvent.type(screen.getByLabelText("在庫数"), "3");
  await userEvent.selectOptions(screen.getByLabelText("分類"), "category-1");
}

/** 次の段へ進む。 */
async function next() {
  await userEvent.click(screen.getByRole("button", { name: "次へ" }));
}

/** 画像を 1 枚選ぶ。 */
async function chooseImage() {
  await userEvent.upload(
    screen.getByLabelText(/商品の画像/),
    new File(["x"], "cover.png", { type: "image/png" }),
  );
}

describe("AdminProductCreateView", () => {
  it("5 つの段を進捗として並べる", () => {
    renderView();

    const progress = screen.getByRole("list", { name: "商品の登録の進捗" });

    expect(
      [...progress.querySelectorAll("li")].map((item) =>
        item.textContent?.replace(/\s+/g, "").slice(-4),
      ),
    ).toHaveLength(5);
  });

  it("到達していない段は、まだ組み立てない", () => {
    const { container } = renderView();

    expect(container.querySelector('select[name="statusId"]')).not.toBeInTheDocument();
  });

  it("通過した段の入力欄は次の段に進んでも DOM に残る", async () => {
    const { container } = renderView();

    await fillBasics();
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(container.querySelector('input[name="name"]')).toBeInTheDocument();
  });

  it("埋まれば次の段へ進める", async () => {
    renderView();

    await fillBasics();
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(screen.getByRole("textbox", { name: "商品説明" })).toBeVisible();
  });

  it("編集欄の HTML を送信用の description 欄へ反映する", async () => {
    renderView(() => Promise.resolve(failedActionState<void>({ formError: "登録できません。" })));

    await fillBasics();
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    // **ここは `user-event` を使いません。**差し替えた入力欄は編集面の代役で、実物は打鍵ごとに
    // 文字を足すのではなく、組み上げた HTML をまとめて返します。1 文字ずつ送ると実物と違う
    // 呼ばれ方になります。
    fireEvent.change(screen.getByRole("textbox", { name: "商品説明" }), {
      target: { value: "<p>書いた本文</p>" },
    });

    await waitFor(() =>
      expect(document.querySelector('input[name="description"]')).toHaveValue("<p>書いた本文</p>"),
    );
  });

  it("公開の段の操作は確認へ進む", async () => {
    renderView();

    await fillBasics();
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(screen.getByRole("button", { name: "確認" })).toBeInTheDocument();
  });

  it("すべての段で入れた内容が、送信に載る", async () => {
    const create = vi.fn<CreateAction>(idle);
    renderView(create);

    await fillBasics();
    await userEvent.type(screen.getByLabelText("在庫警告の閾値"), "2");
    await next();
    fireEvent.change(screen.getByRole("textbox", { name: "商品説明" }), {
      target: { value: "<p>書いた本文</p>" },
    });
    await next();
    await chooseImage();
    await waitFor(() => expect(screen.getByRole("button", { name: "次へ" })).toBeEnabled());
    await next();
    await userEvent.selectOptions(screen.getByLabelText("状態"), "status-2");
    fireEvent.change(screen.getByLabelText("公開日時"), { target: { value: "2026-08-07T18:00" } });
    await userEvent.click(screen.getByRole("button", { name: "確認" }));
    await userEvent.click(screen.getByRole("button", { name: "登録する" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));

    expect(Object.fromEntries(create.mock.calls[0]?.[1] ?? [])).toEqual({
      [VIEWER_FIELD]: SCREEN_PERSON.reference,
      name: "商品",
      price: "19.99",
      quantity: "3",
      stockWarningThreshold: "2",
      categoryId: "category-1",
      description: "<p>書いた本文</p>",
      images: "products/uploaded.png",
      statusId: "status-2",
      publishedAt: "2026-08-07T18:00",
      publishedAtInstant: "2026-08-07T09:00:00.000Z",
    });
  });

  it("画像を送り終えるまでと、送れなかった画像があるあいだは、次の段へ進めない", async () => {
    const sending = Promise.withResolvers<ProductImageUploadState>();
    renderView(idle, () => sending.promise);

    await fillBasics();
    await next();
    await next();
    await chooseImage();

    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();

    await act(async () => sending.resolve(failedActionState({ formError: "断られた" })));

    expect(screen.getByText("断られた")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();
  });

  it("送れなかった画像を残したまま、前の段を経て確認へ戻っても、登録できない", async () => {
    renderView(idle, () => Promise.resolve(failedActionState({ formError: "断られた" })));

    await fillBasics();
    await next();
    await next();
    await next();
    await userEvent.selectOptions(screen.getByLabelText("状態"), "status-1");
    await userEvent.click(screen.getByRole("button", { name: "確認" }));

    expect(screen.getByRole("button", { name: "登録する" })).toBeEnabled();

    await userEvent.click(screen.getByRole("button", { name: "画像" }));
    await chooseImage();
    await screen.findByText("断られた");
    await userEvent.click(screen.getByRole("button", { name: "基本情報" }));
    await userEvent.click(screen.getByRole("button", { name: "確認" }));

    expect(screen.getByRole("button", { name: "登録する" })).toBeDisabled();
  });

  it("最後の段でだけ送信の操作を出す", () => {
    renderView();

    expect(screen.queryByRole("button", { name: "登録する" })).not.toBeInTheDocument();
  });

  it("入力すると、書きかけがあることを器へ申告する", async () => {
    renderView();

    await userEvent.clear(screen.getByLabelText("商品名"));
    await userEvent.type(screen.getByLabelText("商品名"), "書きかけ");

    expect(guard.when).toBe(true);
  });

  it("必須が埋まるまで次の段へ進めない", () => {
    renderView();

    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();
  });

  it("入力欄にブラウザの必須指定を与えない。隠れた段で送信が黙って止まるため", () => {
    renderView();

    const input = screen.getByLabelText("商品名");

    expect(input).not.toHaveAttribute("required");
    expect(input).toHaveAttribute("aria-required", "true");
  });

  it("送信が弾かれたら、項目ごとの誤りを辿れる形で出す", async () => {
    renderView(() =>
      Promise.resolve(
        failedActionState<void>({ formError: null, fieldErrors: { price: ["登録できません。"] } }),
      ),
    );

    await fillBasics();
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.selectOptions(screen.getByLabelText("状態"), "status-1");
    await userEvent.click(screen.getByRole("button", { name: "確認" }));
    await userEvent.click(screen.getByRole("button", { name: "登録する" }));

    expect(await screen.findByRole("link", { name: /価格/ })).toBeInTheDocument();
  });

  it("開いて最初に選んだ分類を、そのまま残す", async () => {
    renderView();

    await userEvent.selectOptions(screen.getByLabelText("分類"), "category-1");

    expect(screen.getByLabelText("分類")).toHaveValue("category-1");
  });

  it("失敗した後も選んだ分類と状態を残し、押し直すとその値を送る", async () => {
    const createAction = vi.fn<CreateAction>(() =>
      Promise.resolve(failedActionState<void>({ formError: "失敗しました。" })),
    );

    renderView(createAction);
    await fillBasics();
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.selectOptions(screen.getByLabelText("状態"), "status-1");
    await userEvent.click(screen.getByRole("button", { name: "確認" }));
    await userEvent.click(screen.getByRole("button", { name: "登録する" }));
    await screen.findByText("失敗しました。");

    expect(screen.getByLabelText("分類")).toHaveValue("category-1");
    expect(screen.getByLabelText("状態")).toHaveValue("status-1");

    await userEvent.click(screen.getByRole("button", { name: "登録する" }));
    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(2));

    const sent = createAction.mock.calls[1]?.[1];

    expect(sent?.get("categoryId")).toBe("category-1");
    expect(sent?.get("statusId")).toBe("status-1");
  });

  it("失敗した後に段を戻って選び直すと、直前の結果を下げ、選んだ値を残す", async () => {
    renderView(() => Promise.resolve(failedActionState<void>({ formError: "失敗しました。" })));

    await fillBasics();
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.selectOptions(screen.getByLabelText("状態"), "status-1");
    await userEvent.click(screen.getByRole("button", { name: "確認" }));
    await userEvent.click(screen.getByRole("button", { name: "登録する" }));
    await screen.findByText("失敗しました。");
    await userEvent.click(screen.getByRole("button", { name: "戻る" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "状態" }), "status-2");

    expect(screen.queryByText("失敗しました。")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "状態" })).toHaveValue("status-2");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderView();

    await screen.findByLabelText("商品名");

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it("送信に、画面を開いた人の値を載せる", () => {
    renderView();

    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);
  });

  it.each([
    {
      name: "結果が分からなければ",
      state: withOpenSubmission(
        failedActionState<void>({ formError: PRODUCT_DRAFT_OPEN_MESSAGE }),
        PRODUCT_DRAFT_TARGET,
      ),
      title: "結果を確認できませんでした",
    },
    {
      name: "断られたら",
      state: failedActionState<void>({ formError: "失敗しました。" }),
      title: "登録できませんでした",
    },
  ])("登録の$name、見出しは「$title」", async ({ state, title }) => {
    renderView(() => Promise.resolve(state));
    await fillBasics();
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.selectOptions(screen.getByLabelText("状態"), "status-1");
    await userEvent.click(screen.getByRole("button", { name: "確認" }));
    await userEvent.click(screen.getByRole("button", { name: "登録する" }));

    expect(await screen.findByText(title)).toBeInTheDocument();
  });
});
