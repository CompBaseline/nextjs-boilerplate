"use client";

import type { ComponentProps, KeyboardEvent } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/app-starter/attachment/attachment";
import { ATTACHMENT_STATE } from "@/components/app-starter/attachment/attachment.definition";
import { cn } from "@/components/cn";
import { Spinner } from "@/components/design-system/status/spinner/spinner";
import { ArrowDownIcon, ArrowUpIcon, RefreshIcon, RotateIcon, XIcon } from "@/components/icon";
import { isUnfocused, usePersonalFocus } from "@/components/personal-layer";

import type { UploadPreviewItem, UploadPreviewOrientation } from "./upload-preview.definition";
import { UPLOAD_PREVIEW_ORIENTATION } from "./upload-preview.definition";

type ItemHandler = (id: string) => void;

/**
 * 再試行した件について読み上げる一文を選ぶ。
 *
 * @param item - 再試行した件。
 * @returns 読み上げる一文。伝える進み具合が無ければ空文字。
 */
function retryStatusOf({ name, state }: UploadPreviewItem): string {
  switch (state) {
    case ATTACHMENT_STATE.UPLOADING:
    case ATTACHMENT_STATE.PROCESSING:
      return `${name} を再送信しています`;
    case ATTACHMENT_STATE.DONE:
      return `${name} を送信しました`;
    case ATTACHMENT_STATE.ERROR:
      return `${name} を送信できませんでした`;
    default:
      return "";
  }
}

/**
 * Enter を押し続けたときの繰り返しでは押させない。再試行から focus が移ってきたときに、まだ離して
 * いない Enter が、送り終えた件を取り消すためである。
 *
 * @param event - 取り消しの button の keydown。
 */
function ignoreHeldEnter(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
}

/**
 * 1 件ぶんの表示。表示用 URL の生涯と、操作の束ねをここで持つ。
 */
