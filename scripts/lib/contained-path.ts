// リポジトリの中にあると確かめたパス。固定の道具の読み書きは、すべてここを通す。
//
// 呼び出し側ごとに確かめると、入口が増えたときに確かめ忘れた 1 つから外へ届く。行き先を外から
// 渡せない型にして、確かめていないパスでは読むことも書くこともできないようにする。
import fs from "node:fs";
import path from "node:path";

import { isOutsideRoot } from "./path-containment.js";

const FILE_MODE = 0o644;

/** 確かめ終えたことの印。このファイルの外からは渡せない。 */
const VERIFIED: unique symbol = Symbol("verified");

/** パスに置かれているものの種類。`absent` は、何も置かれていないこと。 */
export type PathKind = "file" | "directory" | "other" | "absent";

/** {@link ContainedPath} を作る材料。 */
type Followed = {
  readonly place: string;
  readonly target: string;
  readonly kind: PathKind;
  readonly isLink: boolean;
};

/**
 * リンクをたどり終え、リポジトリの中にあると確かめたパス。
 *
 * @remarks
 * 作れるのは {@link ContainedPath.follow} だけです。型の断定で作ろうとすると、印を渡せずに落ちるか、
 * `#target` を持たない値になって読み書きが落ちます。
 */
export class ContainedPath {
  /** 置かれているパス。報告に使う。 */
  readonly place: string;
  /** 行き先に置かれているものの種類。 */
  readonly kind: PathKind;
  /** 置かれているもの自体がリンクか。途中のディレクトリがリンクでも偽。 */
  readonly isLink: boolean;
  readonly #root: string;
  readonly #target: string;

  private constructor(
    verified: typeof VERIFIED,
    root: string,
    { place, target, kind, isLink }: Followed,
  ) {
    if (verified !== VERIFIED) throw new Error("確かめていないパスは使えません");

    this.place = place;
    this.kind = kind;
    this.isLink = isLink;
    this.#root = root;
    this.#target = target;
  }

  /**
   * リンクをたどり、行き先がリポジトリの中にあることを確かめる。
   *
   * @remarks
   * 行き先は OS に決めさせます。`fs.realpathSync` は `..` をリンクより先に畳むことがあり、読み書きが
   * 実際に届くファイルと違う場所を返しうるためです。
   *
   * 何も置かれていなければ、置かれている親まで戻って確かめます。
   *
   * @param root - リポジトリのルート
   * @param place - 調べるパス
   * @returns 確かめたパス
   * @throws リンクをたどれないか、行き先がリポジトリの外にあるとき
   */
  static follow(root: string, place: string): ContainedPath {
    const stats = tracing(place, () => fs.lstatSync(place, { throwIfNoEntry: false }));

    if (stats === undefined) {
      const parent = ContainedPath.follow(root, path.dirname(place));
      const target = path.join(parent.#target, path.basename(place));

      return new ContainedPath(VERIFIED, root, { place, target, kind: "absent", isLink: false });
    }

    const target = tracing(place, () => fs.realpathSync.native(place));
    if (isOutsideRoot(fs.realpathSync.native(root), target)) {
      throw new Error(
        `${place}: リンクの先がリポジトリの外にあります。リポジトリの中に置いてください`,
      );
    }

    return new ContainedPath(VERIFIED, root, {
      place,
      target,
      kind: kindOf(fs.statSync(target)),
      isLink: stats.isSymbolicLink(),
    });
  }

  /**
   * 同じ行き先を指すかを比べるための鍵。
   *
   * @returns 行き先ごとに決まる文字列
   */
  get identity(): string {
    return this.#target;
  }

  /**
   * 内容を読む。
   *
   * @returns ファイルの内容
   * @throws 読めないとき
   */
  read(): string {
    return fs.readFileSync(this.#target, "utf8");
  }

  /**
   * 内容を書く。無ければ作る。
   *
   * @param content - 書く内容
   * @throws 書けないとき
   */
  write(content: string): void {
    fs.writeFileSync(this.#target, content, { mode: FILE_MODE });
  }

  /**
   * ディレクトリの直下に置かれている名前を並べる。
   *
   * @returns 名前。何も置かれていなければ空
   * @throws ディレクトリでないものが置かれているとき
   */
  names(): string[] {
    return this.kind === "absent" ? [] : fs.readdirSync(this.#target);
  }

  /**
   * 直下のパスを、同じように確かめて返す。
   *
   * @param name - 直下の名前
   * @returns 確かめたパス
   * @throws リンクをたどれないか、行き先がリポジトリの外にあるとき
   */
  child(name: string): ContainedPath {
    return ContainedPath.follow(this.#root, path.join(this.place, name));
  }
}

/**
 * パスをたどり、たどれなければ場所を添えて落とす。
 *
 * @param place - たどるパス
 * @param trace - たどる処理
 * @returns たどった結果
 * @throws リンクが切れているか、輪になっているなど、たどれないとき
 */
function tracing<Result>(place: string, trace: () => Result): Result {
  try {
    return trace();
  } catch (e) {
    throw new Error(`${place}: リンクの先をたどれません。リンクを直すか、外してください`, {
      cause: e,
    });
  }
}

/**
 * 置かれているものの種類を返す。
 *
 * @param stats - 調べた結果
 * @returns 種類
 */
function kindOf(stats: fs.Stats): PathKind {
  if (stats.isFile()) return "file";

  return stats.isDirectory() ? "directory" : "other";
}
