export type KeyLabelProps = {
  /** 操作の名前。 */
  readonly label: string;
  /** 同じ操作をするキー。 */
  readonly shortcut: string;
};

/** 操作の名前に、同じ操作をするキーを添える。 */
export function KeyLabel({ label, shortcut }: KeyLabelProps) {
  return (
    <span>
      {label}（<span className="underline underline-offset-4">{shortcut}</span>）
    </span>
  );
}
