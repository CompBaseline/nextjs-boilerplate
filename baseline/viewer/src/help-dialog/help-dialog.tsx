import { Kbd } from "@/components/design-system/display/kbd/kbd";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/design-system/overlay/dialog/dialog";

const GROUPS = [
  {
    title: "画像を見る",
    keys: [
      { keys: ["←"], action: "変更前を出す" },
      { keys: ["→"], action: "変更後を出す" },
      { keys: ["D"], action: "違う所を塗る。もう一度で戻す" },
      { keys: ["↑"], action: "上の画像へ移る" },
      { keys: ["↓"], action: "下の画像へ移る" },
      { keys: ["F"], action: "原寸で見る。もう一度で幅に合わせる" },
      { keys: ["Ctrl", "矢印"], action: "画像を動かす" },
      { keys: ["Shift", "矢印"], action: "画像を動かす（Ctrl と矢印を OS が使うとき）" },
    ],
  },
  {
    title: "コメントと承認",
    keys: [
      { keys: ["Space"], action: "コメントを入力する" },
      { keys: ["Enter"], action: "コメントの欄に居るときは、欄から出る" },
      { keys: ["Esc"], action: "コメントの欄から出る" },
      { keys: ["Shift", "Enter"], action: "コメントの欄で改行する" },
      { keys: ["Del"], action: "コメントを消す" },
      { keys: ["Enter"], action: "画像を承認して次へ移る。承認済みなら外す" },
    ],
  },
  {
    title: "全体",
    keys: [
      { keys: ["Ctrl", "Enter"], action: "全て投稿する（確認が出る）" },
      { keys: ["Ctrl", "F"], action: "別の PR を開く" },
      { keys: ["H"], action: "このヘルプを出す" },
    ],
  },
] as const;

export type HelpDialogProps = {
  /** 出しているか。 */
  readonly open: boolean;
  /** 閉じる操作をしたときに呼ぶ。 */
  readonly onOpenChange: (open: boolean) => void;
};

/** この画面で効くキーの一覧。 */
export function HelpDialog({ open, onOpenChange }: HelpDialogProps) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>ヘルプ</DialogTitle>
        </DialogHeader>
        {GROUPS.map(({ title, keys }) => (
          <section className="flex flex-col gap-1" key={title}>
            <h3 className="font-semibold text-sm">{title}</h3>
            <dl className="grid grid-cols-[8rem_1fr] items-center gap-y-1 text-sm">
              {keys.map((item) => (
                <div className="contents" key={item.action}>
                  <dt className="flex items-center gap-1">
                    {item.keys.map((name) => (
                      <Kbd key={name}>{name}</Kbd>
                    ))}
                  </dt>
                  <dd>{item.action}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  );
}
