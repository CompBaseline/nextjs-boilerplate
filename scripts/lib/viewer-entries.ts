import type { Area, BarePart, EntryRule, ReceiverRule } from "./viewer-content";

const PERSON_AREA: Area = {
  module: "src/app/personal-area",
  name: "PersonalArea",
  viewedAs: "person",
};
const CHANGE_NOTICE: BarePart = {
  module: "src/app/viewer-watch",
  name: "ViewerChangeNotice",
  reason: "中身を外した理由だけを、決まった文で伝える",
};
const REGISTRATION_AREA: Area = { module: "src/app/personal-area", name: "RegistrationArea" };
// sample:begin
const ADMIN_AREA: Area = { ...PERSON_AREA, viewedAs: "admin" };
const CART_AREA: Area = {
  module: "src/features/cart/ui/cart-viewer/cart-viewer",
  name: "CartViewer",
};
const CART_VIEWER = {
  file: "src/features/cart/ui/cart-viewer/cart-viewer.tsx",
  name: "CartViewer",
  areas: [{ module: "src/components/personal-content", name: "PersonalContent" }],
};
const SHELL_SLOTS_FILE = "src/features/cart/ui/shell-slots/shell-slots.tsx";

const PERSONAL: EntryRule = { kind: "personal", viewedAs: "person" };
const ADMIN: EntryRule = { kind: "personal", viewedAs: "admin" };
const NOTHING: EntryRule = { kind: "nothing" };
// sample:end

