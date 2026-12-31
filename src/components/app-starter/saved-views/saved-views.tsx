"use client";

import type { ChangeEvent, SyntheticEvent } from "react";
import { useCallback, useId, useState } from "react";
import { Button } from "@/components/design-system/action/button/button";
import {
  BUTTON_SIZE,
  BUTTON_VARIANT,
} from "@/components/design-system/action/button/button.definition";
import { Field, FieldLabel } from "@/components/design-system/form/field/field";
import { Input } from "@/components/design-system/form/input/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/design-system/overlay/alert-dialog/alert-dialog";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/design-system/overlay/dialog/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/design-system/overlay/dropdown-menu/dropdown-menu";
import { DROPDOWN_MENU_ITEM_VARIANT } from "@/components/design-system/overlay/dropdown-menu/dropdown-menu.definition";
import { ChevronsUpDownIcon, PencilIcon, PlusIcon, TrashIcon } from "@/components/icon";
import { useRunAfterClose } from "@/components/use-run-after-close";
import { SAVED_VIEWS_DIALOG, type SavedViewsDialog } from "./saved-views.definition";

/** 保存済みの一覧条件 1 件。 */
export type SavedView = {
  /**
   * 条件の識別子。呼び出し元が発行する。
   *
   * @remarks
   * 空にせず、重複させず、消した条件の値も使い回さない。名前の変更と削除の相手をこの値で決めるので、
   * 使い回すと、別の条件を消すことがある。
   */
  id: string;
  /** 利用者が付けた名前。menu と dialog にそのまま出る。 */
  name: string;
};

/** 条件を当てていないことを表す。 */
const NO_VIEW: SavedView = { id: "", name: "" };

/** {@link SavedViews} の props。 */
export type SavedViewsProps = {
  /** 選べる条件。空のときは menu が「保存した条件はありません」を出す。 */
  views: readonly SavedView[];
  /**
   * いま適用している条件の `id`。
   *
   * `views` に一致する項目があるときだけ、名前の変更と削除を選べる。
   *
   * @defaultValue null
   */
  currentViewId?: string | null;
  /** 条件を選んだ。 */
  onSelect: (viewId: string) => void;
  /** いまの条件へ名前を付けて保存する。条件そのものは呼び出し元が持つ。 */
  onCreate: (name: string) => void;
  /** 操作を選んだ時点の条件の名前を変えた。 */
  onRename: (viewId: string, name: string) => void;
  /** 操作を選んだ時点の条件を消した。確認は済んでいる。 */
  onDelete: (viewId: string) => void;
  /**
   * 操作のアクセシブルな名前。条件を当てていないときは trigger の表示にもなる。
   *
   * @defaultValue "保存した条件"
   */
  label?: string;
};

/**
 * 保存した一覧条件を選び直し、名前を変え、消す client island。
 *
 * @remarks
 * menu と dialog の開閉を browser 側で行うため hydration が必要。
 *
 * 条件の中身を持たない。この component が扱うのは `id` と名前だけで、絞り込み・並べ替えの値、
 * 保存先、URL との同期は呼び出し元が所有する。`onCreate` へ渡すのも名前だけであり、いまの条件を
 * どう束ねて保存するかはこの component の外で決まる。
 *
 * 名前の変更と削除は**選んだ時点で選択中の 1 件**が対象になる。項目が一覧に無い間は両方とも選べない。
 * 後から選択が替わっても対象は変わらず、対象が一覧から消えたら入力や確認を閉じる。削除は取り消せない
 * ため `AlertDialog` の確認を挟む。
 *
 * 名前は前後の空白を落として渡す。空白だけの名前は保存できない。
 *
 * @example
 * ```tsx
 * "use client";
 *
 * import { useState } from "react";
 *
 * import { SavedViews } from "@/components/app-starter/saved-views/saved-views";
 *
 * export function ListToolbar() {
 *   const [views, setViews] = useState([{ id: "recent", name: "最近の更新" }]);
 *   const [currentViewId, setCurrentViewId] = useState<string | null>("recent");
 *
 *   return (
 *     <SavedViews
 *       currentViewId={currentViewId}
 *       onCreate={(name) => setViews((current) => [...current, { id: crypto.randomUUID(), name }])}
 *       onDelete={(id) => setViews((current) => current.filter((view) => view.id !== id))}
 *       onRename={(id, name) =>
 *         setViews((current) => current.map((view) => (view.id === id ? { ...view, name } : view)))
 *       }
 *       onSelect={setCurrentViewId}
 *       views={views}
 *     />
 *   );
 * }
 * ```
 *
 * @see Storybook `Container/SavedViews`
 */
