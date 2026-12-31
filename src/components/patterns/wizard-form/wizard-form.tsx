"use client";

import type { ReactNode } from "react";
import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";

import { cn } from "@/components/cn";
import { Button } from "@/components/design-system/action/button/button";
import { BUTTON_VARIANT } from "@/components/design-system/action/button/button.definition";
import { ListItemContent, ListItemTitle } from "@/components/design-system/display/list/list";
import { Stepper, StepperItem } from "@/components/design-system/display/stepper/stepper";
import {
  STEPPER_ORIENTATION,
  STEPPER_STATE,
} from "@/components/design-system/display/stepper/stepper.definition";
import { useLatched } from "@/components/use-latched";

/** 入力の段階 1 つ。 */
export type WizardStep = {
  /** 段階を識別する値。 */
  id: string;
  /** 進捗と見出しに出す段階の名前。 */
  title: string;
  /** この段階で入力する内容。 */
  content: ReactNode;
  /** この段階を終えられないか。次へ進む操作を押せなくする。 */
  blocked?: boolean;
  /**
   * この段階から次へ進む操作の文言。
   *
   * @remarks
   * 省略すると全体の既定を使います。行き先が「次の段階」以上のことを意味する段階でだけ与えます
   * （最後の 1 つ手前が確認へ進む、など）。
   */
  nextLabel?: string;
};

/** 段階の並び。1 件以上を要求する。 */
export type WizardSteps = readonly [WizardStep, ...WizardStep[]];

/** 到達済みの段階へ移る操作。 */
function WizardStepLink({
  disabled,
  id,
  onSelect,
  title,
}: {
  disabled: boolean;
  id: string;
  onSelect: (id: string) => void;
  title: string;
}) {
  const select = useCallback(() => onSelect(id), [id, onSelect]);

  return (
    <button
      className="cursor-pointer underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
      disabled={disabled}
      onClick={select}
      type="button"
    >
      {title}
    </button>
  );
}

/** 段階の行き来の状態。位置ではなく `id` で持つので、段階が足されても別の段階を指さない。 */
type WizardProgress = {
  /** いま居る段階。 */
  readonly currentId: string;
  /** 「次へ」で終えた段階。 */
  readonly passedIds: ReadonlySet<string>;
};

/**
 * 開いたときの行き来の状態を作る。
 *
 * @param steps - 段階の並び
 * @param startIndex - 開いたときに居る段階の位置
 * @returns その段階に居て、手前をすべて終えた状態。位置が並びの外なら、先頭に居る状態
 */
function openProgress(steps: WizardSteps, startIndex: number): WizardProgress {
  const opened = steps[startIndex];

  return opened === undefined
    ? { currentId: steps[0].id, passedIds: new Set() }
    : {
        currentId: opened.id,
        passedIds: new Set(steps.slice(0, startIndex).map((step) => step.id)),
      };
}

/**
 * 先頭から続けて終えた段階を数える。
 *
 * @param steps - 段階の並び
 * @param passedIds - 終えた段階
 * @returns 続けて終えた段階の数。まだ終えていない最初の段階の位置でもある
 */
function countPassed(steps: WizardSteps, passedIds: ReadonlySet<string>): number {
  const index = steps.findIndex((step) => !passedIds.has(step.id));

  return index === -1 ? steps.length : index;
}

/**
 * 行き来の状態を、いまの段階の並びに合わせる。
 *
 * @remarks
 * いま居る段階より前に終えていない段階があれば、その段階へ戻す。居た段階が無くなっていれば、先頭から
 * 始め直す。並びから外れた段階は終えた記録からも落とす。中身が一度捨てられており、同じ `id` で
 * 戻って来ても、入力した値は残っていない。
 *
 * @param progress - いまの行き来の状態
 * @param steps - いまの段階の並び
 * @returns いま居る段階と、並びに合う状態。状態は、合っていれば受け取ったものをそのまま返す
 */
function fitProgress(
  progress: WizardProgress,
  steps: WizardSteps,
): { readonly current: WizardStep; readonly progress: WizardProgress } {
  const index = steps.findIndex((step) => step.id === progress.currentId);
  const kept =
    index === -1 ? [] : steps.map((step) => step.id).filter((id) => progress.passedIds.has(id));
  const passedIds = new Set(kept);
  const current = steps[Math.min(index, countPassed(steps, passedIds))] ?? steps[0];

  const isFit = current.id === progress.currentId && passedIds.size === progress.passedIds.size;

  return { current, progress: isFit ? progress : { currentId: current.id, passedIds } };
}

