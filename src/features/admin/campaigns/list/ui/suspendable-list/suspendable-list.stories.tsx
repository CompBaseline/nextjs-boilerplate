import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { idleActionState } from "@/model/action-state";
import { toPageLinks } from "../../../../page-window";
import { ADMIN_CAMPAIGN_LIST_PATH } from "../../../../paths";
import { OffsetPagination } from "../../../../ui/offset-pagination/offset-pagination";
import type { SuspendCampaignAction } from "../../form-state";
import { ADMIN_CAMPAIGN_ROWS } from "../../list.fixture";
import { toCampaignListHref } from "../../query";
import { CampaignSuspension } from "../suspension/suspension";
import { SuspendableCampaignList } from "./suspendable-list";

/** canvas では送らない。押した先で何も起きないことを、待ち続けない形で示す。 */
const idle: SuspendCampaignAction = () => Promise.resolve(idleActionState());

const meta = {
  title: "Features/Admin/Campaigns/List/SuspendableList",
  component: SuspendableCampaignList,
  decorators: [
    (Story) => (
      <CampaignSuspension place="1" suspendAction={idle}>
        <Story />
      </CampaignSuspension>
    ),
  ],
  parameters: {
    layout: "fullscreen",
    nextjs: { navigation: { pathname: ADMIN_CAMPAIGN_LIST_PATH } },
    docs: {
      story: { inline: false, iframeHeight: 640 },
      description: {
        component:
          "行から停止の確認を開き、送る一覧です。**送信の結果は持ちません** —— ページを移ると一覧ごと作り直されるので、結果は外側の `CampaignSuspension` が持ちます。",
      },
    },
  },
  args: {
    items: ADMIN_CAMPAIGN_ROWS,
    pagination: (
      <OffsetPagination
        label="キャンペーン一覧のページ送り"
        links={toPageLinks(1, 4, (target) => toCampaignListHref({ page: target }))}
      />
    ),
  },
} satisfies Meta<typeof SuspendableCampaignList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 行の操作とページ送りが並ぶ。 */
export const Default: Story = {};
