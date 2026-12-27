import { type RefObject, useId, useState } from "react";

import { cn } from "@/components/cn";
import { Button } from "@/components/design-system/action/button/button";
import { Textarea } from "@/components/design-system/form/textarea/textarea";

import { KeyLabel } from "../key-label/key-label";
import { isComposing } from "../page-keys/page-keys";

export type CommentBoxProps = {
  /** 文字を入れる欄。画面のどこからでも移れるように、外から渡す。 */
  readonly fieldRef: RefObject<HTMLTextAreaElement | null>;
  /** 書いてある文。無ければ空文字。 */
  readonly text: string;
  /** 消したコメントを元に戻せるか。 */
  readonly removed: boolean;
  /** 書いた後に、画像が変わっているか。 */
  readonly outdated: boolean;
  /** 最後の変更を、このブラウザーに保存できたか。 */
  readonly saved: boolean;
  /** 1 文字打つたびに、欄の文を渡す。 */
  readonly onWrite: (text: string) => void;
  /** 消す操作をしたときに呼ぶ。 */
  readonly onRemove: () => void;
  /** 元に戻す操作をしたときに呼ぶ。 */
  readonly onRestore: () => void;
};

/**
 * 見ている画像へのコメントを書く欄。
 *
 * @remarks
 * 1 文字のキーは画面の操作に使うので、欄に入るまでは覆いを出し、いまの打鍵が文字になるかどうかを見分けられるようにする。
 */
export function CommentBox({
  fieldRef,
  text,
  removed,
  outdated,
  saved,
  onWrite,
  onRemove,
  onRestore,
}: CommentBoxProps) {
  const [writing, setWriting] = useState(false);
  const id = useId();
  const outdatedId = useId();

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex min-h-8 flex-wrap items-center gap-2 text-sm">
        <label htmlFor={id}>この画像へのコメント</label>
        {writing && saved ? (
          <span className="text-muted-foreground text-xs">
            書いたそばから保存します。改行は Shift+Enter、終わるときは Enter か Esc
          </span>
        ) : null}
        {saved ? null : (
          <span className="text-destructive text-xs" role="alert">
            このブラウザーに保存できません。閉じると消えるので、先に投稿してください。
          </span>
        )}
        {outdated ? (
          <span className="text-warning text-xs" id={outdatedId}>
            前の画像に書いたコメントです。このまま送ると、前の画像へのリンクが付きます。
          </span>
        ) : null}
        <span className="ml-auto flex gap-2" role="status">
          {removed ? (
            <>
              <span className="self-center text-muted-foreground">コメントを消しました。</span>
              <Button onClick={onRestore} size="sm" type="button" variant="outline">
                元に戻す
              </Button>
            </>
          ) : null}
        </span>
        {text === "" ? null : (
          <Button
            aria-keyshortcuts="Delete Backspace"
            onClick={onRemove}
            size="sm"
            type="button"
            variant="outline"
          >
            <KeyLabel label="コメントを消す" shortcut="Del" />
          </Button>
        )}
      </div>
      <div className="relative">
        <Textarea
          aria-describedby={outdated ? outdatedId : undefined}
          className="field-sizing-fixed block h-20 min-h-0 resize-none"
          id={id}
          onBlur={(event) => {
            if (document.activeElement !== event.currentTarget) setWriting(false);
          }}
          onChange={(event) => onWrite(event.target.value)}
          onFocus={(event) => {
            setWriting(true);
            event.currentTarget.setSelectionRange(text.length, text.length);
          }}
          onKeyDown={(event) => {
            if (isComposing(event.nativeEvent) || event.ctrlKey) return;
            if (event.key !== "Escape" && (event.key !== "Enter" || event.shiftKey)) return;
            event.preventDefault();
            event.currentTarget.blur();
          }}
          ref={fieldRef}
          tabIndex={writing ? 0 : -1}
          value={text}
        />
        <button
          aria-keyshortcuts="Space"
          className={cn(
            "absolute inset-0 flex cursor-text items-center justify-center rounded-md border border-input bg-background/40 text-sm backdrop-blur-[1.5px] focus-visible:outline-2 focus-visible:outline-active focus-visible:outline-offset-2",
            writing && "hidden",
          )}
          onClick={() => fieldRef.current?.focus()}
          type="button"
        >
          <span className="rounded-md border border-border bg-background px-3 py-1 shadow-xs">
            <KeyLabel label={text === "" ? "コメントを入力" : "コメントを直す"} shortcut="Space" />
          </span>
        </button>
      </div>
    </div>
  );
}
