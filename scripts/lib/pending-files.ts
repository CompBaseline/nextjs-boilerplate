// 複数のファイルを読み切ってから、変わったものだけをまとめて書く。
import type { ContainedPath } from "./contained-path.js";

/** 読んだファイル 1 つの内容。 */
type Entry = {
  readonly file: ContainedPath;
  /** 読んだときの内容。 */
  readonly before: string;
  /** いまの内容。 */
  after: string;
  /** このファイルが渡されたときのパス。 */
  readonly places: Set<string>;
};

/**
 * 読んだ内容と、これから書く内容の控え。
 *
 * @remarks
 * 複数のリンクが同じファイルを指すときは 1 つに畳みます。別々に持つと、後の書き込みが先の変更を
 * 消します。
 */
export class PendingFiles {
  readonly #entries = new Map<string, Entry>();

  /**
   * いまの内容を返す。初めてならファイルから読む。
   *
   * @param file - 読むファイル
   * @returns ここまでの変更を含む内容
   * @throws 読めないとき
   */
  read(file: ContainedPath): string {
    return this.#entryOf(file).after;
  }

  /**
   * 内容を差し替える。ファイルには {@link PendingFiles.write} まで書かない。
   *
   * @param file - 差し替えるファイル
   * @param content - 新しい内容
   * @throws 初めてのファイルを読めないとき
   */
  replace(file: ContainedPath, content: string): void {
    this.#entryOf(file).after = content;
  }

  /**
   * 内容が変わったファイルの、置かれているパスを並べる。
   *
   * @returns パス。同じファイルを指すものはすべて含む
   */
  changedPlaces(): string[] {
    return this.#changed().flatMap(({ places }) => [...places]);
  }

  /**
   * 内容が変わったファイルを、1 つにつき 1 度だけ書く。
   *
   * @throws 書けないとき
   */
  write(): void {
    for (const { file, after } of this.#changed()) file.write(after);
  }

  /**
   * 内容が変わったファイルを返す。
   *
   * @returns 変わったファイル
   */
  #changed(): Entry[] {
    return [...this.#entries.values()].filter(({ before, after }) => before !== after);
  }

  /**
   * ファイルの控えを返す。無ければ読んで作る。
   *
   * @param file - ファイル
   * @returns 控え
   */
  #entryOf(file: ContainedPath): Entry {
    const entry = this.#entries.get(file.identity) ?? newEntry(file);
    entry.places.add(file.place);
    this.#entries.set(file.identity, entry);

    return entry;
  }
}

/**
 * ファイルを読み、まだ変わっていない控えを作る。
 *
 * @param file - ファイル
 * @returns 控え
 * @throws 読めないとき
 */
function newEntry(file: ContainedPath): Entry {
  const content = file.read();

  return { file, before: content, after: content, places: new Set() };
}