/** {@link WizardForm} の props。 */
export type WizardFormProps = {
  /** この入力全体のアクセシブルな名前。 */
  label: string;
  /** 段階の定義。並び順がそのまま進む順になる。 */
  steps: WizardSteps;
  /** 最後の段階で「次へ」の代わりに置く操作。送信は呼び出し元が持つ。 */
  submit: ReactNode;
  /**
   * 前の段階へ戻る操作の文言。
   *
   * @defaultValue "戻る"
   */
  previousLabel?: string;
  /**
   * 次の段階へ進む操作の文言。
   *
   * @defaultValue "次へ"
   */
  nextLabel?: string;
  /**
   * 今の段階から離れられなくするか。
   *
   * @remarks
   * 送った内容を変えさせてはならないあいだ（結果が定まらない送信のあと）に使う。前の段階へも、
   * 進捗からも動けなくなる。理由を示すのは呼び出し元の役目。
   *
   * @defaultValue false
   */
  locked?: boolean;
  /**
   * 開いたときに居る段の位置。そこまでの段は、終えたものとして扱う。
   *
   * @remarks
   * 途中の段から開くと、前の段の欄は、そこへ戻るまで DOM に無い。送信には、DOM ではなく呼び出し元が
   * 持つ値を載せる。
   *
   * @defaultValue 0
   */
  startIndex?: number;
  /** 外枠の class。 */
  className?: string;
};

/**
 * 複数段階に分けた入力の枠を提供する client island。
 *
 * @remarks
 * 持つのは**今どの段階に居るかと、その行き来だけ**である。各段階の field、検証規則、送信、途中
 * 保存はいずれも呼び出し元が持つ。進めてよいかは `blocked` として渡す。
 *
 * **まだ到達していない段階は組み立てず、到達した段階は DOM へ残して現在以外を `hidden` で隠す**
 * （理由は `StepPanel`）。
 *
 * 一度でも到達した段階へは進捗から直接行ける。今の段階を終えられない（`blocked`）あいだは先へ
 * 行けず、`locked` のあいだはどちらへも動けない。前へ戻る側は `blocked` では止めない。
 *
 * 段階が変わったら、その段階の領域へ focus を移す（最初の表示では移さない）。進捗の表示は
 * `Stepper` を横に並べて合成する。
 *
 * 最後の段階より前では、入力欄で Enter を押しても form を送信しない。
 *
 * @example
 * ```tsx
 * <WizardForm
 *   label="利用申請"
 *   steps={[
 *     { id: "applicant", title: "申請者", content: <ApplicantFields /> },
 *     { id: "confirm", title: "確認", content: <Confirmation /> },
 *   ]}
 *   submit={<Button type="submit">申請する</Button>}
 * />
 * ```
 *
 * @see Storybook `Form/WizardForm`
 */
