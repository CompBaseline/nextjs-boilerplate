import { Button } from "@/components/design-system/action/button/button";
import {
  BUTTON_SIZE,
  BUTTON_VARIANT,
} from "@/components/design-system/action/button/button.definition";

const MESSAGE = "新しいやり取りを受け取れていません。";

const DRAFT_MESSAGE = "読み込めなかったときは、入力中の内容が消えることがあります。";

const RETAKE_LABEL = "最新のやり取りを読み込む";

const RETAKING_LABEL = "最新のやり取りを読み込んでいます";

/** `InquiryStalledNotice` の props。 */
export type InquiryStalledNoticeProps = {
  /** 断られ続けて、新しい分を受け取れていないか。 */
  isStalled: boolean;
  /** 失われることのある書きかけがあるか。 */
  hasDraft: boolean;
  /** 取り直している途中か。true の間は押せない。 */
  isRetaking: boolean;
  /** 最新の分を取り直す。 */
  onRetake: () => void;
};

/**
 * 新しいやり取りを受け取れていないことと、取り直す操作を出す。
 *
 * @remarks
 * 自動では取り直しません。取り直しに失敗すると、書きかけが失われることがあるためです。
 *
 * 出すものが無い間も、空の `role="status"` は置き続けます。文と同時に置くと、読み上げられないことが
 * あります。
 *
 * @see Storybook `Features/Inquiry/Thread/StalledNotice`
 */
export function InquiryStalledNotice({
  isStalled,
  hasDraft,
  isRetaking,
  onRetake,
}: InquiryStalledNoticeProps) {
  return (
    <>
      <div
        className="flex flex-col items-center gap-1 text-center text-sm empty:absolute"
        role="status"
      >
        {isStalled ? <p>{MESSAGE}</p> : null}
        {isStalled && hasDraft ? <p className="text-muted-foreground">{DRAFT_MESSAGE}</p> : null}
      </div>
      {isStalled ? (
        <Button
          onClick={onRetake}
          pending={isRetaking}
          pendingLabel={RETAKING_LABEL}
          size={BUTTON_SIZE.SMALL}
          type="button"
          variant={BUTTON_VARIANT.OUTLINE}
        >
          {RETAKE_LABEL}
        </Button>
      ) : null}
    </>
  );
}
