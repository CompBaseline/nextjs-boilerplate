import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useCallback, useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { ATTACHMENT_STATE } from "@/components/app-starter/attachment/attachment.definition";
import { FileUpload } from "@/components/app-starter/file-upload/file-upload";
import { SAMPLE_DOCUMENT_URL } from "~catalog/lib/sample-asset";
import { UploadPreview } from "./upload-preview";
import type { UploadPreviewItem } from "./upload-preview.definition";

const meta = {
  title: "Display/UploadPreview",
  component: UploadPreview,
  parameters: { layout: "centered" },
} satisfies Meta<typeof UploadPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

const ITEMS: UploadPreviewItem[] = [
  { description: "1.2 MB", id: "1", name: "cover.png" },
  { description: "0.9 MB", id: "2", name: "diagram.png" },
];

/** 選択中のファイルと、件ごとの取り消し。 */
export const Default: Story = {
  args: { items: ITEMS, onRemove: () => {} },
};

/** 差し替え・再試行も渡した場合。渡した操作の button だけが並ぶ。 */
export const AllActions: Story = {
  args: { items: ITEMS, onRemove: () => {}, onReplace: () => {}, onRetry: () => {} },
};

/** 操作を渡さない場合。確認だけの一覧になる。 */
export const ReadOnly: Story = { args: { items: ITEMS } };

/** 横の束。件数が増えても縦を取らない。 */
export const Row: Story = {
  args: {
    items: [
      {
        description: "1.2 MB",
        id: "1",
        name: "cover.png",
        preview: SAMPLE_DOCUMENT_URL,
      },
      {
        description: "0.9 MB",
        id: "2",
        name: "diagram-of-the-whole-system.png",
        preview: SAMPLE_DOCUMENT_URL,
      },
      { description: "0.4 MB", id: "3", name: "notes.png" },
    ],
    onMoveDown: () => {},
    onMoveUp: () => {},
    onRemove: () => {},
    orientation: "row",
  },
};

/** 並び順が意味を持つ場面。端の項目は、その先へ動かす操作を押せない。 */
export const Reorderable: Story = {
  args: { items: ITEMS, onMoveDown: () => {}, onMoveUp: () => {}, onRemove: () => {} },
};

/**
 * `state` 5 種。進行状況は `state` と文言の両方で示す。`state` だけでは支援技術へ伝わらない。
 * `uploading` / `processing` では再試行の button を出さず、spinner を出す。
 */
export const States: Story = {
  args: {
    items: [
      {
        description: "まだ送信していません",
        id: "1",
        name: "idle.png",
        state: ATTACHMENT_STATE.IDLE,
      },
      {
        description: "送信中です",
        id: "2",
        name: "uploading.png",
        state: ATTACHMENT_STATE.UPLOADING,
      },
      {
        description: "処理しています",
        id: "3",
        name: "processing.png",
        state: ATTACHMENT_STATE.PROCESSING,
      },
      { description: "送信しました", id: "4", name: "done.png", state: ATTACHMENT_STATE.DONE },
      {
        description: "送信に失敗しました",
        id: "5",
        name: "failed.png",
        state: ATTACHMENT_STATE.ERROR,
      },
    ],
    onRemove: () => {},
    onRetry: () => {},
  },
};

/**
 * 画像と、画像でないファイルが混ざる場合。`preview` を渡した行だけが縮小表示を持ち、渡さない
 * 行は名前と説明だけになる。ファイルの種類からアイコンを決めることはしない。
 */
export const MixedPreview: Story = {
  args: {
    items: [
      {
        description: "1.2 MB",
        id: "1",
        name: "cover.png",
        preview: SAMPLE_DOCUMENT_URL,
      },
      { description: "0.4 MB", id: "2", name: "handbook.pdf" },
    ],
    onRemove: () => {},
  },
};

/** 枠に収まらない名前と説明。省略は `Attachment` が行う。 */
export const Truncated: Story = {
  args: {
    items: [
      {
        description: "作成日 2026-08-04 / 3840 x 2160 / 12.4 MB / 未圧縮のまま送信します",
        id: "1",
        name: "scan-2026-08-04-original-uncompressed-4k-front-side.png",
      },
    ],
    onRemove: () => {},
  },
};

