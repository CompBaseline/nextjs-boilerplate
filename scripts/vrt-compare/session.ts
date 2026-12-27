import type { Comparison } from "../../baseline/lib/comparison.js";

/** 開いた比較と、開いた回の番号。 */
export type Opened = { readonly comparison: Comparison; readonly opening: number };

/** 開いている比較 1 件と、その画像。 */
export type Session = {
  /**
   * PR を開き、前に開いていた PR と入れ替える。待つ間にもう 1 度開かれたら、同じ PR でも `superseded` を返す。
   */
  readonly open: (pullRequest: number) => Promise<Opened | "superseded">;
  /**
   * 開いている比較の画像を返す。鍵が今の比較と違えば `switched`、比較に出てこない画像なら `unlisted` を返す。
   */
  readonly image: (key: string, sha: string) => Promise<Buffer | "switched" | "unlisted">;
  /** 開いている比較を返す。鍵が今の比較と違えば null を返す。 */
  readonly opened: (key: string) => Comparison | null;
  /** 開いた回の比較と画像を手放す。読み込みの途中なら、その結果も開かない。その後に開き直していれば、何もしない。 */
  readonly release: (opening: number) => void;
};

/** 比較と画像の取り方。 */
export type SessionSources = {
  readonly comparison: (pullRequest: number) => Promise<Comparison>;
  readonly image: (sha: string) => Promise<Buffer>;
};

/**
 * 開いている比較を 1 件だけ持つ session を作る。
 *
 * @remarks
 * 画像はメモリーにだけ置き、別の PR を開くと、その比較に出てこない画像を手放す。返すのは比較に出てくる
 * 画像だけなので、置き場にあるほかの中身は SHA を知っていても読めない。
 *
 * @param sources - 比較と画像の取り方
 * @returns session
 */
export function createSession(sources: SessionSources): Session {
  const held = new Map<string, Promise<Buffer>>();
  let current: { readonly comparison: Comparison; readonly listed: ReadonlySet<string> } | null =
    null;
  let latest = 0;

  return {
    open: async (pullRequest) => {
      const turn = ++latest;
      const comparison = await sources.comparison(pullRequest).catch((error: unknown) => {
        if (turn === latest) throw error;
      });
      if (comparison === undefined || turn !== latest) return "superseded";

      const listed = new Set(
        comparison.images.flatMap(({ before, after }) =>
          [before, after].filter((sha) => sha !== null),
        ),
      );
      for (const sha of held.keys()) if (!listed.has(sha)) held.delete(sha);
      current = { comparison, listed };

      return { comparison, opening: turn };
    },
    image: async (key, sha) => {
      if (current?.comparison.key !== key) return "switched";
      if (!current.listed.has(sha)) return "unlisted";

      const known = held.get(sha);
      if (known !== undefined) return known;

      const loading = sources.image(sha);
      held.set(sha, loading);
      loading.catch(() => {
        if (held.get(sha) === loading) held.delete(sha);
      });

      return loading;
    },
    opened: (key) => (current?.comparison.key === key ? current.comparison : null),
    release: (opening) => {
      if (opening !== latest) return;
      latest += 1;
      current = null;
      held.clear();
    },
  };
}
