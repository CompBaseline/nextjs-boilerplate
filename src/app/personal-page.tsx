import { type ReactNode, Suspense } from "react";

import { ContentContainer } from "@/components/shell/content-container/content-container";

import { PersonalArea, type PersonalAreaProps } from "./personal-area";

/** 人の中身だけを描く区画の部品。 */
export type PersonalSlotParts<TProps> = {
  /** 中身を、どの立場の人に見せるか。 */
  readonly viewedAs: PersonalAreaProps["viewedAs"];
  /** 見ている人と中身を待つ間に出す物。 */
  readonly fallback: ReactNode;
  /** 人の中身。page の props を Promise のまま受け取る。 */
  readonly content: (props: TProps) => ReactNode | Promise<ReactNode>;
};

/** 見出しと人の中身を持つ画面の部品。 */
export type PersonalPageParts<TProps> = PersonalSlotParts<TProps> & {
  /**
   * 外側の余白。
   *
   * @defaultValue "py-8"
   */
  readonly className?: string;
  /** 待たずに配り、中身を消した後も残す見出し。人の値は置かない。 */
  readonly heading: ReactNode;
};

type PersonalSlotProps<TProps> = {
  readonly parts: PersonalSlotParts<TProps>;
  readonly page: TProps;
};

/**
 * 部品の中身を、見ている人を読んだ後に描く。
 *
 * @param props - 部品と、page の props
 */
function Content<TProps>({ parts, page }: PersonalSlotProps<TProps>) {
  return parts.content(page);
}

/**
 * 待つ間の姿と、人の区画に入れた中身。
 *
 * @param props - 部品と、page の props
 */
function PersonalSlot<TProps>({ parts, page }: PersonalSlotProps<TProps>) {
  return (
    <Suspense fallback={parts.fallback}>
      <PersonalArea viewedAs={parts.viewedAs}>
        <Content page={page} parts={parts} />
      </PersonalArea>
    </Suspense>
  );
}

/**
 * 見出しを持たない人の区画を、並列ルートの page として組む。
 *
 * @param parts - 区画の部品
 * @returns page の default export にするコンポーネント
 */
export function personalSlot<TProps>(parts: PersonalSlotParts<TProps>) {
  return (page: TProps) => <PersonalSlot page={page} parts={parts} />;
}

/**
 * 中身が人の物である画面を、page として組む。
 *
 * @remarks
 * 包むのは中身だけです。見出しは見ている人が分かる前に配られ、人が替わっても残ります。
 *
 * @param parts - 画面の部品
 * @returns page の default export にするコンポーネント
 */
export function personalPage<TProps>(parts: PersonalPageParts<TProps>) {
  const { className = "py-8", heading } = parts;

  return (page: TProps) => (
    <ContentContainer className={className}>
      {heading}
      <PersonalSlot page={page} parts={parts} />
    </ContentContainer>
  );
}
