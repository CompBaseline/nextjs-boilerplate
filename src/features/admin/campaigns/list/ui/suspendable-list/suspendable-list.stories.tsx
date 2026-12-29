import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { idleActionState } from "@/model/action-state";
import { toPageLinks } from "../../../../page-window";
import { ADMIN_CAMPAIGN_LIST_PATH } from "../../../../paths";
import { OffsetPagination } from "../../../../ui/offset-pagination/offset-pagination";
import { ADMIN_CAMPAIGN_ROWS } from "../../list.fixture";
import { toCampaignListHref } from "../../query";
import { CampaignSuspension } from "../suspension/suspension";
import { SuspendableCampaignList } from "./suspendable-list";

const meta = {
  title: "Features/Admin/Campaigns/List/SuspendableList",
  component: SuspendableCampaignList,
  decorators: [
    (Story) => (
      <CampaignSuspension place="1" suspendAction={() => Promise.resolve(idleActionState())}>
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
