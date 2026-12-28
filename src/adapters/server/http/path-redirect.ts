/**
 * 自分のアプリの中の行き先へ、パスだけで送る応答を組む。
 *
 * @remarks
 * `Location` に host を入れない。要求の URL の host は、プロキシの後ろでは内側の名前になる。パスだけなら、
 * ブラウザが自分の開いている host で補う。
 *
 * 復帰先のように外から来た値は、呼び出し側で検証してから渡す。ここで断るのは、パスの形をしていない値だけである。
 *
 * @param path - `/` で始まるパス。クエリとフラグメントを含められる
 * @param status - 302、または POST の後を GET にする 303
 * @returns `path` へ送る応答
 * @throws `path` が `/` で始まらないとき、別の host と読まれる `//` か `/\` で始まるとき、制御文字を含むとき
 */
export function redirectToPath(path: string, status: 302 | 303): Response {
  if (!/^\/(?![/\\])\P{Cc}*$/u.test(path)) {
    throw new Error("行き先が、アプリの中のパスではありません");
  }

  return new Response(null, { status, headers: { Location: path } });
}
