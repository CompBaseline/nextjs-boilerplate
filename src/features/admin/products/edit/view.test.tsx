// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import type { Product } from "@/model/product/product";
import { toProductCategoryId, toProductId, toProductStatusId } from "@/model/product/product";
import { VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import { UnsavedChangesGuard } from "../../ui/unsaved-changes-guard/unsaved-changes-guard";
import type {
  ProductImageUploadState,
  UpdateProductAction,
  UploadProductImageAction,
} from "../form-state";
import { PRODUCT_VERSION_CONFLICT_MESSAGE } from "../form-state";
import { AdminProductEditView } from "./view";

// 申告の宛先は器で、器が何を見張っているかは `NavigationGuard` へ渡る `when` に現れる。
const guard = vi.hoisted(() => ({ when: false }));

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

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

beforeEach(() => {
  guard.when = false;
});

const CATEGORY_OPTIONS = [
  { value: "category-1", label: "電子機器" },
  { value: "category-2", label: "書籍" },
];
const STATUS_OPTIONS = [{ value: "status-1", label: "在庫あり" }];

const PRODUCT: Product = {
  id: toProductId("0195f0c2-0000-7000-8000-000000000001"),
  name: "ワイヤレスイヤホン",
  description: "<p>説明</p>",
  price: "19.99",
  quantity: 12,
  stockWarningThreshold: 3,
  status: { id: toProductStatusId("status-1"), name: "在庫あり" },
  category: { id: toProductCategoryId("category-1"), name: "電子機器" },
  publishedAt: new Date("2026-08-07T09:00:12.345Z"),
  discontinuedAt: null,
  imagePaths: ["products/saved.png"],
  version: 4,
};

const SAVED_IMAGES = [{ imagePath: "products/saved.png", url: "/saved.png" }];

const idle = () => Promise.resolve(idleActionState<void>());
const uploaded = () => Promise.resolve(succeededActionState("products/uploaded.png"));

function renderView(
  updateAction: UpdateProductAction = idle,
  uploadAction: UploadProductImageAction = uploaded,
) {
  return render(
    <UnsavedChangesGuard>
      <AdminProductEditView
        categoryOptions={CATEGORY_OPTIONS}
        maxUploadBytes={4 * 1024 * 1024}
        product={PRODUCT}
        savedImages={SAVED_IMAGES}
        statusOptions={STATUS_OPTIONS}
        updateAction={updateAction}
        uploadAction={uploadAction}
      />
    </UnsavedChangesGuard>,
    { wrapper: ScreenPersonBoundary },
  );
}

describe("AdminProductEditView", () => {
  it("4 つの観点を切り替えとして並べる", () => {
    renderView();

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "基本情報",
      "説明",
      "画像",
      "公開",
    ]);
  });

  it("読み込んだ内容を各欄へ入れる", () => {
    renderView();

    expect(screen.getByLabelText("商品名")).toHaveValue("ワイヤレスイヤホン");
    expect(screen.getByLabelText("価格")).toHaveValue("19.99");
  });

  it("在庫数を扱わない。在庫は別の口が持つため", () => {
    renderView();

    expect(screen.queryByLabelText("在庫数")).not.toBeInTheDocument();
  });

  it("続けて送っても、読み込んだ版と商品名で 1 回だけ更新し、応答の後はもう一度送れる", async () => {
    const update = vi.fn<UpdateProductAction>(idle);
    const { container } = renderView(update);
    const form = container.querySelector("form");

    await act(async () => {
      form?.requestSubmit();
      form?.requestSubmit();
    });

    expect(update).toHaveBeenCalledTimes(1);

    await act(async () => form?.requestSubmit());

    expect(update).toHaveBeenCalledTimes(2);
    expect(
      update.mock.calls.map(([, formData]) => [formData.get("version"), formData.get("name")]),
    ).toEqual([
      ["4", "ワイヤレスイヤホン"],
      ["4", "ワイヤレスイヤホン"],
    ]);
  });

  it("どの観点も開かずに送っても、対象とすべての項目が載る", async () => {
    const update = vi.fn<UpdateProductAction>(idle);
    renderView(update);

    await userEvent.click(screen.getByRole("button", { name: "更新する" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));

    expect(Object.fromEntries(update.mock.calls[0]?.[1] ?? [])).toEqual({
      [VIEWER_FIELD]: SCREEN_PERSON.reference,
      id: PRODUCT.id,
      version: "4",
      name: "ワイヤレスイヤホン",
      price: "19.99",
      stockWarningThreshold: "3",
      categoryId: "category-1",
      description: "<p>説明</p>",
      images: "products/saved.png",
      statusId: "status-1",
      publishedAt: "2026-08-07T18:00",
      publishedAtInstant: "2026-08-07T09:00:12.345Z",
    });
  });

  it("画像を送り終えるまでと、送れなかった画像があるあいだは、更新できない", async () => {
    const sending = Promise.withResolvers<ProductImageUploadState>();
    renderView(idle, () => sending.promise);
    const submit = screen.getByRole("button", { name: "更新する" });

    await userEvent.click(screen.getByRole("tab", { name: "画像" }));
    await userEvent.upload(
      screen.getByLabelText(/商品の画像/),
      new File(["x"], "cover.png", { type: "image/png" }),
    );

    expect(submit).toBeDisabled();

    await act(async () => sending.resolve(failedActionState({ formError: "断られた" })));

    expect(screen.getByText("断られた")).toBeInTheDocument();
    expect(submit).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "cover.png を取り消す" }));

    expect(submit).toBeEnabled();
  });

  it("読み込んだ時点の版を送信へ載せる", () => {
    const { container } = renderView();

    expect(container.querySelector('input[name="version"]')).toHaveValue("4");
  });

  it("保存済みの画像も送信へ載せる。送らないと既にある画像が消えるため", () => {
    const { container } = renderView();

    expect(container.querySelector('input[name="images"]')).toHaveValue("products/saved.png");
  });

  it("選んでいない観点だけを見せない。値は送信に残す", () => {
    const { container } = renderView();

    const [, description] = screen.getAllByRole("tabpanel", { hidden: true });

    expect(description).not.toBeVisible();
    expect(container.querySelector('input[name="description"]')).toHaveValue("<p>説明</p>");
  });

  it("本文の変更を値へ入れ、直前の結果を下げる", async () => {
    renderView(() => Promise.resolve(failedActionState<void>({ formError: "更新できません。" })));

    await userEvent.click(screen.getByRole("tab", { name: "説明" }));
    // **ここは `user-event` を使いません。**差し替えた入力欄は編集面の代役で、実物は打鍵ごとに
    // 文字を足すのではなく、組み上げた HTML をまとめて返します。1 文字ずつ送ると実物と違う
    // 呼ばれ方になります。
    fireEvent.change(await screen.findByRole("textbox", { name: "商品説明" }), {
      target: { value: "<p>直した本文</p>" },
    });

    await waitFor(() =>
      expect(document.querySelector('input[name="description"]')).toHaveValue("<p>直した本文</p>"),
    );
  });

  it("観点を選ぶと、その中身が見える", async () => {
    renderView();

    await userEvent.click(screen.getByRole("tab", { name: "公開" }));

    expect(screen.getByLabelText("公開日時")).toBeVisible();
  });

  it("開いた時点から変わっていなければ、書きかけとして申告しない", () => {
    renderView();

    expect(guard.when).toBe(false);
  });

  it("直せば書きかけとして申告する", async () => {
    renderView();

    await userEvent.clear(screen.getByLabelText("商品名"));
    await userEvent.type(screen.getByLabelText("商品名"), "別の名前");

    expect(guard.when).toBe(true);
  });

  it("送信が弾かれたら、誤りのある観点へ移る", async () => {
    renderView(() =>
      Promise.resolve(
        failedActionState<void>({
          formError: null,
          fieldErrors: { statusId: ["状態を選んでください。"] },
        }),
      ),
    );

    await userEvent.click(screen.getByRole("button", { name: "更新する" }));

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "公開" })).toHaveAttribute("aria-selected", "true"),
    );
  });

  it("弾かれなかったときは観点を移さない", async () => {
    renderView(() => Promise.resolve(succeededActionState<void>(undefined)));

    await userEvent.click(screen.getByRole("tab", { name: "画像" }));
    await userEvent.click(screen.getByRole("button", { name: "更新する" }));

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "画像" })).toHaveAttribute("aria-selected", "true"),
    );
  });

  it("項目ごとの誤りが無ければ、観点を移さない", async () => {
    renderView(() => Promise.resolve(failedActionState<void>({ formError: "認証が必要です。" })));

    await userEvent.click(screen.getByRole("tab", { name: "画像" }));
    await userEvent.click(screen.getByRole("button", { name: "更新する" }));

    await screen.findByText("認証が必要です。");

    expect(screen.getByRole("tab", { name: "画像" })).toHaveAttribute("aria-selected", "true");
  });

  it("版が食い違ったときだけ、読み込み直す導線を添える", async () => {
    renderView(() =>
      Promise.resolve(
        failedActionState<void>({
          formError: PRODUCT_VERSION_CONFLICT_MESSAGE,
          kind: ErrorKind.CONFLICT,
        }),
      ),
    );

    await userEvent.click(screen.getByRole("button", { name: "更新する" }));

    expect(await screen.findByRole("link", { name: "読み込み直す" })).toBeInTheDocument();
  });

  it("同じ文言でも、分類が伴わなければ導線を出さない", async () => {
    renderView(() =>
      Promise.resolve(failedActionState<void>({ formError: PRODUCT_VERSION_CONFLICT_MESSAGE })),
    );

    await userEvent.click(screen.getByRole("button", { name: "更新する" }));

    await screen.findByText(PRODUCT_VERSION_CONFLICT_MESSAGE);

    expect(screen.queryByRole("link", { name: "読み込み直す" })).not.toBeInTheDocument();
  });

  it("やり直しても直らない失敗には、読み込み直す導線を添えない", async () => {
    renderView(() => Promise.resolve(failedActionState<void>({ formError: "認証が必要です。" })));

    await userEvent.click(screen.getByRole("button", { name: "更新する" }));

    expect(await screen.findByText("認証が必要です。")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "読み込み直す" })).not.toBeInTheDocument();
  });

  it("観点を移すと、直前の結果を下げる", async () => {
    renderView(() => Promise.resolve(failedActionState<void>({ formError: "認証が必要です。" })));

    await userEvent.click(screen.getByRole("button", { name: "更新する" }));
    await screen.findByText("認証が必要です。");

    await userEvent.click(screen.getByRole("tab", { name: "画像" }));

    expect(screen.queryByText("認証が必要です。")).not.toBeInTheDocument();
  });

  it("入力を直すと、直前の結果を下げる", async () => {
    renderView(() => Promise.resolve(failedActionState<void>({ formError: "失敗しました。" })));

    await userEvent.click(screen.getByRole("button", { name: "更新する" }));
    await screen.findByText("失敗しました。");
    await userEvent.type(screen.getByLabelText("商品名"), "2");

    expect(screen.queryByText("失敗しました。")).not.toBeInTheDocument();
  });

  it("失敗した後に分類を選び直すと、直前の結果を下げ、選んだ値を残す", async () => {
    renderView(() => Promise.resolve(failedActionState<void>({ formError: "失敗しました。" })));

    await userEvent.click(screen.getByRole("button", { name: "更新する" }));
    await screen.findByText("失敗しました。");
    await userEvent.selectOptions(screen.getByLabelText("分類"), "category-2");

    expect(screen.queryByText("失敗しました。")).not.toBeInTheDocument();
    expect(screen.getByLabelText("分類")).toHaveValue("category-2");
  });

  it("開いて最初に選び直した分類を、そのまま残す", async () => {
    renderView();

    await userEvent.selectOptions(screen.getByLabelText("分類"), "category-2");

    expect(screen.getByLabelText("分類")).toHaveValue("category-2");
  });

  it("失敗した後も選び直した分類を残し、押し直すとその値を送る", async () => {
    const updateAction = vi.fn<UpdateProductAction>(() =>
      Promise.resolve(failedActionState<void>({ formError: "失敗しました。" })),
    );

    renderView(updateAction);
    await userEvent.selectOptions(screen.getByLabelText("分類"), "category-2");
    await userEvent.click(screen.getByRole("button", { name: "更新する" }));
    await screen.findByText("失敗しました。");

    expect(screen.getByLabelText("分類")).toHaveValue("category-2");

    await userEvent.click(screen.getByRole("button", { name: "更新する" }));
    await waitFor(() => expect(updateAction).toHaveBeenCalledTimes(2));

    expect(updateAction.mock.calls[1]?.[1].get("categoryId")).toBe("category-2");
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
    { name: "この商品の", target: PRODUCT.id, title: "結果を確認できませんでした" },
    { name: "別の商品の", target: "p-other", title: "更新できませんでした" },
  ])("$name結果の分からない更新が残っていれば、見出しは「$title」", async ({ target, title }) => {
    renderView(() =>
      Promise.resolve(
        withOpenSubmission(failedActionState<void>({ formError: "応答がありません。" }), target),
      ),
    );

    await userEvent.click(screen.getByRole("button", { name: "更新する" }));

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByText("応答がありません。")).toBeInTheDocument();
  });
});
