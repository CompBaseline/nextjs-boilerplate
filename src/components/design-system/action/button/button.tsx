import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps, Ref } from "react";

import { cn } from "@/components/cn";
import { Spinner } from "@/components/design-system/status/spinner/spinner";
import {
  BUTTON_SIZE,
  BUTTON_VARIANT,
  type ButtonSize,
  type ButtonVariant,
} from "./button.definition";
import { holdPress } from "./hold-press";

/**
 * ボタンの見た目を `variant` と `size` から組み立てる class 名生成器。
 *
 * @remarks
 * {@link Button} を render できない場所で、ボタンと同じ見た目だけを借りるために公開している。
 * 通常は {@link Button} を使い、リンクをボタンの見た目にする場合も `asChild` を使う。
 *
 * @example
 * ```tsx
 * <a className={buttonVariants({ variant: BUTTON_VARIANT.OUTLINE })} href="/help">ヘルプ</a>
 * ```
 *
 * @see Storybook `Action/Button`
 */
export const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-md font-emphasis tracking-wide transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-active focus-visible:shadow-glow-primary disabled:pointer-events-none disabled:cursor-default disabled:opacity-50 aria-disabled:cursor-default",
  {
    variants: {
      variant: {
        [BUTTON_VARIANT.DEFAULT]:
          "bg-primary text-primary-foreground shadow-glow-primary hover:bg-primary/85 active:bg-primary/70 aria-disabled:not-focus-visible:shadow-none aria-disabled:text-[color-mix(in_srgb,var(--color-primary-foreground)_50%,var(--color-background))] aria-disabled:bg-primary/50 aria-disabled:hover:bg-primary/50 aria-disabled:active:bg-primary/50",
        [BUTTON_VARIANT.OUTLINE]:
          "border border-border bg-background text-foreground hover:bg-foreground hover:text-background active:bg-foreground/80 aria-disabled:border-border/50 aria-disabled:text-foreground/50 aria-disabled:hover:bg-background aria-disabled:hover:text-foreground/50 aria-disabled:active:bg-background",
        [BUTTON_VARIANT.GHOST]:
          "bg-transparent text-foreground hover:bg-foreground hover:text-background active:bg-foreground/80 aria-disabled:text-foreground/50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-foreground/50 aria-disabled:active:bg-transparent",
        // hover / active の差を他の variant より大きく取り、自分の色で hover / focus-visible にだけ
        // 光らせる（`src/components/README.md#glow`）
        [BUTTON_VARIANT.DESTRUCTIVE]:
          "bg-destructive text-destructive-foreground hover:bg-destructive/75 hover:shadow-glow-destructive focus-visible:shadow-glow-destructive active:bg-destructive/60 aria-disabled:bg-destructive/50 aria-disabled:hover:bg-destructive/50 aria-disabled:hover:shadow-none aria-disabled:active:bg-destructive/50",
      },
      size: {
        [BUTTON_SIZE.DEFAULT]: "h-10 px-4 py-2",
        [BUTTON_SIZE.SMALL]: "h-8 px-3 text-sm",
        [BUTTON_SIZE.LARGE]: "h-11 px-6",
      },
    },
    defaultVariants: {
      variant: BUTTON_VARIANT.DEFAULT,
      size: BUTTON_SIZE.DEFAULT,
    },
  },
);

/**
 * {@link Button} の props。
 *
 * @remarks
 * 通常時は native の {@link HTMLButtonElement} として振る舞う。フォーム内で送信しない
 * 操作には、意図しない submit を避けるため `type="button"` を明示する。
 *
 * `asChild` を指定したときは、単一の React 要素を子に渡す。子要素へ class 名・
 * event handler・アクセシビリティ属性を合成するため、文字列、複数要素、Fragment は渡せない。
 * リンクをボタンと同じ見た目にする用途には `asChild` と単一の link 要素を組み合わせる。
 * アプリ内の遷移には `next/link` の `Link`、外部 URL には native の `a` を使う。
 */
