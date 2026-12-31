import { CardTitle } from "@/components/design-system/display/card/card";

/** `RecipientTitle` の props。 */
export type RecipientTitleProps = {
  /** 便の購入者の識別子。 */
  userId: string;
  /** 見出しの要素の id。ほかの要素の名前にするときに渡す。 */
  id?: string;
};

/**
 * 便の見出し。宛先と、購入者の識別子を出す。
 *
 * @param props - {@link RecipientTitleProps} を参照。
 */
export function RecipientTitle({ id, userId }: RecipientTitleProps) {
  return (
    <CardTitle className="flex flex-wrap items-baseline gap-2 text-base" id={id}>
      宛先
      <span className="break-all font-mono font-normal text-muted-foreground text-sm">
        {userId}
      </span>
    </CardTitle>
  );
}
