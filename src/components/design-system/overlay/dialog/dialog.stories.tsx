import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useId } from "react";
import { expect, userEvent, within } from "storybook/test";
import { SAMPLE_ITEM_URLS } from "~catalog/lib/sample-asset";
import { Button } from "../../action/button/button";
import { MediaImage } from "../../display/media-image/media-image";
import { MEDIA_IMAGE_ASPECT_RATIO } from "../../display/media-image/media-image.definition";
import { Input } from "../../form/input/input";
import { Label } from "../../form/label/label";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog";

function DetailDialog({ defaultOpen = false }: { defaultOpen?: boolean }) {
  return (
    <Dialog defaultOpen={defaultOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">詳細を見る</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>表示条件</DialogTitle>
          <DialogDescription>
            条件を満たす項目だけを一覧に表示します。条件は保存されません。
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">閉じる</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog() {
  const nameId = useId();

  return (
    <Dialog defaultOpen>
      <DialogTrigger asChild>
        <Button variant="outline">名称を編集</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>名称の編集</DialogTitle>
          <DialogDescription>保存すると一覧の表示名が変わります。</DialogDescription>
        </DialogHeader>
        <DialogBody aria-label="編集する項目" className="flex flex-col gap-2">
          <Label htmlFor={nameId}>名称</Label>
          <Input defaultValue="標準プラン" id={nameId} name="name" />
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">キャンセル</Button>
          </DialogClose>
          <Button type="submit">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DescriptionlessDialog() {
  return (
    <Dialog defaultOpen>
      <DialogTrigger asChild>
        <Button variant="outline">画像を見る</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>画像の拡大表示</DialogTitle>
        </DialogHeader>
        <MediaImage
          alt="サンプルの絵"
          aspectRatio={MEDIA_IMAGE_ASPECT_RATIO.SQUARE}
          sizes="28rem"
          src={SAMPLE_ITEM_URLS[0]}
        />
      </DialogContent>
    </Dialog>
  );
}

function CustomCloseDialog() {
  return (
    <Dialog defaultOpen>
      <DialogTrigger asChild>
        <Button variant="outline">確認する</Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>入力内容の確認</DialogTitle>
          <DialogDescription>内容を確認してから閉じてください。</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button>確認した</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 要素の上下が、範囲に収まっているか。
 *
 * @param inner - 見る要素
 * @param outer - 範囲の上端と下端
 * @returns 収まっていれば true。1px 未満の端数は許す
 */
function isInside(inner: Element, outer: { top: number; bottom: number }) {
  const { bottom, top } = inner.getBoundingClientRect();

  return top > outer.top - 1 && bottom < outer.bottom + 1;
}

const PROFILE_FIELDS = ["表示名", "部署", "役職", "連絡先", "備考"];

/** 低い画面には収まらない数の入力欄を持つ dialog。 */
function LongEditDialog() {
  const idPrefix = useId();

  return (
    <Dialog defaultOpen>
      <DialogTrigger asChild>
        <Button variant="outline">項目を編集</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>項目の編集</DialogTitle>
          <DialogDescription>保存すると一覧の表示が変わります。</DialogDescription>
        </DialogHeader>
        <DialogBody aria-label="編集する項目" className="flex flex-col gap-4">
          {PROFILE_FIELDS.map((field) => (
            <div className="flex flex-col gap-2" key={field}>
              <Label htmlFor={`${idPrefix}${field}`}>{field}</Label>
              <Input id={`${idPrefix}${field}`} name={field} />
            </div>
          ))}
        </DialogBody>
        <DialogFooter>
          <Button type="submit">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const meta = {
  title: "Overlay/Dialog",
  component: Dialog,
  parameters: {
    docs: { story: { inline: false, iframeHeight: 420 } },
    layout: "centered",
  },
} satisfies Meta<typeof Dialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** trigger を操作して開く基本構成。 */
export const Default: Story = { render: () => <DetailDialog /> };

/** 開いた状態の title・説明・footer の構成。 */
export const Open: Story = { render: () => <DetailDialog defaultOpen /> };

/** 通常の編集操作に使う場合。入力は native form へ委ねる。 */
export const WithFormControls: Story = { render: () => <EditDialog /> };

/** 説明が不要な場合。`aria-describedby={undefined}` を明示する。 */
export const WithoutDescription: Story = { render: () => <DescriptionlessDialog /> };

/** 右上の閉じる操作を置かず、footer の操作だけで閉じる場合。 */
export const WithoutCloseButton: Story = { render: () => <CustomCloseDialog /> };

/** 高さの足りない画面で、中身を下端まで送った状態。title・閉じる操作・footer は動かない。 */
export const ShortScreen: Story = {
  globals: { viewport: { value: "short", isRotated: false } },
  parameters: {
    viewport: {
      options: {
        short: { name: "低い画面", styles: { height: "320px", width: "568px" }, type: "mobile" },
      },
    },
  },
  render: () => <LongEditDialog />,
  play: async () => {
    const surface = await within(document.body).findByRole("dialog");
    await Promise.allSettled(surface.getAnimations().map(({ finished }) => finished));
    const dialog = within(surface);
    const screenBox = { bottom: window.innerHeight, top: 0 };
    const last = dialog.getByRole("textbox", { name: "備考" });
    const fixed = [
      dialog.getByRole("heading", { name: "項目の編集" }),
      dialog.getByRole("button", { name: "閉じる" }),
      dialog.getByRole("button", { name: "保存" }),
    ];
    /**
     * 動かないはずの部品の、上端の位置を測る。
     *
     * @returns 部品ごとの位置
     */
    const tops = () => fixed.map((element) => element.getBoundingClientRect().top);
    const opened = tops();
    await expect(isInside(surface, screenBox)).toBe(true);
    await expect(last.getBoundingClientRect().top).toBeGreaterThan(window.innerHeight);

    await expect(dialog.getByRole("textbox", { name: "表示名" })).toHaveFocus();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    await expect(last).toHaveFocus();

    const body = surface.querySelector('[data-slot="dialog-body"]');
    await expect(body !== null && isInside(last, body.getBoundingClientRect())).toBe(true);
    await expect(isInside(surface, screenBox)).toBe(true);
    await expect(tops()).toEqual(opened);
  },
};
