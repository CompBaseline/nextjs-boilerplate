import type { z } from "zod";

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

/** 記録した内容。項目の名前と値の組。 */
export type RecordContent = readonly (readonly [name: string, value: string])[];

/** 画面へ見せる、記録した内容。 */
export type DisclosedContent = {
  /** 送った項目。 */
  readonly content: RecordContent;
  /** 送るときに画面に出ていた名前。残っていなければ空。 */
  readonly labels: RecordContent;
};

/** 記録した内容を読む文にした、1 行。 */
export type SubmissionTerm = { readonly term: string; readonly detail: string };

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
      /** 記録した内容。画面へ見せない操作では省かれる。 */
      readonly disclosed?: DisclosedContent;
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

/** 画面が持っている前提。 */
export type ScreenContext = {
  /** 画面を開いた人の照合値。 */
  readonly person: string;
  /** 画面が知っている成立の照合値。 */
  readonly known: readonly string[];
  /** 結果の分からない送信の送り直しなら true。前の記録が残っていなければ、新しい送信にせず止める。 */
  readonly isResend?: boolean;
};

/** 記録済みの送信 1 回を指す値。 */
export type SubmissionTicket = ScreenContext & { readonly ref: string; readonly attempt: string };

/** 開いた画面に渡す、人の照合値と操作の状態。 */
export type OpenedRecord = { readonly person: string; readonly view: SubmissionView };

/** 送信を止めた返事。人が違うときは、状態を載せない。 */
export type StoppedReply = {
  readonly status: "stopped";
  readonly stop: SubmissionStop;
  readonly view: SubmissionView | null;
  /** 誰がログインしているかを理由に断ったか。画面へ出す文は `stop` で選ぶ。 */
  readonly viewerRefused?: true;
};

/** 送る前の記録への返事。`rejected` は、記録する前に入力を断ったこと。 */
export type ReserveReply<TState> =
  | StoppedReply
  | { readonly status: "rejected"; readonly state: TState }
  | { readonly status: "reserved"; readonly ref: string; readonly attempt: string };

/** サーバーが、この送信の記録を自分で片付けた印。記録の結果を返事に直す所だけが作る。 */
type SubmissionSettled = true & z.$brand<"submissionSettled">;

/** 送信への返事。 */
export type SendReply<TState> =
  | StoppedReply
  | {
      readonly status: "completed";
      readonly state: TState;
      readonly ref: string;
      readonly proof: string;
    }
  | {
      readonly status: "failed";
      readonly state: TState;
      /** 記録を片付けた印。在るときだけ、次は新しいキーの新しい送信になる。 */
      readonly settled?: SubmissionSettled;
      /** 失敗した後の状態。変わっていなければ null。 */
      readonly view: SubmissionView | null;
    };

/** 終わらせる操作への返事。 */
export type EndReply = StoppedReply | { readonly status: "ended"; readonly view: SubmissionView };

/** 送る前に記録するもの。新しい送信は入力、送り直しは前の操作の照合値。 */
export type SubmissionSource = FormData | { readonly ref: string };

/**
 * 記録を取る操作の Server Action の組。
 *
 * @typeParam TState - 操作の結果の型
 */
export type RecordedActions<TState> = {
  readonly reserve: (
    screen: ScreenContext,
    source: SubmissionSource,
  ) => Promise<ReserveReply<TState>>;
  /** 記録した送信を送る。送り直しでは `formData` が null になる。 */
  readonly send: (
    ticket: SubmissionTicket,
    formData: FormData | null,
  ) => Promise<SendReply<TState>>;
  readonly end: (person: string, refs: readonly string[]) => Promise<EndReply>;
};