export function SavedViews({
  views,
  currentViewId = null,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  label = "保存した条件",
}: SavedViewsProps) {
  const nameInputId = useId();
  const [dialog, setDialog] = useState<SavedViewsDialog>(SAVED_VIEWS_DIALOG.CREATE);
  const [isOpen, setOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [target, setTarget] = useState(NO_VIEW);
  const { choose, runChosen } = useRunAfterClose();

  const currentView = views.find((view) => view.id === currentViewId) ?? NO_VIEW;
  const hasCurrentView = currentView !== NO_VIEW;
  const isDeleting = dialog === SAVED_VIEWS_DIALOG.DELETE;
  const isCreating = dialog === SAVED_VIEWS_DIALOG.CREATE;
  const isNameDialogOpen = isOpen && !isDeleting;

  if (isOpen && !isCreating && !views.some((view) => view.id === target.id)) {
    setOpen(false);
  }

  /** 名前を空にして、保存の入力を開く。 */
  const openCreate = useCallback(() => {
    setDraftName("");
    setDialog(SAVED_VIEWS_DIALOG.CREATE);
    setOpen(true);
  }, []);

  /** 選択中の名前を初期値にして、改名の入力を開く。 */
  const openRename = useCallback(() => {
    setTarget(currentView);
    setDraftName(currentView.name);
    setDialog(SAVED_VIEWS_DIALOG.RENAME);
    setOpen(true);
  }, [currentView]);

  /** 選択中の条件を対象に、削除の確認を開く。 */
  const openDelete = useCallback(() => {
    setTarget(currentView);
    setDialog(SAVED_VIEWS_DIALOG.DELETE);
    setOpen(true);
  }, [currentView]);

  const chooseCreate = useCallback(() => choose(openCreate), [choose, openCreate]);
  const chooseRename = useCallback(() => choose(openRename), [choose, openRename]);
  const chooseDelete = useCallback(() => choose(openDelete), [choose, openDelete]);

  /**
   * 開いている dialog を閉じる。
   *
   * @remarks
   * 開く経路は menu の項目だけなので、`onOpenChange` の要求は常に「閉じる」を意味する。
   */
  const closeDialog = useCallback(() => setOpen(false), []);

  /**
   * 入力中の名前を控える。
   *
   * @param event - 名前の入力欄の `change`。
   */
  const changeDraftName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setDraftName(event.target.value),
    [],
  );

  /**
   * 前後の空白を落とした名前で、保存または改名を行う。空白だけの名前では何もしない。
   *
   * @param event - 名前の form の `submit`。
   */
  const submitName = useCallback(
    (event: SyntheticEvent<HTMLFormElement>) => {
      event.preventDefault();

      const name = draftName.trim();

      // 閉じる動きの間も form は残り、もう一度送信できる。
      if (name === "" || !isNameDialogOpen) {
        return;
      }

      if (isCreating) {
        onCreate(name);
      } else {
        onRename(target.id, name);
      }

      setOpen(false);
    },
    [draftName, isCreating, isNameDialogOpen, onCreate, onRename, target],
  );

  /** 対象の条件を消し、確認を閉じる。 */
  const confirmDelete = useCallback(() => {
    onDelete(target.id);
    setOpen(false);
  }, [onDelete, target]);

  const triggerName = hasCurrentView ? currentView.name : label;
  const nameDialogTitle = isCreating ? "条件を保存" : "条件の名前を変更";
  const nameDialogDescription = isCreating
    ? "いま適用している条件に名前を付けて残します。"
    : "一覧に出す名前を書き換えます。条件そのものは変わりません。";

  return (
    <div data-slot="saved-views">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            data-slot="saved-views-trigger"
            size={BUTTON_SIZE.SMALL}
            type="button"
            variant={BUTTON_VARIANT.OUTLINE}
          >
            {triggerName}
            <ChevronsUpDownIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" onCloseAutoFocus={runChosen}>
          <DropdownMenuLabel>{label}</DropdownMenuLabel>
          {views.length === 0 ? (
            <DropdownMenuItem disabled>保存した条件はありません</DropdownMenuItem>
          ) : (
            <DropdownMenuRadioGroup onValueChange={onSelect} value={currentViewId ?? ""}>
              {views.map((view) => (
                <DropdownMenuRadioItem key={view.id} value={view.id}>
                  {view.name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={chooseCreate}>
            <PlusIcon aria-hidden="true" />
            現在の条件を保存
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!hasCurrentView} onSelect={chooseRename}>
            <PencilIcon aria-hidden="true" />
            名前を変更
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!hasCurrentView}
            onSelect={chooseDelete}
            variant={DROPDOWN_MENU_ITEM_VARIANT.DESTRUCTIVE}
          >
            <TrashIcon aria-hidden="true" />
            削除
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog onOpenChange={closeDialog} open={isNameDialogOpen}>
        <DialogContent>
          <form className="flex min-h-0 flex-col" onSubmit={submitName}>
            <DialogHeader>
              <DialogTitle>{nameDialogTitle}</DialogTitle>
              <DialogDescription>{nameDialogDescription}</DialogDescription>
            </DialogHeader>
            <DialogBody aria-label="保存する内容">
              <Field className="py-4">
                <FieldLabel htmlFor={nameInputId}>名前</FieldLabel>
                <Input id={nameInputId} onChange={changeDraftName} required value={draftName} />
              </Field>
            </DialogBody>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant={BUTTON_VARIANT.OUTLINE}>
                  キャンセル
                </Button>
              </DialogClose>
              <Button disabled={draftName.trim() === ""} type="submit">
                保存
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog onOpenChange={closeDialog} open={isOpen && isDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>条件を削除</AlertDialogTitle>
            <AlertDialogDescription>
              「{target.name}」を削除します。取り消せません。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete}>削除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
