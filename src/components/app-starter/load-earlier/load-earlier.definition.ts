/**
 * 以前の分の読み込みが今どうなっているか。
 *
 * @see Storybook `Navigation/LoadEarlier`
 */
export type LoadEarlierState =
  /** 最初まで読み終えている。 */
  | { readonly status: "exhausted" }
  /** 押されるのを待っているか、読み込んでいるか、直前の読み込みに失敗した。 */
  | { readonly status: "idle" | "loading" | "failed"; readonly onLoad: () => void }
  /** 以前の分があっても、この画面からはもう読めない。 */
  | { readonly status: "stopped"; readonly message: string };
