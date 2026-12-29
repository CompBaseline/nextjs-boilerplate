// リポジトリの中にあると確かめたパス。固定の道具の読み書きは、すべてここを通す。
//
// 呼び出し側ごとに確かめると、入口が増えたときに確かめ忘れた 1 つから外へ届く。行き先を外から
// 渡せない型にして、確かめていないパスでは読むことも書くこともできないようにする。
import fs from "node:fs";
import path from "node:path";

import { isOutsideRoot } from "./path-containment.js";

const FILE_MODE = 0o644;

const { O_CREAT, O_EXCL, O_NOFOLLOW, O_RDONLY, O_TRUNC, O_WRONLY } = fs.constants;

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
   * リンクの行き先は OS に決めさせます。`fs.realpathSync` は `..` をリンクより先に畳むことがあり、
   * 読み書きが実際に届くファイルと違う場所を返しうるためです。
   *
   * リンクでなければ、行き先は親の行き先の直下です。名前をもう一度たどると、その間にリンクへ
   * 置き換わったものを、リンクでないまま受け入れます。
   *
   * @param root - リポジトリのルート
   * @param place - 調べるパス
   * @returns 確かめたパス
   * @throws パスに `..` が含まれるか、リンクをたどれないか、行き先がリポジトリの外にあるとき
   */
  static follow(root: string, place: string): ContainedPath {
    // 何も置かれていない場所の後の `..` は、たどらずに畳むしかなく、その先のリンクを見落とす。
    if (place.split(path.sep).includes("..")) {
      throw new Error(`${place}: パスに .. を含めないでください`);
    }

    // 末尾に `/` が付いたままだと、OS がリンクをたどり、リンクでないものに見える。
    const entry = [path.dirname(place), path.basename(place)].join(path.sep);
    const stats = tracing(place, () => fs.lstatSync(entry, { throwIfNoEntry: false }));
    const isLink = stats?.isSymbolicLink() ?? false;
    const target = isLink
      ? tracing(place, () => fs.realpathSync.native(entry))
      : path.join(realParentOf(place), path.basename(place));

    if (isOutsideRoot(fs.realpathSync.native(root), target)) {
      throw new Error(
        `${place}: リポジトリの外を指しています。リンクなら、行き先をリポジトリの中にしてください`,
      );
    }

    return new ContainedPath(VERIFIED, root, {
      place,
      target,
      kind: kindOf(isLink ? fs.lstatSync(target) : stats),
      isLink,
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
   * @throws 読めないか、確かめた後にリンクへ置き換わっているとき
   */
  read(): string {
    return withOpen(this.#target, O_RDONLY | O_NOFOLLOW, (file) => fs.readFileSync(file, "utf8"));
  }

  /**
   * 内容を書く。確かめたときに何も置かれていなければ、作る。
   *
   * @param content - 書く内容
   * @throws 書けないか、確かめた後に、リンクへ置き換わるか、無かった場所へ何かが置かれているとき
   */
  write(content: string): void {
    const missing = this.kind === "absent" ? O_CREAT | O_EXCL : O_TRUNC;

    withOpen(this.#target, O_WRONLY | O_NOFOLLOW | missing, (file) => {
      fs.writeFileSync(file, content);
    });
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
   * @throws 名前に `..` が含まれるか、リンクをたどれないか、行き先がリポジトリの外にあるとき
   */
  child(name: string): ContainedPath {
    return ContainedPath.follow(this.#root, [this.place, name].join(path.sep));
  }
}

/**
 * ファイルを開いて使い、必ず閉じる。
 *
 * @param target - 開くパス
 * @param flags - 開き方
 * @param use - 開いたファイルを使う処理
 * @returns 処理の結果
 * @throws 開けないとき、処理が失敗したとき
 */
function withOpen<Result>(target: string, flags: number, use: (file: number) => Result): Result {
  const file = fs.openSync(target, flags, FILE_MODE);
  try {
    return use(file);
  } finally {
    fs.closeSync(file);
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
  } catch (error) {
    throw new Error(`${place}: リンクの先をたどれません。リンクを直すか、外してください`, {
      cause: error,
    });
  }
}

/**
 * 親ディレクトリの行き先を返す。
 *
 * @param place - 調べるパス
 * @returns 親の行き先。親も置かれていなければ、置かれている祖先の行き先に、残りの名前を続けたもの
 * @throws 途中のリンクをたどれないとき
 */
function realParentOf(place: string): string {
  const parent = path.dirname(place);
  const stats = tracing(parent, () => fs.lstatSync(parent, { throwIfNoEntry: false }));

  return stats === undefined
    ? path.join(realParentOf(parent), path.basename(parent))
    : tracing(parent, () => fs.realpathSync.native(parent));
}

/**
 * 置かれているものの種類を返す。
 *
 * @param stats - 調べた結果。何も置かれていなければ `undefined`
 * @returns 種類
 */
function kindOf(stats: fs.Stats | undefined): PathKind {
  if (stats === undefined) return "absent";
  if (stats.isFile()) return "file";

  return stats.isDirectory() ? "directory" : "other";
}