function UploadPreviewRow({
  item,
  pending,
  onRemove,
  onRetry,
  onReplace,
  onMoveUp,
  onMoveDown,
  atStart,
  atEnd,
}: {
  /** 表示する 1 件。 */
  item: UploadPreviewItem;
  /** 送信中か。すべての操作を止める。 */
  pending: boolean;
  /** 取り消しの操作。省略すると button を出さない。 */
  onRemove?: ItemHandler;
  /** 再試行の操作。省略すると button を出さない。 */
  onRetry?: ItemHandler;
  /** 差し替えの操作。省略すると button を出さない。 */
  onReplace?: ItemHandler;
  /** 1 つ前へ動かす操作。省略すると button を出さない。 */
  onMoveUp?: ItemHandler;
  /** 1 つ後ろへ動かす操作。省略すると button を出さない。 */
  onMoveDown?: ItemHandler;
  /** 一覧の先頭か。前へ動かす操作を止める。 */
  atStart: boolean;
  /** 一覧の末尾か。後ろへ動かす操作を止める。 */
  atEnd: boolean;
}) {
  const { preview } = item;
  const [objectUrl, setObjectUrl] = useState<string>();

  useEffect(() => {
    if (preview === undefined || typeof preview === "string") return;
    const url = URL.createObjectURL(preview);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 資源の生成を伴う同期のため
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      setObjectUrl(undefined);
    };
  }, [preview]);

  const inFlight =
    item.state === ATTACHMENT_STATE.UPLOADING || item.state === ATTACHMENT_STATE.PROCESSING;
  const [retried, setRetried] = useState(false);
  const resending = retried && inFlight;
  const retryShown = onRetry !== undefined && (item.state === ATTACHMENT_STATE.ERROR || resending);
  const rowRef = useRef<HTMLLIElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const retryHeldFocus = useRef(false);
  const { runWhenShown, readFocused } = usePersonalFocus();
  const previewUrl = typeof preview === "string" ? preview : objectUrl;
  const media =
    previewUrl === undefined ? null : (
      <AttachmentMedia>
        {/* biome-ignore lint/performance/noImgElement: 選択直後の File は、この行で生成・破棄する object URL で表示する。 */}
        <img alt="" className="size-full object-cover" src={previewUrl} />
      </AttachmentMedia>
    );

  /** この件の取り消しを呼び出し元へ伝える。 */
  const remove = useCallback(() => onRemove?.(item.id), [item.id, onRemove]);
  /** この件の再試行を呼び出し元へ伝える。 */
  const retry = useCallback(() => {
    setRetried(true);
    onRetry?.(item.id);
  }, [item.id, onRetry]);
  /** この件の差し替えを呼び出し元へ伝える。 */
  const replace = useCallback(() => onReplace?.(item.id), [item.id, onReplace]);
  /** この件を 1 つ前へ動かすことを呼び出し元へ伝える。 */
  const moveUp = useCallback(() => onMoveUp?.(item.id), [item.id, onMoveUp]);
  /** この件を 1 つ後ろへ動かすことを呼び出し元へ伝える。 */
  const moveDown = useCallback(() => onMoveDown?.(item.id), [item.id, onMoveDown]);

  /** 再試行の button が外れる直前に、focus がそこにあったかを残す。 */
  const watchRetryFocus = useCallback(
    (button: HTMLButtonElement) => () => {
      retryHeldFocus.current = readFocused() === button;
    },
    [readFocused],
  );

  useLayoutEffect(() => {
    if (retryShown || !retryHeldFocus.current) return;

    retryHeldFocus.current = false;

    runWhenShown((isDelayed) => {
      if (isDelayed && !isUnfocused(document.activeElement)) return;

      const remover = removeRef.current;
      const target = remover === null || remover.disabled ? rowRef.current : remover;
      target?.focus();
    });
  }, [retryShown, runWhenShown]);

  return (
    <li
      className="rounded-md focus-visible:outline-2 focus-visible:outline-active focus-visible:outline-offset-2"
      ref={rowRef}
      tabIndex={-1}
    >
      <Attachment state={item.state}>
        {media}
        <AttachmentContent>
          <AttachmentTitle>{item.name}</AttachmentTitle>
          {item.description === undefined ? null : (
            <AttachmentDescription>{item.description}</AttachmentDescription>
          )}
        </AttachmentContent>
        <AttachmentActions>
          {inFlight && !resending ? <Spinner className="size-4" /> : null}
          {onMoveUp === undefined ? null : (
            <AttachmentAction
              aria-label={`${item.name} を前へ移動する`}
              disabled={pending || atStart}
              onClick={moveUp}
              type="button"
            >
              <ArrowUpIcon aria-hidden="true" />
            </AttachmentAction>
          )}
          {onMoveDown === undefined ? null : (
            <AttachmentAction
              aria-label={`${item.name} を後ろへ移動する`}
              disabled={pending || atEnd}
              onClick={moveDown}
              type="button"
            >
              <ArrowDownIcon aria-hidden="true" />
            </AttachmentAction>
          )}
          {retryShown ? (
            <AttachmentAction
              aria-label={`${item.name} を再試行する`}
              disabled={pending}
              onClick={retry}
              pending={resending}
              ref={watchRetryFocus}
              type="button"
            >
              <RotateIcon aria-hidden="true" />
            </AttachmentAction>
          ) : null}
          {onReplace === undefined ? null : (
            <AttachmentAction
              aria-label={`${item.name} を差し替える`}
              disabled={pending}
              onClick={replace}
              type="button"
            >
              <RefreshIcon aria-hidden="true" />
            </AttachmentAction>
          )}
          {onRemove === undefined ? null : (
            <AttachmentAction
              aria-label={`${item.name} を取り消す`}
              disabled={pending}
              onClick={remove}
              onKeyDown={ignoreHeldEnter}
              ref={removeRef}
              type="button"
            >
              <XIcon aria-hidden="true" />
            </AttachmentAction>
          )}
        </AttachmentActions>
      </Attachment>
      {onRetry === undefined ? null : (
        <p className="sr-only" role="status">
          {retried ? retryStatusOf(item) : ""}
        </p>
      )}
    </li>
  );
}