export const VIEWER_ENTRIES: Readonly<Record<string, EntryRule>> = {
  "src/app/layout.tsx": {
    kind: "public",
    reason: "どの画面にも同じ器だけを置く。区画を見張る側であり、人の値を読まない",
  },
  "src/app/maintenance/page.tsx": { kind: "public", reason: "止めている間の固定の案内だけを出す" },
  "src/app/(auth)/layout.tsx": { kind: "public", reason: "ログインと登録に同じ外枠だけを置く" },
  "src/app/(auth)/login/page.tsx": {
    kind: "public",
    reason:
      "ログインする前の画面で、出すのは操作と URL の知らせだけ。ブラウザに残るログインの試行で操作の向きが変わるが、誰の試行かは出さない",
  },
  "src/app/dev/session/page.dev.tsx": {
    kind: "enclosed",
    enclosures: [
      {
        file: "src/app/dev/session/page.dev.tsx",
        name: "enclose",
        areas: [PERSON_AREA, REGISTRATION_AREA],
        uses: 1,
        bare: {
          name: "content",
          when: "pending === null",
          reason: "ログインも登録もしていなければ、出す人の値が無い",
        },
      },
    ],
    bareParts: [
      CHANGE_NOTICE,
      {
        module: "src/features/dev-session/view",
        name: "DevSessionView",
        reason: "session の中身は、渡した関数で囲んで出す",
      },
    ],
  },
  // sample:replace-begin
  "src/app/(shop)/page.tsx": { kind: "public", reason: "商品と分類だけを出す" },
  "src/app/(shop)/products/page.tsx": {
    kind: "public",
    reason:
      "商品だけを出す。人の値を使う操作は、見ている人の値が替わると作り直す。カートに追加した結果は、出す部品が囲む",
  },
  "src/app/(shop)/products/[id]/page.tsx": {
    kind: "public",
    reason:
      "商品だけを出す。人の値を使う操作は、見ている人の値が替わると作り直す。カートに追加した結果は、出す部品が囲む",
  },
  "src/app/(site-info)/layout.tsx": { kind: "public", reason: "固定の外枠だけを置く" },
  "src/app/(site-info)/about/page.tsx": { kind: "public", reason: "固定の文だけを出す" },
  "src/app/(site-info)/privacy/page.tsx": { kind: "public", reason: "固定の文だけを出す" },
  "src/app/(site-info)/terms/page.tsx": { kind: "public", reason: "固定の文だけを出す" },
  "src/app/(shop)/layout.tsx": {
    kind: "enclosed",
    enclosures: [
      {
        file: "src/app/(shop)/admin-nav-entry.tsx",
        name: "AdminNavEntry",
        areas: [ADMIN_AREA],
        uses: 2,
      },
      { file: SHELL_SLOTS_FILE, name: "CartHeaderSlot", areas: [CART_AREA], uses: 1 },
      { file: SHELL_SLOTS_FILE, name: "CartPanelSlot", areas: [CART_AREA], uses: 1 },
      { file: SHELL_SLOTS_FILE, name: "CartClearSlot", areas: [CART_AREA], uses: 1 },
      CART_VIEWER,
    ],
    bareParts: [
      CHANGE_NOTICE,
      {
        module: "src/features/cart/removal-memory",
        name: "CartRemovalNoticeProvider",
        reason: "外した明細の覚えを配るだけで、何も描かない",
      },
      {
        module: "src/features/cart/clear-request",
        name: "CartClearRequestProvider",
        reason: "カートを空にする確認を開く求めを配るだけで、何も描かない",
      },
      {
        module: "src/features/cart/facade/add-to-cart/add-to-cart-memory",
        name: "AddToCartMemoryProvider",
        reason:
          "カートに追加した結果を覚えて配るだけで、何も描かない。失敗は、出す部品が操作した人の物として囲む",
      },
      {
        module: "src/features/site-info/ui/site-footer/site-footer",
        name: "SiteFooter",
        reason: "固定の案内だけを出す",
      },
    ],
  },
  "src/app/(shop)/cart/page.tsx": {
    kind: "enclosed",
    enclosures: [
      {
        file: "src/app/(shop)/cart/page.tsx",
        name: "CartContent",
        areas: [CART_AREA],
        uses: 1,
      },
      CART_VIEWER,
    ],
    bareParts: [
      {
        module: "src/features/cart/ui/skeleton/skeleton",
        name: "CartSkeleton",
        reason: "待つ間の固定の枠だけを出す",
      },
    ],
  },
  "src/app/(auth)/onboarding/page.tsx": {
    kind: "enclosed",
    enclosures: [
      {
        file: "src/app/(auth)/onboarding/page.tsx",
        name: "OnboardingContent",
        areas: [REGISTRATION_AREA],
        uses: 1,
      },
    ],
    bareParts: [
      {
        module: "src/app/held-submissions",
        name: "HeldSubmissions",
        reason: "預けた送信との口を配るだけで、何も描かない",
      },
      {
        module: "src/features/account/onboarding/ui/skeleton/skeleton",
        name: "OnboardingSkeleton",
        reason: "待つ間の固定の枠だけを出す",
      },
    ],
  },
  "src/app/(shop)/checkout/page.tsx": PERSONAL,
  "src/app/(shop)/checkout/complete/page.tsx": PERSONAL,
  "src/app/(shop)/mypage/page.tsx": {
    kind: "personal",
    viewedAs: "person",
    bareParts: [
      {
        module: "src/features/account/mypage/header",
        name: "MypageHeader",
        reason: "固定の見出しと、渡された操作だけを並べる",
      },
    ],
    headingEnclosures: [
      {
        file: "src/app/(shop)/mypage/mypage-logout.tsx",
        name: "MypageLogout",
        areas: [PERSON_AREA],
        uses: 1,
      },
    ],
  },
  "src/app/(shop)/mypage/coupons/page.tsx": PERSONAL,
  "src/app/(shop)/mypage/edit/page.tsx": PERSONAL,
  "src/app/(shop)/mypage/inquiry/page.tsx": PERSONAL,
  "src/app/(shop)/purchases/page.tsx": PERSONAL,
  "src/app/(shop)/purchases/[code]/page.tsx": PERSONAL,
  "src/app/admin/layout.tsx": {
    kind: "enclosed",
    enclosures: [
      {
        file: "src/app/admin/layout.tsx",
        name: "encloseForAdmin",
        areas: [ADMIN_AREA],
        uses: 1,
      },
    ],
    bareParts: [
      CHANGE_NOTICE,
      {
        module: "src/features/admin/ui/unsaved-changes-guard/unsaved-changes-guard",
        name: "UnsavedChangesGuard",
        reason: "離れる操作を止める確認だけを出す",
      },
      { module: "next/link", name: "default", reason: "固定の導線だけを出す" },
    ],
  },
  "src/app/admin/page.tsx": ADMIN,
  "src/app/admin/analytics/page.tsx": ADMIN,
  "src/app/admin/campaigns/page.tsx": ADMIN,
  "src/app/admin/campaigns/new/page.tsx": ADMIN,
  "src/app/admin/coupons/bulk-issue/page.tsx": ADMIN,
  "src/app/admin/inquiries/page.tsx": ADMIN,
  "src/app/admin/inquiries/[inquiryId]/page.tsx": ADMIN,
  "src/app/admin/products/page.tsx": ADMIN,
  "src/app/admin/products/new/page.tsx": ADMIN,
  "src/app/admin/products/[id]/discontinue/page.tsx": ADMIN,
  "src/app/admin/products/[id]/edit/page.tsx": ADMIN,
  "src/app/admin/products/[id]/stock/page.tsx": ADMIN,
  "src/app/admin/shipments/page.tsx": ADMIN,
  "src/app/admin/users/page.tsx": ADMIN,
  "src/app/admin/users/[id]/coupons/new/layout.tsx": ADMIN,
  "src/app/admin/users/[id]/coupons/new/page.tsx": ADMIN,
  "src/app/admin/@breadcrumb/campaigns/new/page.tsx": ADMIN,
  "src/app/admin/@breadcrumb/coupons/bulk-issue/page.tsx": ADMIN,
  "src/app/admin/@breadcrumb/inquiries/[inquiryId]/page.tsx": ADMIN,
  "src/app/admin/@breadcrumb/products/new/page.tsx": ADMIN,
  "src/app/admin/@breadcrumb/products/[id]/discontinue/page.tsx": ADMIN,
  "src/app/admin/@breadcrumb/products/[id]/edit/page.tsx": ADMIN,
  "src/app/admin/@breadcrumb/products/[id]/stock/page.tsx": ADMIN,
  "src/app/admin/@breadcrumb/users/[id]/coupons/new/page.tsx": ADMIN,
  "src/app/admin/@breadcrumb/default.tsx": NOTHING,
  "src/app/admin/@breadcrumb/page.tsx": NOTHING,
  "src/app/admin/@breadcrumb/analytics/page.tsx": NOTHING,
  "src/app/admin/@breadcrumb/campaigns/page.tsx": NOTHING,
  "src/app/admin/@breadcrumb/inquiries/page.tsx": NOTHING,
  "src/app/admin/@breadcrumb/products/page.tsx": NOTHING,
  "src/app/admin/@breadcrumb/shipments/page.tsx": NOTHING,
  "src/app/admin/@breadcrumb/users/page.tsx": NOTHING,
  // sample:replace-with
  // = "src/app/page.tsx": { kind: "public", reason: "サイトの名前と説明だけを出す" },
  // sample:replace-end
};

