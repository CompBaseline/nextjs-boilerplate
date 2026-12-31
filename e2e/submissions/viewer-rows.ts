/** 人ごとの中身を持つ画面 1 つ。 */
export type ViewerRow = {
  /** 画面の名前。URL と、開く前のログインは `e2e/lib/screens.ts` の宣言から取る。 */
  readonly screen: string;
  /** この画面で確かめる入口。`scripts/lib/viewer-entries.ts` の名前で書く。 */
  readonly entries: readonly string[];
  /** 本文に出る区画の数。パンくずも数える。 */
  readonly regions: number;
  /** 外枠の区画の中にある物。外枠の場所と、その区画の中の CSS 選択子で書く。 */
  readonly frame?: readonly { readonly place: string; readonly inside: string }[];
};

/** 人ごとの中身を持つ入口と、それを確かめる画面。 */
export const VIEWER_ROWS: readonly ViewerRow[] = [
  { screen: "cart", entries: ["src/app/(shop)/cart/page.tsx"], regions: 1 },
  { screen: "checkout", entries: ["src/app/(shop)/checkout/page.tsx"], regions: 1 },
  {
    screen: "checkout-complete",
    entries: ["src/app/(shop)/checkout/complete/page.tsx"],
    regions: 1,
  },
  { screen: "purchases", entries: ["src/app/(shop)/purchases/page.tsx"], regions: 1 },
  { screen: "purchase-detail", entries: ["src/app/(shop)/purchases/[code]/page.tsx"], regions: 1 },
  { screen: "mypage", entries: ["src/app/(shop)/mypage/page.tsx"], regions: 2 },
  { screen: "profile-edit", entries: ["src/app/(shop)/mypage/edit/page.tsx"], regions: 1 },
  { screen: "inquiry", entries: ["src/app/(shop)/mypage/inquiry/page.tsx"], regions: 1 },
  { screen: "coupons", entries: ["src/app/(shop)/mypage/coupons/page.tsx"], regions: 1 },
  { screen: "onboarding", entries: ["src/app/(auth)/onboarding/page.tsx"], regions: 1 },
  {
    screen: "admin-dashboard",
    entries: ["src/app/admin/layout.tsx", "src/app/admin/page.tsx"],
    regions: 1,
    frame: [
      { place: "aside", inside: 'nav[aria-label="管理メニュー"]' },
      { place: "header", inside: 'a[href="/products"]' },
    ],
  },
  { screen: "admin-analytics", entries: ["src/app/admin/analytics/page.tsx"], regions: 1 },
  { screen: "admin-products", entries: ["src/app/admin/products/page.tsx"], regions: 1 },
  {
    screen: "admin-product-new",
    entries: [
      "src/app/admin/products/new/page.tsx",
      "src/app/admin/@breadcrumb/products/new/page.tsx",
    ],
    regions: 2,
  },
  {
    screen: "admin-product-edit",
    entries: [
      "src/app/admin/products/[id]/edit/page.tsx",
      "src/app/admin/@breadcrumb/products/[id]/edit/page.tsx",
    ],
    regions: 2,
  },
  {
    screen: "admin-product-stock",
    entries: [
      "src/app/admin/products/[id]/stock/page.tsx",
      "src/app/admin/@breadcrumb/products/[id]/stock/page.tsx",
    ],
    regions: 2,
  },
  {
    screen: "admin-product-discontinue",
    entries: [
      "src/app/admin/products/[id]/discontinue/page.tsx",
      "src/app/admin/@breadcrumb/products/[id]/discontinue/page.tsx",
    ],
    regions: 2,
  },
  { screen: "admin-shipments", entries: ["src/app/admin/shipments/page.tsx"], regions: 1 },
  { screen: "admin-users", entries: ["src/app/admin/users/page.tsx"], regions: 1 },
  {
    screen: "admin-user-coupon-new",
    entries: [
      "src/app/admin/users/[id]/coupons/new/layout.tsx",
      "src/app/admin/users/[id]/coupons/new/page.tsx",
      "src/app/admin/@breadcrumb/users/[id]/coupons/new/page.tsx",
    ],
    regions: 2,
  },
  { screen: "admin-campaigns", entries: ["src/app/admin/campaigns/page.tsx"], regions: 1 },
  {
    screen: "admin-campaign-new",
    entries: [
      "src/app/admin/campaigns/new/page.tsx",
      "src/app/admin/@breadcrumb/campaigns/new/page.tsx",
    ],
    regions: 2,
  },
  {
    screen: "admin-coupon-bulk-issue",
    entries: [
      "src/app/admin/coupons/bulk-issue/page.tsx",
      "src/app/admin/@breadcrumb/coupons/bulk-issue/page.tsx",
    ],
    regions: 2,
  },
  { screen: "admin-inquiries", entries: ["src/app/admin/inquiries/page.tsx"], regions: 1 },
  {
    screen: "admin-inquiry-detail",
    entries: [
      "src/app/admin/inquiries/[inquiryId]/page.tsx",
      "src/app/admin/@breadcrumb/inquiries/[inquiryId]/page.tsx",
    ],
    regions: 2,
  },
];

/** ほかの試験が確かめる入口と、その試験。 */
export const CHECKED_ELSEWHERE: Readonly<Record<string, string>> = {
  "src/app/(shop)/layout.tsx": "e2e/submissions/viewer-change.spec.ts",
  "src/app/dev/session/page.dev.tsx": "e2e/journeys/auth.spec.ts",
};