/**
 * 選択中のファイルを一覧で確認し、差し替え・取り消し・再試行を行う client island。
 *
 * @remarks
 * ファイルを選ぶ受け口は `FileUpload`、1 件の見た目は `Attachment` の責務である。この
 * component が持つのは**選択したものの束ね方と、件ごとの操作の置き方**だけで、送信経路・
 * 保存先・業務上の意味は持たない。操作は callback で呼び出し元へ返す。
 *
 * 一覧の内容は `items` として受け取り、この component は保持しない。取り消しや再試行の結果を
 * 反映するのは呼び出し元である。
 *
 * `preview` に `File` を渡した場合、**表示用 URL の生成と破棄をこの component が引き受ける**。
 * 破棄しないと選択をやり直すたびに解放されない参照が積み上がるため、ここが唯一の持ち主になる。
 * これが client island である理由でもある。
 *
 * 渡さなかった操作の button は描画しない。`pending` の間はすべての操作を止めるが、一覧の表示は
 * 残す。送信中に何を送っているのかが判らなくなるためである。
 *
 * 再試行の button は、`state` が `error` の件にだけ現れる。
 *
 * 押した後は、`state` が `uploading` / `processing` の間も同じ button を残し、その中に spinner を
 * 出す。初めて送っている件には button を出さず、spinner だけを出す。**spinner が終わるのは `state`
 * によってであり、button が押されたことによってではない。** 再送信がいつ終わるかを知っているのは
 * 呼び出し元だけなので、押下を起点にすると終われない。呼び出し元は再試行を受けたら `state` を
 * `uploading` にし、結果が出たら `done` か `error` へ移す。
 *
 * `state` は見た目を変えるだけで支援技術へ伝わらない。進行中や失敗は `description` の文言でも
 * 示す。spinner も装飾として置くため、読み上げは `description` が担う。再試行した件だけは、
 * この component も進み具合を読み上げる。
 *
 * native `ul` 属性（`children` を除く）は `ul` へそのまま渡る。
 *
 * @example
 * ```tsx
 * <UploadPreview
 *   items={[{ id: "1", name: "cover.png", description: "1.2 MB", preview: file }]}
 *   onRemove={remove}
 * />
 * ```
 *
 * @see Storybook `Display/UploadPreview`
 */
export function UploadPreview({
  items,
  pending = false,
  onRemove,
  onRetry,
  onReplace,
  onMoveUp,
  onMoveDown,
  orientation = UPLOAD_PREVIEW_ORIENTATION.LIST,
  label = "選択中のファイル",
  className,
  ...props
}: Omit<ComponentProps<"ul">, "children"> & {
  /** 表示する選択中のファイル。並び順はそのまま使う。 */
  items: readonly UploadPreviewItem[];
  /**
   * 並べ方。値は {@link UPLOAD_PREVIEW_ORIENTATION}。
   *
   * @defaultValue UPLOAD_PREVIEW_ORIENTATION.LIST
   */
  orientation?: UploadPreviewOrientation;
  /**
   * 送信中か。すべての操作を止める。
   *
   * @defaultValue false
   */
  pending?: boolean;
  /** 取り消しの操作を受け取る。省略すると button を出さない。 */
  onRemove?: ItemHandler;
  /** 再試行の操作を受け取る。省略すると button を出さない。 */
  onRetry?: ItemHandler;
  /**
   * 差し替えの操作を受け取る。ファイルを選び直す導線は呼び出し元が `FileUpload` で用意する。
   * 省略すると button を出さない。
   */
  onReplace?: ItemHandler;
  /** 1 つ前へ動かす操作を受け取る。省略すると button を出さない。 */
  onMoveUp?: ItemHandler;
  /** 1 つ後ろへ動かす操作を受け取る。省略すると button を出さない。 */
  onMoveDown?: ItemHandler;
  /**
   * 一覧のアクセシブルな名前。
   *
   * @defaultValue "選択中のファイル"
   */
  label?: string;
}) {
  if (items.length === 0) {
    return null;
  }

  return (
    <ul
      aria-label={label}
      className={cn(
        orientation === UPLOAD_PREVIEW_ORIENTATION.ROW ? "flex flex-wrap gap-3" : "grid gap-2",
        className,
      )}
      data-slot="upload-preview"
      {...props}
    >
      {items.map((item, index) => (
        <UploadPreviewRow
          atEnd={index === items.length - 1}
          atStart={index === 0}
          item={item}
          key={item.id}
          onMoveDown={onMoveDown}
          onMoveUp={onMoveUp}
          onRemove={onRemove}
          onReplace={onReplace}
          onRetry={onRetry}
          pending={pending}
        />
      ))}
    </ul>
  );
}