export type ButtonProps = ComponentProps<"button"> &
  Omit<VariantProps<typeof buttonVariants>, "size" | "variant"> & {
    /**
     * 操作の優先度を表す見た目。
     *
     * - `default`: 画面の主要操作
     * - `outline`: 主要操作に並ぶ副次操作
     * - `ghost`: 表示の主張を抑える補助操作
     * - `destructive`: 取り消せない結果を伴う操作
     */
    variant?: ButtonVariant;
    /**
     * ボタンの大きさ。
     *
     * - `sm`: 表や密度の高い領域
     * - `default`: 通常の画面操作
     * - `lg`: 単独で目立たせる主要操作
     */
    size?: ButtonSize;
    /**
     * 送信などの処理を待っているか。
     *
     * @remarks
     * **文言はそのままの場所に残し、その上へ回転する印を重ねます。**文言を「送信しています…」の
     * ように差し替えると幅が動き、脇に貼り付いた要素や下端に固定した帯では周りの位置まで動きます。
     * 印を文言の隣へ足す形でも同じだけ幅が伸びます。重ねれば、待っているあいだも器の大きさが
     * 変わりません。
     *
     * 待っているあいだは、押しても何も起きません。もう一度押せると、受け付けられたのかどうかが
     * 利用者から判りません。focus は残します。
     *
     * 文言は視覚から外れると、その文言から組み立てていた名前も消えます。待っていることは
     * `pendingLabel` が操作自身の名前として伝えます。
     *
     * `asChild` とは併せられません。合成先の要素の中身をこの component が組み替えられないためです。
     *
     * @defaultValue `false`
     */
    pending?: boolean;
    /**
     * 待っているあいだのアクセシブルな名前。
     *
     * @remarks
     * `pending` を使う場合は、元の文言が非表示になるので待機中の名前も指定します。
     */
    pendingLabel?: string;
    /**
     * 子要素へボタンの見た目と props を合成するか。
     *
     * @defaultValue `false`
     */
    asChild?: boolean;
  };

/**
 * 一貫した操作状態と focus-visible 表現を提供する基礎ボタン。
 *
 * @remarks
 * `variant` の使い分けは {@link ButtonProps} の `variant` が持つ。画面固有の配色を直接指定せず、
 * variant の追加または design token の見直しで扱う。
 *
 * 使えないことは native `disabled` 属性で、待っているあいだは `pending` か `aria-disabled` で示す。
 * `aria-disabled` が真のあいだは focus を受けたまま、押しても何も起きない。`asChild` でリンクを使う場合、
 * HTML の link には `disabled` が存在しないため、遷移禁止の状態を表す別の UI を選ぶ。
 *
 * @example
 * ```tsx
 * import Link from "next/link";
 *
 * <Button type="submit">保存する</Button>
 *
 * <Button asChild variant={BUTTON_VARIANT.OUTLINE}>
 *   <Link href="/settings">設定へ進む</Link>
 * </Button>
 * ```
 *
 * @see Storybook `Action/Button`
 */
export function Button({
  className,
  variant,
  size,
  asChild = false,
  pending = false,
  pendingLabel,
  children,
  disabled,
  ref,
  ...props
}: ButtonProps) {
  if (asChild) {
    return (
      <Slot.Root
        className={cn(buttonVariants({ variant, size, className }))}
        {...{ disabled, ref, ...props }}
      >
        {children}
      </Slot.Root>
    );
  }

  const inert = pending || isTrue(props["aria-disabled"]);

  return (
    <button
      className={cn(buttonVariants({ variant, size, className }), pending && "relative")}
      disabled={disabled}
      {...props}
      {...(pending ? { "aria-busy": true, "aria-label": pendingLabel ?? props["aria-label"] } : {})}
      aria-disabled={inert || undefined}
      ref={inert ? (button: HTMLButtonElement) => holdPressWith(button, ref) : ref}
    >
      {pending ? (
        <>
          {/* 文言は場所を取ったまま見えなくする。取り除くと幅が縮む。 */}
          <span
            className={cn(
              "inline-flex items-center gap-2",
              pendingLabel === undefined ? "opacity-0" : "invisible",
            )}
          >
            {children}
          </span>
          <span className="absolute inset-0 inline-flex items-center justify-center">
            <Spinner />
          </span>
        </>
      ) : (
        children
      )}
    </button>
  );
}

/**
 * `aria-disabled` の値が真を表すか。
 *
 * @param value - 渡された属性の値。
 * @returns 真偽値の `true` と文字列の `"true"` のとき `true`。
 */
function isTrue(value: ButtonProps["aria-disabled"]): boolean {
  return value === true || value === "true";
}

/**
 * 呼び出し側の ref を保ったまま、待つ間の押下を止める。
 *
 * @param button - 付いたボタン。
 * @param ref - 呼び出し側が渡した ref。
 * @returns ref が外れたときに、待ちの終わりを伝え、呼び出し側の ref を後始末する関数。
 */
function holdPressWith(button: HTMLButtonElement, ref: Ref<HTMLButtonElement> | undefined) {
  const release = holdPress(button);
  const cleanup = typeof ref === "function" ? ref(button) : undefined;

  if (typeof ref === "object" && ref !== null) {
    ref.current = button;
  }

  return () => {
    release();

    if (typeof cleanup === "function") {
      cleanup();
    } else if (typeof ref === "function") {
      ref(null);
    } else if (typeof ref === "object" && ref !== null) {
      ref.current = null;
    }
  };
}