/** 送信中。一覧は残したまま操作だけを止める。 */
export const Pending: Story = {
  args: { items: ITEMS, onRemove: () => {}, pending: true },
};

function WiredFixture() {
  const [items, setItems] = useState<UploadPreviewItem[]>([]);
  const handleSelect = useCallback((files: File[]) => {
    setItems((current) => [
      ...current,
      ...files.map((file) => ({
        description: `${String(Math.round(file.size / 1024))} KB`,
        id: `${file.name}-${String(file.lastModified)}`,
        name: file.name,
        preview: file,
      })),
    ]);
  }, []);
  const handleRemove = useCallback((id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  return (
    <div className="grid w-80 gap-4">
      <FileUpload accept="image/*" multiple onSelect={handleSelect} />
      <UploadPreview items={items} onRemove={handleRemove} />
    </div>
  );
}

/**
 * `FileUpload` と繋いだ場合。選ぶ受け口は `FileUpload`、一覧と操作は `UploadPreview` が持ち、
 * 一覧そのものは呼び出し元の state にある。画像を選ぶと表示用 URL が作られ、取り消すと破棄される。
 */
export const WithFileUpload: Story = {
  args: { items: [] },
  render: () => <WiredFixture />,
};

type RetryOutcome = typeof ATTACHMENT_STATE.DONE | typeof ATTACHMENT_STATE.ERROR;

const RETRY_DESCRIPTION = {
  [ATTACHMENT_STATE.DONE]: "送信しました",
  [ATTACHMENT_STATE.ERROR]: "送信に失敗しました",
} as const satisfies Record<RetryOutcome, string>;

/** 再試行を受けて送信中へ移す呼び出し元の再現。`outcome` を渡すと、2 秒後にその結果へ移す。 */
function RetryFixture({ outcome }: { outcome?: RetryOutcome }) {
  const [items, setItems] = useState<UploadPreviewItem[]>([
    {
      description: RETRY_DESCRIPTION[ATTACHMENT_STATE.ERROR],
      id: "1",
      name: "cover.png",
      state: ATTACHMENT_STATE.ERROR,
    },
    { description: "0.9 MB", id: "2", name: "diagram.png", state: ATTACHMENT_STATE.DONE },
  ]);
  const handleRemoveOne = useCallback((id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);
  const handleRetry = useCallback(
    (id: string) => {
      const move = (description: string, state: UploadPreviewItem["state"]) =>
        setItems((current) =>
          current.map((item) => (item.id === id ? { ...item, description, state } : item)),
        );

      move("再送信しています", ATTACHMENT_STATE.UPLOADING);
      if (outcome === undefined) return;

      window.setTimeout(() => move(RETRY_DESCRIPTION[outcome], outcome), 2000);
    },
    [outcome],
  );

  return <UploadPreview items={items} onRemove={handleRemoveOne} onRetry={handleRetry} />;
}

/**
 * 再試行を押し、結果を待っている状態。押した button が同じ場所に残り、focus も残る。最初の送信で
 * 出る spinner は、この件では出ない。
 */
export const Retrying: Story = {
  args: { items: [] },
  render: () => <RetryFixture />,
  play: async ({ canvasElement }) => {
    const retry = within(canvasElement).getByRole("button", { name: "cover.png を再試行する" });

    retry.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(retry).toHaveAttribute("aria-disabled", "true"));
  },
};

/** 再試行を押すと、2 秒後に送り終わる。button が消え、focus は同じ件の取り消しへ移る。 */
export const RetryInFlight: Story = {
  args: { items: [] },
  render: () => <RetryFixture outcome={ATTACHMENT_STATE.DONE} />,
};

/** 再試行を押すと、2 秒後にもう一度失敗する。同じ button がそのまま使え、focus も残る。 */
export const RetryFailsAgain: Story = {
  args: { items: [] },
  render: () => <RetryFixture outcome={ATTACHMENT_STATE.ERROR} />,
};
