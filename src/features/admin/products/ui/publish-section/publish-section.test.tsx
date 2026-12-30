// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { emptyProductValues, useProductValues } from "../../use-product-values";
import { ProductPublishSection } from "./publish-section";

const STATUS_OPTIONS = [{ value: "status-1", label: "在庫あり" }];

function Harness({
  children,
  publishedAt = "",
}: {
  children: (form: ReturnType<typeof useProductValues>) => ReactNode;
  publishedAt?: string;
}) {
  const form = useProductValues({ ...emptyProductValues(), publishedAt }, { withQuantity: true });

  return <>{children(form)}</>;
}

function renderSection() {
  return render(
    <Harness>
      {(form) => (
        <ProductPublishSection form={form} idPrefix="form" statusOptions={STATUS_OPTIONS} />
      )}
    </Harness>,
  );
}

/** 送信に載る瞬間。 */
function sentInstant(): HTMLElement | null {
  return document.querySelector('input[name="publishedAtInstant"]');
}

/** 公開日時を打つ。 */
function typePublishedAt(wallClock: string) {
  fireEvent.change(screen.getByLabelText("公開日時"), { target: { value: wallClock } });
}

/** 時間帯を替える。テストが終わると戻す。 */
function inTimeZone(timeZone: string) {
  vi.stubEnv("TZ", timeZone);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
}

describe("ProductPublishSection", () => {
  it("状態と公開日時を並べる", () => {
    renderSection();

    expect(screen.getByLabelText("状態")).toBeInTheDocument();
    expect(screen.getByLabelText("公開日時")).toBeInTheDocument();
  });

  it("公開日時を入れると、未公開へ戻す操作が押せるようになる", async () => {
    renderSection();

    await userEvent.clear(screen.getByLabelText("公開日時"));
    await userEvent.type(screen.getByLabelText("公開日時"), "2026-08-07T09:00");

    expect(screen.getByRole("button", { name: "非公開にする" })).toBeEnabled();
  });

  it("未公開へ戻す操作は、公開日時を 1 度で空へ戻す", async () => {
    renderSection();

    await userEvent.clear(screen.getByLabelText("公開日時"));
    await userEvent.type(screen.getByLabelText("公開日時"), "2026-08-07T09:00");
    await userEvent.click(screen.getByRole("button", { name: "非公開にする" }));

    expect(screen.getByLabelText("公開日時")).toHaveValue("");
  });

  it("任意の公開日時を空にして欄を離れてもエラーは出ない", async () => {
    renderSection();

    await userEvent.clear(screen.getByLabelText("公開日時"));
    await userEvent.tab();

    expect(screen.queryByText(/公開日時を日付として/)).not.toBeInTheDocument();
  });

  it("既に未公開なら、戻す操作は押せない", () => {
    renderSection();

    expect(screen.getByRole("button", { name: "非公開にする" })).toBeDisabled();
  });

  it("状態を選び直して空にすると誤りを出す", async () => {
    renderSection();

    await userEvent.selectOptions(screen.getByLabelText("状態"), "");

    expect(screen.getByText("状態を選んでください。")).toBeInTheDocument();
  });

  it("打った日時を、打った人の時間帯で確定させた瞬間として送信に載せる", () => {
    renderSection();

    typePublishedAt("2026-08-07T09:00");

    expect(sentInstant()).toHaveValue("2026-08-07T00:00:00.000Z");
  });

  it.each([
    { season: "夏時間", wallClock: "2026-07-01T09:00", instant: "2026-07-01T13:00:00.000Z" },
    { season: "冬時間", wallClock: "2026-12-01T09:00", instant: "2026-12-01T14:00:00.000Z" },
  ])("$season の日時は、その日の時差で確定させる", ({ wallClock, instant }) => {
    inTimeZone("America/New_York");
    renderSection();

    typePublishedAt(wallClock);

    expect(sentInstant()).toHaveValue(instant);
  });

  it("空欄なら、瞬間も空で載せる", () => {
    renderSection();

    expect(sentInstant()).toHaveValue("");
  });

  it("保存されている日時を変えなければ、秒より下もそのまま載せる", () => {
    render(
      <Harness publishedAt="2026-08-07T09:00">
        {(form) => (
          <ProductPublishSection
            form={form}
            idPrefix="form"
            savedPublishedAt={new Date("2026-08-07T00:00:12.345Z")}
            statusOptions={STATUS_OPTIONS}
          />
        )}
      </Harness>,
    );

    expect(sentInstant()).toHaveValue("2026-08-07T00:00:12.345Z");

    typePublishedAt("2026-08-07T09:01");

    expect(sentInstant()).toHaveValue("2026-08-07T00:01:00.000Z");
  });

  it("server の描画には、保存されている瞬間と、入力欄に描いた値を載せる", () => {
    const { body } = new DOMParser().parseFromString(
      renderToStaticMarkup(
        <Harness publishedAt="2026-08-07T09:00">
          {(form) => (
            <ProductPublishSection
              form={form}
              idPrefix="form"
              savedPublishedAt={new Date("2026-08-07T00:00:12.345Z")}
              statusOptions={STATUS_OPTIONS}
            />
          )}
        </Harness>,
      ),
      "text/html",
    );

    expect(
      [...body.querySelectorAll<HTMLInputElement>('input[type="hidden"]')].map(
        ({ name, value }) => ({ name, value }),
      ),
    ).toEqual([
      { name: "publishedAtInstant", value: "2026-08-07T00:00:12.345Z" },
      { name: "publishedAtRendered", value: "2026-08-07T09:00" },
    ]);
  });

  it("ブラウザの描画には、server が描いた値を載せない", () => {
    renderSection();

    expect(document.querySelector('input[name="publishedAtRendered"]')).toBeNull();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderSection();

    expect((await axe(container)).violations).toEqual([]);
  });
});
