// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { Button } from "@/components/design-system/action/button/button";
import { WizardForm, type WizardSteps } from "./wizard-form";

const STEPS = [
  {
    id: "applicant",
    title: "申請者",
    content: <input aria-label="氏名" defaultValue="田中" name="name" />,
  },
  {
    id: "details",
    title: "申請内容",
    content: <input aria-label="用途" defaultValue="開発" name="purpose" />,
  },
  { id: "confirm", title: "確認", content: <p>この内容で申請します。</p> },
] satisfies WizardSteps;

const LONG_STEPS = [
  STEPS[0],
  STEPS[1],
  { id: "attachments", title: "添付", content: <p>添付の中身</p> },
  STEPS[2],
] satisfies WizardSteps;

/** {@link LONG_STEPS} の申請内容と添付の間に、段階を 1 つ足す。 */
function withExtra(overrides: { blocked?: boolean } = {}): WizardSteps {
  const extra = {
    id: "extra",
    title: "追加",
    content: <input aria-label="追加の内容" name="extra" />,
    ...overrides,
  };

  return [LONG_STEPS[0], LONG_STEPS[1], extra, LONG_STEPS[2], LONG_STEPS[3]];
}

/** 隠したり戻したりできる画面に、入力の枠と、その外の操作を置く。 */
function ActivityFixture({
  mode,
  ...props
}: {
  mode: "hidden" | "visible";
  startIndex?: number;
  steps: WizardSteps;
}) {
  return (
    <>
      <button type="button">外の操作</button>
      <Activity mode={mode}>
        <WizardFixture {...props} />
      </Activity>
    </>
  );
}

function WizardFixture({
  steps = STEPS,
  locked = false,
  startIndex,
}: {
  steps?: WizardSteps;
  locked?: boolean;
  startIndex?: number;
} = {}) {
  return (
    <WizardForm
      label="利用申請"
      locked={locked}
      steps={steps}
      {...(startIndex === undefined ? {} : { startIndex })}
      submit={
        <Button type="submit" variant="default">
          申請する
        </Button>
      }
    />
  );
}

const next = async () => await userEvent.click(screen.getByRole("button", { name: "次へ" }));
const previous = async () => await userEvent.click(screen.getByRole("button", { name: "戻る" }));

