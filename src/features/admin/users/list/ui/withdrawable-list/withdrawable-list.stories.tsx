import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { idleActionState } from "@/model/action-state";
import { toPageLinks } from "../../../../page-window";
import { ADMIN_USER_LIST_PATH } from "../../../../paths";
import { OffsetPagination } from "../../../../ui/offset-pagination/offset-pagination";
import type { WithdrawUserAction } from "../../form-state";
import { ADMIN_USER_ROWS } from "../../list.fixture";
import { toUserListHref, USER_SCOPE } from "../../query";
import { UserWithdrawal } from "../withdrawal/withdrawal";
import { WithdrawableUserList } from "./withdrawable-list";

/** canvas では送らない。押した先で何も起きないことを、待ち続けない形で示す。 */
const idle: WithdrawUserAction = () => Promise.resolve(idleActionState());

const meta = {
  title: "Features/Admin/Users/List/WithdrawableList",
  component: WithdrawableUserList,
  decorators: [
    (Story) => (
      <UserWithdrawal place="1" withdrawAction={idle}>
        <Story />
      </UserWithdrawal>
    ),
  ],
  parameters: {
    layout: "fullscreen",
    nextjs: { navigation: { pathname: ADMIN_USER_LIST_PATH } },
    docs: {
      story: { inline: false, iframeHeight: 640 },
      description: {
        component:
          "行から退会の確認を開き、送る一覧です。**送信の結果は持ちません** —— ページを移ると一覧ごと作り直されるので、結果は外側の `UserWithdrawal` が持ちます。",
      },
    },
  },
  args: {
    items: ADMIN_USER_ROWS,
    pagination: (
      <OffsetPagination
        label="利用者一覧のページ送り"
        links={toPageLinks(1, 4, (target) =>
          toUserListHref({ scope: USER_SCOPE.ALL, page: target }),
        )}
      />
    ),
  },
} satisfies Meta<typeof WithdrawableUserList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 行の操作とページ送りが並ぶ。 */
export const Default: Story = {};
