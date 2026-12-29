/** 預けてよい操作の決まり。 */
export type HeldOperationRule = {
  /** 送れる人。`registrant` は、会員登録の途中の人。 */
  readonly sender: "member" | "admin" | "registrant";
  /** 送る相手や物を指すか。 */
  readonly hasTarget: boolean;
};

const HELD_OPERATIONS: Readonly<Record<string, HeldOperationRule>> = {
  // sample:begin
  register: { sender: "registrant", hasTarget: false },
  "inquiry-message": { sender: "member", hasTarget: false },
  "inquiry-reply": { sender: "admin", hasTarget: true },
  "campaign-define": { sender: "admin", hasTarget: false },
  "product-discontinue": { sender: "admin", hasTarget: true },
  // sample:end
};

/**
 * 操作の名前から、預けてよい操作の決まりを引く。
 *
 * @param operation - 操作の名前
 * @returns その操作の決まり。宣言していない名前は null
 */
export function heldOperationRule(operation: string): HeldOperationRule | null {
  return Object.hasOwn(HELD_OPERATIONS, operation) ? (HELD_OPERATIONS[operation] ?? null) : null;
}
