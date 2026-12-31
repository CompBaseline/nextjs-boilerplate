import { Button } from "@/components/design-system/action/button/button";
import {
  BUTTON_SIZE,
  BUTTON_VARIANT,
} from "@/components/design-system/action/button/button.definition";

const DRAFT_MESSAGE = "読み込めなかったときは、入力中の内容が消えることがあります。";

/** `AdminInquiryStalledNotice` の props。 */
export type AdminInquiryStalledNoticeProps = {
  /** 受け取れていない物の呼び名。 */
  subject: "問い合わせ" | "やり取り";
  /** 断られ続けて、新しい分を受け取れていないか。 */
  isStalled: boolean;
  /** いまつながっているか。true の間は、届かなかった分があり得ることを伝える。 */
  isConnected: boolean;
  /**
   * 失われることのある書きかけがあるか。
   *
   * @defaultValue false
   */
  hasDraft?: boolean;
  /** 取り直している途中か。true の間は押せない。 */
  isRetaking: boolean;
  /** 最新の分を取り直す。 */
  onRetake: () => void;
};

/**
 * 新しい分を受け取れていないこと、つながった後は届かなかった分があり得ることと、取り直す操作を出す。
 *
 * @remarks
 * 自動では取り直しません。取り直しに失敗すると、書きかけが失われることがあるためです。
 *
 * 出すものが無い間も、空の `role="status"` は置き続けます。文と同時に置くと、読み上げられないことが
 * あります。
 *
 * @see Storybook `Features/Admin/Inquiries/StalledNotice`
 */
export function AdminInquiryStalledNotice({
  subject,
  isStalled,
  isConnected,
  hasDraft = false,
  isRetaking,
  onRetake,
}: AdminInquiryStalledNoticeProps) {
  const message = isConnected
    ? `受け取れていない${subject}があるかもしれません。`
    : `新しい${subject}を受け取れていません。`;
  const retakeLabel = `最新の${subject}を読み込む`;

  return (
    <>
      <div
        className="flex flex-col items-center gap-1 text-center text-sm empty:absolute"
        role="status"
      >
        {isStalled ? <p>{message}</p> : null}
        {isStalled && hasDraft ? <p className="text-muted-foreground">{DRAFT_MESSAGE}</p> : null}
      </div>
      {isStalled ? (
        <Button
          onClick={onRetake}
          pending={isRetaking}
          pendingLabel={`最新の${subject}を読み込んでいます`}
          size={BUTTON_SIZE.SMALL}
          type="button"
          variant={BUTTON_VARIANT.OUTLINE}
        >
          {retakeLabel}
        </Button>
      ) : null}
    </>
  );
}
