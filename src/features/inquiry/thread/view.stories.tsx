import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { ReactElement } from "react";
import { mocked, userEvent, within } from "storybook/test";
import { type HeldFixture, HeldPortsFixture, openedHeld } from "@/components/held-ports.fixture";
import { AppShell } from "@/components/shell/app-shell/app-shell";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import { sendInquiryMessageAction } from "../actions";
import { INQUIRY_BODY_FIELD, INQUIRY_MESSAGE_OPERATION } from "../form-names";
import { EMPTY_HISTORY, HISTORY, LONG_BODY_HISTORY } from "../inquiry.fixture";
import { InquiryThreadView } from "./view";

const PERSON = "A".repeat(22);
const SEAT = { person: PERSON, heldKey: `held-submission:${PERSON}:${INQUIRY_MESSAGE_OPERATION}` };
const SENT_BODY = "届いた商品の色が、注文したものと違っていました。交換できますか？";

/** 前の送信が残ったタブで開いた姿にする。 */
function withEarlier(opening: HeldFixture["opening"]) {
  return (Story: () => ReactElement) => (
    <HeldPortsFixture earlier={{ heldKey: SEAT.heldKey, opening }}>
      <Story />
    </HeldPortsFixture>
  );
}

/** 前の送信が無いタブで開いた姿にする。 */
function withPorts(Story: () => ReactElement) {
  return (
    <HeldPortsFixture>
      <Story />
    </HeldPortsFixture>
  );
}

/** 控えを置けないブラウザーで開いた姿にする。 */
function withFullStorage(Story: () => ReactElement) {
  return (
    <HeldPortsFixture isStorageFull>
      <Story />
    </HeldPortsFixture>
  );
}

/** 前の送信が残り、控えを書き換えられないブラウザーで開いた姿にする。 */
function withFullStorageAndEarlier(Story: () => ReactElement) {
  const opening = openedHeld([[INQUIRY_BODY_FIELD, SENT_BODY]]);

  return (
    <HeldPortsFixture earlier={{ heldKey: SEAT.heldKey, opening }} isStorageFull>
      <Story />
    </HeldPortsFixture>
  );
}

/** 本文を打って送る。 */
async function sendBody(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);

  await userEvent.type(canvas.getByLabelText("お問い合わせ内容"), SENT_BODY);
  await userEvent.click(canvas.getByRole("button", { name: "送信" }));
}

const NAV_ITEMS = [
  { href: "/products", label: "商品" },
  { href: "/purchases", label: "購入履歴" },
  { href: "/mypage", label: "マイページ" },
];

/**
 * route と同じ器で包む。
 *
 * @remarks
 * `(shop)/layout.tsx` が置く shell と `page.tsx` が置く読み幅を再現します。見出しは view が
 * 持つため、この器では置きません。
 */
function withPageFrame(Story: () => ReactElement) {
  return (
    <div className="flex min-h-screen flex-col">
      <AppShell
        footer={<p>Next.js / React のプレゼンテーション層 boilerplate です。</p>}
        navItems={NAV_ITEMS}
        siteName="nextjs-boilerplate"
      >
        <ContentContainer className="py-4">
          <Story />
        </ContentContainer>
      </AppShell>
    </div>
  );
}

const meta = {
  title: "Page/Mypage/Inquiry",
  component: InquiryThreadView,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 900 },
      description: {
        component: [
          "サポートとのやり取りの全画面表示です。**画面そのものは縦にスクロールしません** ——",
          "やり取りだけが枠の中で流れ、送信欄は常に下端に残ります。",
          "受信の状態は常に出したままで、繋がっているかどうかを画面から読めるようにしています。",
          "**カタログは購読先を持ちません。** 発券の口が「対象なし」を返すため、状態は待機のまま",
          "止まります（msw のハンドラ `.storybook/msw/handlers.ts`）。",
        ].join(""),
      },
    },
  },
  decorators: [withPageFrame, withPorts],
  args: { history: HISTORY, seat: SEAT },
} satisfies Meta<typeof InquiryThreadView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 日付をまたぐやり取り。自分の発言が右、サポートが左に並ぶ。 */
export const Default: Story = {};

/** まだ 1 通も無い状態。取得の失敗ではなく、最初の 1 通を待っている。 */
export const Empty: Story = { args: { history: EMPTY_HISTORY } };

/** 長い本文と、区切りの無い連続文字列。吹き出しの幅の上限と折り返しを確かめる。 */
export const LongBody: Story = { args: { history: LONG_BODY_HISTORY } };

/** 結果の分からない送信が残ったタブで、開き直した状態。同じ内容だけを送り直せる。 */
export const Restored: Story = {
  decorators: [withEarlier(openedHeld([[INQUIRY_BODY_FIELD, SENT_BODY]]))],
};

/** 前の送信を開けてもらっている間。送信は受けない。 */
export const CheckingEarlier: Story = { decorators: [withEarlier("never")] };

/** 前の送信を確かめられない状態。確かめられるまで、送信を受けない。 */
export const UnverifiableEarlier: Story = {
  decorators: [withEarlier({ kind: "withheld" })],
};

/** 前の送信が届いていたと分かった状態。次の送信を受ける。 */
export const EarlierCompleted: Story = {
  decorators: [withEarlier({ kind: "settled" })],
};

/** ブラウザーに控えを置けず、送らなかった状態。 */
export const Unstorable: Story = {
  decorators: [withFullStorage],
  play: async ({ canvasElement }) => {
    await sendBody(canvasElement);
    await within(canvasElement).findByText(/控えを置けなかった/);
  },
};

/** 送り直す前に控えへ書けず、送らなかった状態。前の送信の結果は、まだ分からない。 */
export const UnstorableResend: Story = {
  decorators: [withFullStorageAndEarlier],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText("結果を確認できませんでした");
    await userEvent.click(canvas.getByRole("button", { name: "送信" }));
    await canvas.findByText("前の送信を確かめられませんでした");
  },
};

/** 期限を過ぎていて、送らなかった状態。 */
export const Expired: Story = {
  beforeEach: () => {
    mocked(sendInquiryMessageAction).mockResolvedValue({ status: "expired" });
  },
  play: async ({ canvasElement }) => {
    await sendBody(canvasElement);
    await within(canvasElement).findByText(/時間がたったため/);
  },
};