describe("WizardForm", () => {
  it("通過した段階へは進捗から直接戻れる", async () => {
    render(
      <WizardForm
        label="利用申請"
        steps={[
          { id: "a", title: "入力", content: <p>入力の中身</p> },
          { id: "b", title: "確認", content: <p>確認の中身</p> },
        ]}
        submit={<button type="submit">申請する</button>}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "入力" }));

    expect(screen.getByText("入力の中身")).toBeVisible();
  });

  it("前へ戻っても、通過した段階の印は残る", async () => {
    render(
      <WizardForm
        label="利用申請"
        steps={[
          { id: "a", title: "入力", content: <p>入力の中身</p> },
          { id: "b", title: "確認", content: <p>確認の中身</p> },
          { id: "c", title: "送信", content: <p>送信の中身</p> },
        ]}
        submit={<button type="submit">申請する</button>}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "入力" }));

    const [first, second] = screen.getAllByRole("listitem");

    expect(first).toHaveAttribute("data-state", "current");
    expect(second).toHaveAttribute("data-state", "complete");
  });

  it("到達した段階へは、印が付いていなくても行ける", async () => {
    render(
      <WizardForm
        label="利用申請"
        steps={[
          { id: "a", title: "入力", content: <p>入力の中身</p> },
          { id: "b", title: "確認", content: <p>確認の中身</p> },
        ]}
        submit={<button type="submit">申請する</button>}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "入力" }));

    const [, second] = screen.getAllByRole("listitem");
    expect(second).toHaveAttribute("data-state", "upcoming");

    await userEvent.click(screen.getByRole("button", { name: "確認" }));

    expect(screen.getByText("確認の中身")).toBeVisible();
  });

  it("進んだ数より先の段階は到達済みにならない", async () => {
    render(
      <WizardForm
        label="利用申請"
        steps={[
          { id: "a", title: "入力", content: <p>入力の中身</p> },
          { id: "b", title: "確認", content: <p>確認の中身</p> },
          { id: "c", title: "送信", content: <p>送信の中身</p> },
          { id: "d", title: "完了", content: <p>完了の中身</p> },
        ]}
        submit={<button type="submit">申請する</button>}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "入力" }));

    expect(
      [...screen.getAllByRole("listitem")].map((item) => item.getAttribute("data-state")),
    ).toEqual(["current", "complete", "upcoming", "upcoming"]);
    expect(screen.queryByRole("button", { name: "完了" })).not.toBeInTheDocument();
  });

  it("済ませた段階へ戻っても印は残る", async () => {
    render(
      <WizardForm
        label="利用申請"
        steps={[
          { id: "a", title: "入力", content: <p>入力の中身</p> },
          { id: "b", title: "確認", content: <p>確認の中身</p> },
        ]}
        submit={<button type="submit">申請する</button>}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await userEvent.click(screen.getByRole("button", { name: "入力" }));

    const [first] = screen.getAllByRole("listitem");

    expect(first).toHaveAttribute("data-state", "current");
    expect(first?.querySelector('[data-slot="stepper-item-marker"] svg')).toBeInTheDocument();
    expect(first).toHaveTextContent("現在の段階・完了");
  });

  it("今の段階を終えられないあいだは、先の段階へ進捗からも行けない", () => {
    render(
      <WizardForm
        label="利用申請"
        steps={[
          { id: "a", title: "入力", content: <p>入力の中身</p>, blocked: true },
          { id: "b", title: "確認", content: <p>確認の中身</p> },
        ]}
        submit={<button type="submit">申請する</button>}
      />,
    );

    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "確認" })).not.toBeInTheDocument();
  });

  it("まだ到達していない段階は進捗から押せない", () => {
    render(
      <WizardForm
        label="利用申請"
        steps={[
          { id: "a", title: "入力", content: <p>入力の中身</p> },
          { id: "b", title: "確認", content: <p>確認の中身</p> },
        ]}
        submit={<button type="submit">申請する</button>}
      />,
    );

    expect(screen.queryByRole("button", { name: "確認" })).not.toBeInTheDocument();
  });

  it("段階が持つ文言があれば、その段階の次へだけ差し替える", async () => {
    render(
      <WizardForm
        label="利用申請"
        steps={[
          { id: "a", title: "入力", content: <p>入力</p>, nextLabel: "確認へ" },
          { id: "b", title: "確認", content: <p>確認</p> },
        ]}
        submit={<button type="submit">申請する</button>}
      />,
    );

    expect(screen.getByRole("button", { name: "確認へ" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "次へ" })).not.toBeInTheDocument();
  });

  it("最初の段階から始める", () => {
    render(<WizardFixture />);

    expect(screen.getByRole("group", { name: "申請者" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "申請内容" })).not.toBeInTheDocument();
  });

  it("始める段階を渡すと、そこから始め、それまでの段階を終えたものとして戻れる", async () => {
    render(<WizardFixture startIndex={2} />);

    expect(screen.getByRole("group", { name: "確認" })).toBeVisible();
    expect(screen.getAllByRole("listitem").map((item) => item.getAttribute("data-state"))).toEqual([
      "complete",
      "complete",
      "current",
    ]);

    await userEvent.click(screen.getByRole("button", { name: "申請者" }));

    expect(screen.getByRole("group", { name: "申請者" })).toBeVisible();
  });

  it("表示していない段階は支援技術からも外れる", () => {
    const { container } = render(<WizardFixture />);

    const panels = container.querySelectorAll("[data-slot='wizard-form-step']");

    expect(panels).toHaveLength(3);
    expect(screen.getAllByRole("group")).toHaveLength(1);
  });

  it("まだ到達していない段階の中身は組み立てない", async () => {
    const { container } = render(<WizardFixture />);

    expect(container.querySelector("input[name='purpose']")).toBeNull();

    await next();

    expect(container.querySelector("input[name='purpose']")).not.toBeNull();
  });

  it("進捗として段階の並びと現在位置を示す", () => {
    render(<WizardFixture />);

    const progress = screen.getByRole("list", { name: "利用申請の進捗" });
    const currentStep = screen.getByRole("listitem", { current: "step" });

    expect(progress).toBeInTheDocument();
    expect(currentStep).toHaveTextContent("申請者");
  });

  it("次へ進むと現在位置が移る", async () => {
    render(<WizardFixture />);

    await next();

    expect(screen.getByRole("group", { name: "申請内容" })).toBeVisible();
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent("申請内容");
  });

  it("戻ると前の段階へ返る", async () => {
    render(<WizardFixture />);
    await next();

    await previous();

    expect(screen.getByRole("group", { name: "申請者" })).toBeVisible();
  });

  it("最初の段階では戻れない", () => {
    render(<WizardFixture />);

    expect(screen.getByRole("button", { name: "戻る" })).toBeDisabled();
  });

  it("最後の段階では次へではなく送信の操作を置く", async () => {
    render(<WizardFixture />);

    await next();
    await next();

    expect(screen.queryByRole("button", { name: "次へ" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "申請する" })).toBeInTheDocument();
  });

  it("終えられない段階からは進めない", () => {
    render(<WizardFixture steps={[{ ...STEPS[0], blocked: true }, STEPS[1], STEPS[2]]} />);

    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();
  });

  it("終えられない段階に居るあいだは、到達済みの先の段階へも進捗から飛べない", async () => {
    const { rerender } = render(<WizardFixture />);

    await next();
    await previous();
    rerender(<WizardFixture steps={[{ ...STEPS[0], blocked: true }, STEPS[1], STEPS[2]]} />);

    expect(screen.getByRole("button", { name: STEPS[1].title })).toBeDisabled();
  });

  it("終えられない段階からの直行は、押しても現在地を動かさない", async () => {
    const { rerender } = render(<WizardFixture />);

    await next();
    await previous();
    rerender(<WizardFixture steps={[{ ...STEPS[0], blocked: true }, STEPS[1], STEPS[2]]} />);

    await userEvent.click(screen.getByRole("button", { name: STEPS[1].title }));

    expect(screen.getByLabelText("氏名")).toBeVisible();
    expect(screen.getByLabelText("用途")).not.toBeVisible();
  });

  it("離れられなくしたあいだは、前へも進捗からも動けない", async () => {
    const { rerender } = render(<WizardFixture />);

    await next();
    await next();
    rerender(<WizardFixture locked />);

    expect(screen.getByRole("button", { name: "戻る" })).toBeDisabled();
    expect(screen.getByRole("button", { name: STEPS[0].title })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: STEPS[0].title }));

    expect(screen.getByRole("group", { name: "確認" })).toBeVisible();
  });

  it("離れられなくしたあいだは、次へも押せない", () => {
    const { rerender } = render(<WizardFixture />);

    rerender(<WizardFixture locked />);

    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();
  });

  it("離れられなくするのをやめたら、また戻れる", async () => {
    const { rerender } = render(<WizardFixture />);

    await next();
    rerender(<WizardFixture locked />);
    rerender(<WizardFixture />);
    await previous();

    expect(screen.getByRole("group", { name: "申請者" })).toBeVisible();
  });

  it("始める段階が並びの外なら、先頭から始める", () => {
    render(<WizardFixture startIndex={STEPS.length} />);

    expect(screen.getByRole("group", { name: "申請者" })).toBeVisible();
    expect(screen.getAllByRole("listitem").map((item) => item.getAttribute("data-state"))).toEqual([
      "current",
      "upcoming",
      "upcoming",
    ]);
  });

  it("現在地より後ろに段階が足されたら、そこを終えるまで先へ行けず、終えると前に終えた先へ直接行ける", async () => {
    const { rerender } = render(<WizardFixture steps={LONG_STEPS} />);

    await next();
    await next();
    await next();
    await userEvent.click(screen.getByRole("button", { name: "申請内容" }));
    rerender(<WizardFixture steps={withExtra({ blocked: true })} />);

    expect(screen.queryByRole("button", { name: "添付" })).not.toBeInTheDocument();

    await next();

    expect(screen.getByRole("group", { name: "追加" })).toBeVisible();
    expect(screen.getByLabelText("追加の内容")).toBeVisible();
    expect(screen.getByRole("listitem", { current: "step" })).not.toHaveTextContent("完了");
    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "添付" })).not.toBeInTheDocument();

    rerender(<WizardFixture steps={withExtra()} />);
    await next();
    await userEvent.click(screen.getByRole("button", { name: "確認" }));

    expect(screen.getByRole("group", { name: "確認" })).toBeVisible();
  });

  it("現在地より前に段階が足されたら、足された段階へ戻して focus を移し、送信の操作を出さない", async () => {
    const { rerender } = render(<WizardFixture startIndex={3} steps={LONG_STEPS} />);

    expect(screen.getByRole("button", { name: "申請する" })).toBeInTheDocument();

    rerender(<WizardFixture startIndex={3} steps={withExtra()} />);

    expect(screen.getByRole("group", { name: "追加" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "申請する" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((item) => item.getAttribute("data-state"))).toEqual([
      "complete",
      "complete",
      "current",
      "upcoming",
      "upcoming",
    ]);
  });

  it("足された段階が、いま居た段階と同じ位置に入っても focus を移す", async () => {
    const { rerender } = render(<WizardFixture steps={LONG_STEPS} />);

    await next();
    await next();
    rerender(<WizardFixture steps={withExtra()} />);

    expect(screen.getByRole("group", { name: "追加" })).toHaveFocus();
  });

  it("前の段階が外れて位置だけが変わったら、入力中の欄から focus を奪わない", async () => {
    const { rerender } = render(<WizardFixture />);

    await next();
    await userEvent.click(screen.getByRole("textbox", { name: "用途" }));
    rerender(<WizardFixture steps={[STEPS[1], STEPS[2]]} />);

    expect(screen.getByRole("textbox", { name: "用途" })).toHaveFocus();
  });

  it("隠れた画面が戻っただけでは、focus を移さない", async () => {
    const { rerender } = render(<ActivityFixture mode="visible" steps={STEPS} />);

    await next();
    rerender(<ActivityFixture mode="hidden" steps={STEPS} />);
    screen.getByRole("button", { name: "外の操作" }).focus();
    rerender(<ActivityFixture mode="visible" steps={STEPS} />);

    expect(screen.getByRole("group", { name: "申請内容" })).toBeVisible();
    expect(screen.getByRole("button", { name: "外の操作" })).toHaveFocus();
  });

  it("隠れている間に段階が変わっても、最初に見えたときは focus を奪わない", () => {
    const { rerender } = render(
      <ActivityFixture mode="hidden" startIndex={2} steps={LONG_STEPS} />,
    );

    rerender(<ActivityFixture mode="hidden" startIndex={2} steps={withExtra()} />);
    screen.getByRole("button", { name: "外の操作" }).focus();
    rerender(<ActivityFixture mode="visible" startIndex={2} steps={withExtra()} />);

    expect(screen.getByRole("group", { name: "追加" })).toBeVisible();
    expect(screen.getByRole("button", { name: "外の操作" })).toHaveFocus();
  });

  it("終えた段階が外れた後に戻って来たら、もう一度そこを通らせる", async () => {
    const { rerender } = render(<WizardFixture />);

    await next();
    await next();
    rerender(<WizardFixture steps={[STEPS[0], STEPS[2]]} />);

    expect(screen.getByRole("group", { name: "確認" })).toBeVisible();

    rerender(<WizardFixture />);

    expect(screen.getByRole("group", { name: "申請内容" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "申請する" })).not.toBeInTheDocument();
  });

  it("いま居る段階が途中から外れたら、後ろの段階へずれずに先頭から始め直す", async () => {
    const { rerender } = render(<WizardFixture />);

    await next();
    rerender(<WizardFixture steps={[STEPS[0], STEPS[2]]} />);

    expect(screen.getByRole("group", { name: "申請者" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "確認" })).not.toBeInTheDocument();
  });

  it("後ろの段階が外れて残りをすべて終えていても、終えた印は残る", async () => {
    const { rerender } = render(<WizardFixture />);

    await next();
    await next();
    await userEvent.click(screen.getByRole("button", { name: "申請者" }));
    rerender(<WizardFixture steps={[STEPS[0], STEPS[1]]} />);

    expect(screen.getAllByRole("listitem").map((item) => item.getAttribute("data-state"))).toEqual([
      "current",
      "complete",
    ]);
  });

  it("段階が減って現在地が並びの外へ出たら、先頭から始め直す", async () => {
    const { rerender } = render(<WizardFixture />);

    await next();
    await next();
    rerender(<WizardFixture steps={[{ ...STEPS[0], nextLabel: "申請内容へ" }, STEPS[1]]} />);

    expect(screen.getByRole("group", { name: "申請者" })).toBeVisible();
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent("申請者");
    expect(screen.getByRole("button", { name: "申請内容へ" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "申請する" })).not.toBeInTheDocument();
  });

  it("段階が減って先頭から始め直したら、到達済みの印も残らない", async () => {
    const { rerender } = render(<WizardFixture />);

    await next();
    await next();
    rerender(<WizardFixture steps={[STEPS[0], STEPS[1]]} />);

    const [first, second] = screen.getAllByRole("listitem");

    expect(first).toHaveTextContent("現在の段階");
    expect(first).not.toHaveTextContent("完了");
    expect(second).toHaveAttribute("data-state", "upcoming");
    expect(screen.queryByRole("button", { name: "申請内容" })).not.toBeInTheDocument();
  });

  it("段階が減って先頭から始め直したら、戻れない", async () => {
    const { rerender } = render(<WizardFixture />);

    await next();
    await next();
    rerender(<WizardFixture steps={[STEPS[0], STEPS[1]]} />);

    expect(screen.getByRole("button", { name: "戻る" })).toBeDisabled();
  });

  it("段階が減って先頭から始め直したら、次へは 2 つ目の段階へ進む", async () => {
    const { rerender } = render(
      <WizardFixture steps={[...STEPS, { id: "done", title: "完了", content: <p>完了</p> }]} />,
    );

    await next();
    await next();
    await next();
    rerender(<WizardFixture steps={STEPS} />);

    await next();

    expect(screen.getByRole("group", { name: "申請内容" })).toBeVisible();
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent("申請内容");
  });

  it("隠れている段階の入力値も form に残る", async () => {
    render(
      <form data-testid="wizard-host">
        <WizardFixture />
      </form>,
    );
    await next();

    const form = screen.getByTestId("wizard-host");

    expect(new FormData(form instanceof HTMLFormElement ? form : undefined).get("name")).toBe(
      "田中",
    );
  });

  it("段階が変わったら、その段階へ focus を移す", async () => {
    render(<WizardFixture />);

    await next();

    await waitFor(() => expect(screen.getByRole("group", { name: "申請内容" })).toHaveFocus());
  });

  it("最初の表示では focus を奪わない", () => {
    render(<WizardFixture />);

    expect(screen.getByRole("group", { name: "申請者" })).not.toHaveFocus();
  });

  it("操作の文言を呼び出し元が差し替えられる", () => {
    render(
      <WizardForm
        label="利用申請"
        nextLabel="次の項目へ"
        previousLabel="前の項目へ"
        steps={STEPS}
        submit={<Button type="submit">申請する</Button>}
      />,
    );

    expect(screen.getByRole("button", { name: "次の項目へ" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "前の項目へ" })).toBeInTheDocument();
  });

  it("最後の一つ手前で次へを押しても送信しない", async () => {
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <WizardFixture />
      </form>,
    );

    await next();
    await next();

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "申請する" })).toBeInTheDocument();
  });

  it("最後の一つ手前で押した次へのボタンを、送信のボタンとして使い回さない", async () => {
    render(<WizardFixture steps={[STEPS[0], STEPS[2]]} />);
    const pressed = screen.getByRole("button", { name: "次へ" });

    await userEvent.click(pressed);

    expect(screen.getByRole("button", { name: "申請する" })).toBeInTheDocument();
    expect(pressed).not.toBeInTheDocument();
  });

  it("最後の段階より前では、入力欄が 1 つだけでも Enter で送信しない", async () => {
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <WizardFixture steps={[{ ...STEPS[0], blocked: true }, STEPS[2]]} />
      </form>,
    );

    await userEvent.type(screen.getByRole("textbox", { name: "氏名" }), "{Enter}");

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "申請者" })).toBeVisible();
  });

  it("途中の段階の中に送信のボタンがあっても、Enter では送信も移動もしない", async () => {
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    const content = (
      <>
        <input aria-label="氏名" name="name" />
        <button type="submit">下書きを保存</button>
      </>
    );
    render(
      <form onSubmit={onSubmit}>
        <WizardFixture steps={[{ ...STEPS[0], content }, STEPS[2]]} />
      </form>,
    );

    await userEvent.type(screen.getByRole("textbox", { name: "氏名" }), "田中{Enter}");

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "申請者" })).toBeVisible();
    expect(screen.getByRole("button", { name: "次へ" })).toBeEnabled();
  });

  it("最後の段階では、入力欄の Enter で送信できる", async () => {
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <WizardFixture steps={[STEPS[0], STEPS[1]]} />
      </form>,
    );
    await next();

    await userEvent.type(screen.getByRole("textbox", { name: "用途" }), "{Enter}");

    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("送信は呼び出し元が持つ", async () => {
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <WizardFixture />
      </form>,
    );
    await next();
    await next();

    await userEvent.click(screen.getByRole("button", { name: "申請する" }));

    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<WizardFixture />);

    const result = await axe(container, { rules: { "color-contrast": { enabled: false } } });

    expect(result.violations).toEqual([]);
  });
});
