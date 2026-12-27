/** 送信を止めた理由。画面は、これで文を選ぶ。 */
export type SubmissionStop =
  /** 画面を開いた人と、いまログインしている人が違う。 */
  | "person-changed"
  /** ログインしているが、誰かを言い切れない。 */
  | "person-unidentified"
  /** 同じキーの操作が、別の画面で成立している。 */
  | "already-completed"
  /** 同じキーの操作を、別の画面で終わらせている。 */
  | "already-ended"
  /** 前の操作が、まだ片付いていない。 */
  | "unsettled"
  /** 画面を開いた後に、別の画面で成立している。 */
  | "outdated"
  /** 同時に送った操作と並んだ。 */
  | "collided"
  /** 同時に送った操作が、先に成立している。 */
  | "collided-with-completed"
  /** 同じキーで送り直せる時間を過ぎた。 */
  | "expired"
  /** 送った内容と、いま送れる内容が違う。 */
  | "content-changed"
  /** 内容が長く、記録できない。 */
  | "content-too-long"
  /** 片付いていない操作が多く、記録を置けない。 */
  | "no-room"
  /** 記録がブラウザから届いていない。 */
  | "record-missing";

/** 操作の、いまの状態。`marks` は、画面に見せた成立の照合値。 */
export type SubmissionView = { readonly marks: readonly string[] } & (
  | { readonly state: "none" }
  | {
      /** 送ったが、結果が分からない。 */
      readonly state: "sent";
      readonly ref: string;
      /** 同じキーで送り直せる時間を過ぎたか。 */
      readonly expired: boolean;
      /** 操作の相手。操作に相手が無ければ null。 */
      readonly target: string | null;
    }
  | {
      /** 成立したが、画面にまだ見せていない。 */
      readonly state: "completed";
      readonly ref: string;
      /** 控えの番号。無ければ null。 */
      readonly receipt: string | null;
    }
  | {
      /** 2 つの画面から送り、どちらの結果も分からない。 */
      readonly state: "parallel";
      readonly refs: readonly string[];
    }
);