export const ALWAYS_ENCLOSED: readonly string[] = [
  "src/app/dev/session/page.dev.tsx",
  "src/app/(shop)/layout.tsx", // sample:line
  "src/app/(shop)/cart/page.tsx", // sample:line
  "src/app/(auth)/onboarding/page.tsx", // sample:line
];

// sample:begin
const BY_HELD_SUBMISSION: ReceiverRule = {
  kind: "delegated",
  receipts: 1,
  to: "src/components/use-held-submission.tsx",
};
const BY_PRODUCT_FORM: ReceiverRule = {
  kind: "delegated",
  receipts: 1,
  to: "src/features/admin/products/use-product-form.ts",
};
// sample:end

export const RESULT_RECEIVERS: Readonly<Record<string, ReceiverRule>> = {
  "src/components/use-held-submission.tsx": {
    kind: "checked",
    receipts: 0,
    reason:
      "預けた送信の結果は `useActionState` を通らない。確かめさせる関数を送る口へ渡し、答えを受けた所で確かめる",
  },
  "src/components/use-recorded-submission.tsx": {
    kind: "checked",
    receipts: 1,
    reason: "送る前の記録、送信、終わらせる操作の答えを、それぞれ受けた所で確かめる",
  },
  "src/features/dev-session/ui/session-form/session-form.tsx": {
    kind: "exempt",
    receipts: 1,
    reason:
      "session を作る開発用の操作で、いまの人として行う操作ではなく、人が違うことでは断られない",
  },
  "src/features/dev-session/ui/current-session/current-session.tsx": {
    kind: "exempt",
    receipts: 1,
    reason:
      "session を捨てる開発用の操作で、いまの人との照らし合わせをせず、人が違うことでは断られない",
  },
  // sample:begin
  "src/features/account/onboarding/view.tsx": BY_HELD_SUBMISSION,
  "src/features/admin/campaigns/new/view.tsx": BY_HELD_SUBMISSION,
  "src/features/admin/inquiries/detail/ui/conversation/conversation.tsx": BY_HELD_SUBMISSION,
  "src/features/inquiry/thread/ui/conversation/conversation.tsx": BY_HELD_SUBMISSION,
  "src/features/admin/products/new/view.tsx": BY_PRODUCT_FORM,
  "src/features/admin/products/edit/view.tsx": BY_PRODUCT_FORM,
  "src/features/admin/products/use-product-images.ts": {
    kind: "checked",
    receipts: 0,
    reason: "画像は選ぶたびに 1 枚ずつ送り、`useActionState` を通らない。1 枚ごとの答えで確かめる",
  },
  "src/features/admin/shipments/ui/shipment-queue/shipment-queue.tsx": {
    kind: "delegated",
    receipts: 1,
    to: "src/features/admin/shipments/ui/dispatch-group/dispatch-group.tsx",
  },
  "src/features/cart/facade/add-to-cart/add-to-cart-button.tsx": {
    kind: "checked",
    receipts: 2,
    reason:
      "商品は誰が見ても同じなので、操作は区画の外にある。答えを受けた所で、画面に出ている区画に確かめさせる",
  },
  "src/features/cart/ui/row-results/row-results.tsx": {
    kind: "exempt",
    receipts: 1,
    reason: "画面がつながる前に送った結果だけを受ける。その画面は、いまの人が開いた物になる",
  },
  // sample:end
};