export function WizardForm({
  label,
  steps,
  submit,
  previousLabel = "戻る",
  nextLabel = "次へ",
  locked = false,
  startIndex = 0,
  className,
}: WizardFormProps) {
  const [recorded, setRecorded] = useState(() => openProgress(steps, startIndex));
  const { current, progress } = fitProgress(recorded, steps);

  if (progress !== recorded) {
    setRecorded(progress);
  }

  const currentIndex = steps.indexOf(current);
  const passedCount = countPassed(steps, progress.passedIds);
  const previousId = steps[currentIndex - 1]?.id ?? current.id;
  const nextId = steps[currentIndex + 1]?.id ?? current.id;
  const panelId = useId();
  const currentPanelId = `${panelId}-${current.id}`;
  const shownPanelIdRef = useRef(currentPanelId);

  useEffect(() => {
    if (shownPanelIdRef.current === currentPanelId) return;

    shownPanelIdRef.current = currentPanelId;
    document.getElementById(currentPanelId)?.focus();
  }, [currentPanelId]);

  const goPrevious = useCallback(
    () => setRecorded((moved) => ({ ...moved, currentId: previousId })),
    [previousId],
  );

  const goNext = useCallback(
    () =>
      setRecorded((moved) => ({
        currentId: nextId,
        passedIds: new Set(moved.passedIds).add(current.id),
      })),
    [current.id, nextId],
  );

  /**
   * その段へ移れるか。
   *
   * 離れられなくしておらず、到達済みで、いま居る段ではなく、いま居る段を終えられているなら移れる。到達していない段へ
   * 飛べると、呼び出し元が `blocked` で持つ判定を迂回できてしまう。前へ戻る側は
   * 終えられていなくても移れる —— 戻ることは、その段を済ませたと主張しないため。
   *
   * **`index <= passedCount` を緩めると、使う人が見ていない段を飛ばして送信できる。**
   * 段の中身を組み立てるかは `StepPanel` が「一度でも現在地だったか」で決めている。`startIndex` で
   * 途中から開くときだけは、前の段を見せずに終えたものとして扱う。
   */
  const canGoTo = useCallback(
    (index: number) =>
      !locked &&
      index <= passedCount &&
      index !== currentIndex &&
      !(current.blocked === true && index > currentIndex),
    [current.blocked, currentIndex, locked, passedCount],
  );

  // 規則は `canGoTo` が 1 か所で持ち、進捗はそれを消費して押せるかを決める。ここで再検査しない
  // のは、押せない段は disabled か操作自体が無く、この関数へ届かないため。
  const goTo = useCallback(
    (id: string) => setRecorded((moved) => ({ ...moved, currentId: id })),
    [],
  );

  const isLast = currentIndex === steps.length - 1;

  return (
    <div className={cn("flex flex-col gap-6", className)} data-slot="wizard-form">
      {/* form の既定のボタンになる。押せない間、ブラウザは Enter で form を送信しない。 */}
      {isLast ? null : <button disabled hidden type="submit" />}
      <Stepper label={`${label}の進捗`} orientation={STEPPER_ORIENTATION.HORIZONTAL}>
        {steps.map((step, index) => (
          <StepperItem
            key={step.id}
            marker={index + 1}
            passed={index < passedCount}
            state={stepState(index, currentIndex, passedCount)}
          >
            <ListItemContent>
              <ListItemTitle>
                {index <= passedCount && index !== currentIndex ? (
                  <WizardStepLink
                    disabled={!canGoTo(index)}
                    id={step.id}
                    onSelect={goTo}
                    title={step.title}
                  />
                ) : (
                  step.title
                )}
              </ListItemTitle>
            </ListItemContent>
          </StepperItem>
        ))}
      </Stepper>

      {steps.map((step, index) => (
        <StepPanel
          active={index === currentIndex}
          id={`${panelId}-${step.id}`}
          key={step.id}
          title={step.title}
        >
          {step.content}
        </StepPanel>
      ))}

      <div
        className="flex flex-wrap items-center justify-end gap-2"
        data-slot="wizard-form-actions"
      >
        <Button
          disabled={locked || currentIndex === 0}
          onClick={goPrevious}
          type="button"
          variant={BUTTON_VARIANT.OUTLINE}
        >
          {previousLabel}
        </Button>
        {isLast ? (
          <Fragment key="submit">{submit}</Fragment>
        ) : (
          <Button
            disabled={locked || current.blocked}
            // 最後の段階の操作とは別の key を与える。同じ位置の button として reconcile されると React が
            // DOM 要素を使い回し、押した瞬間に type が button から submit へ書き換わる。click の既定動作は
            // handler の後に走るため、進んだうえで form まで送信されてしまう。
            key="next"
            onClick={goNext}
            type="button"
          >
            {current.nextLabel ?? nextLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * 進捗に出す段階の状態。
 *
 * @remarks
 * 通過したことは **`currentIndex` ではなく `passedCount` で見る**。現在地だけで決めると、前へ
 * 戻った時点で通過済みの印が消え、済ませた入力までやり直しに見える。
 *
 * @param index - 状態を求める段階の位置。
 * @param currentIndex - いま居る段階の位置。
 * @param passedCount - 先頭から続けて終えた段階の数。
 * @returns 進捗に出すその段階の状態。
 */
function stepState(index: number, currentIndex: number, passedCount: number) {
  if (index === currentIndex) return STEPPER_STATE.CURRENT;
  if (index < passedCount) return STEPPER_STATE.COMPLETE;

  return STEPPER_STATE.UPCOMING;
}

/**
 * 段階 1 つぶんの領域。
 *
 * @remarks
 * 中身は到達するまで組み立てず、到達した段階は現在地を離れても DOM へ残して `hidden` で隠す。
 * unmount すると、DOM から値を集める form では、その段の入力値が送られない。`display: none` を
 * class で当てるのではなく属性で隠す。
 *
 * focus は移すが輪は描かない（`src/components/README.md` の Focus Indicators）。
 *
 * `legend` は flex の流れから外れて描かれるため `gap` が効かない。段階名と最初の入力が詰まらない
 * よう、`legend` 自身へ下の余白を持たせる。
 */
function StepPanel({
  active,
  children,
  id,
  title,
}: {
  active: boolean;
  children: ReactNode;
  id: string;
  title: string;
}) {
  // 中身を組み立てるかは、到達済みかではなく「一度でも現在地だったか」で決める。
  const reached = useLatched(active);

  return (
    <fieldset
      className="flex min-w-0 flex-col gap-3 outline-hidden"
      data-slot="wizard-form-step"
      hidden={!active}
      id={id}
      tabIndex={-1}
    >
      <legend className="mb-3 font-emphasis text-base">{title}</legend>
      {reached ? children : null}
    </fieldset>
  );
}
