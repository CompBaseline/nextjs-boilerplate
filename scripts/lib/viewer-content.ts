import { posix } from "node:path";

import ts from "typescript";

/** 人の中身を見せる立場。 */
type ViewedAs = "person" | "admin";

/** 人の区画として認めるコンポーネント。 */
export type Area = {
  readonly module: string;
  readonly name: string;
  /** `viewedAs` に、この値をその場に書いていることも求める。 */
  readonly viewedAs?: ViewedAs;
};

/** 中身を区画に入れて出すと決めた関数。 */
export type Enclosure = {
  readonly file: string;
  readonly name: string;
  readonly areas: readonly Area[];
  /** 入口がこの関数を置く数。省けば数えない。 */
  readonly uses?: number;
  /** 区画に入れずに出してよい式と、その理由。 */
  readonly bare?: { readonly name: string; readonly when: string; readonly reason: string };
};

/** 区画の外に置いてよい、`src/components` の外の部品と、その理由。 */
export type BarePart = {
  readonly module: string;
  /** 元の export の名前。既定の export は `default` と書く。 */
  readonly name: string;
  readonly reason: string;
};

/**
 * 入口の分類。
 *
 * @remarks
 * `public` の理由が正しいかは、この検査では分かりません。レビューする人が読みます。
 */
export type EntryRule =
  | {
      readonly kind: "personal";
      readonly viewedAs: ViewedAs;
      readonly bareParts?: readonly BarePart[];
      readonly headingEnclosures?: readonly Enclosure[];
    }
  | { readonly kind: "nothing" }
  | {
      readonly kind: "enclosed";
      readonly enclosures: readonly Enclosure[];
      readonly bareParts?: readonly BarePart[];
    }
  | { readonly kind: "public"; readonly reason: string };

/** リポジトリの根からのパスで、ファイルの中身を読む。無ければ `null`。 */
export type ReadSource = (path: string) => string | null;

/** import した名前の、元のモジュールと元の名前。 */
type Imported = { readonly module: string; readonly name: string };

const APP_DIR = "src/app/";
const ENTRY_FILE = /^(page|layout|default|template)(\.dev)?\.tsx?$/;
const PERSONAL_PAGE_MODULE = "src/app/personal-page";
const PERSONAL_PAGE_FACTORIES: ReadonlySet<string> = new Set(["personalPage", "personalSlot"]);
const COMPONENTS_PREFIX = "src/components/";
const FEATURES_PREFIX = "src/features/";

/**
 * 画面の入口になるファイルか。
 *
 * @param path - リポジトリの根からのパス
 * @returns 入口なら true
 */
export function isEntryFile(path: string): boolean {
  return path.startsWith(APP_DIR) && ENTRY_FILE.test(posix.basename(path));
}

/**
 * 入口が受け持つ URL を導く。route group と並列ルートの名前は URL に出ない。
 *
 * @param path - 入口のパス
 * @returns 動的な区間を `[id]` のまま残した URL
 */
export function toEntryUrl(path: string): string {
  const segments = posix
    .dirname(path)
    .slice(APP_DIR.length)
    .split("/")
    .filter((segment) => segment !== "" && !/^[(@]/.test(segment));

  return `/${segments.join("/")}`;
}

/**
 * TSX の module として構文木を作る。
 *
 * @remarks
 * import も export も無い中身は script として読まれ、`await (save)(x)` の `await` が関数の名前になります。
 * そのときは、空の export を足して読み直します。
 *
 * @param path - ファイルのパス
 * @param content - ファイルの中身
 * @returns 親をたどれる構文木
 */
function parse(path: string, content: string): ts.SourceFile {
  /**
   * 中身を、そのまま構文木にする。
   *
   * @param text - 読む中身
   * @returns 構文木
   */
  const read = (text: string) =>
    ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const source = read(content);

  return ts.isExternalModule(source) ? source : read(`${content}\nexport {};`);
}

/**
 * import の指定を、拡張子の無いリポジトリの根からのパスへ直す。
 *
 * @param importer - import を書いたファイルのパス
 * @param specifier - import の指定
 * @returns 直したパス。パッケージの名前はそのまま返す
 */
function toModulePath(importer: string, specifier: string): string {
  if (specifier.startsWith("@/")) return `src/${specifier.slice(2)}`;
  if (specifier.startsWith(".")) return posix.join(posix.dirname(importer), specifier);

  return specifier;
}

/**
 * ファイルのパスを、import の指定と比べられる形にする。
 *
 * @param file - ファイルのパス
 * @returns 拡張子を除いたパス
 */
function moduleOf(file: string): string {
  return file.replace(/\.tsx?$/, "");
}

/**
 * import を、使う側の名前で引けるようにする。名前空間の import は拾わない。
 *
 * @param source - 読むファイル
 * @returns 使う側の名前から元の名前への対応
 */
function readImports(source: ts.SourceFile): ReadonlyMap<string, Imported> {
  const imports = new Map<string, Imported>();

  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }

    const module = toModulePath(source.fileName, statement.moduleSpecifier.text);
    const main = statement.importClause?.name;
    if (main !== undefined) imports.set(main.text, { module, name: "default" });

    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;

    for (const { name, propertyName } of bindings.elements) {
      imports.set(name.text, { module, name: (propertyName ?? name).text });
    }
  }

  return imports;
}

/**
 * 式を囲む括弧を外す。
 *
 * @param node - 外す式
 * @returns 括弧の内側の式
 */
function unwrap(node: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node;
}

/**
 * ファイルの直下に `const` で置いた値を探す。
 *
 * @param source - 読むファイル
 * @param name - 値の名前
 * @returns 値の式。無ければ `null`
 */
function findConstant(source: ts.SourceFile, name: string): ts.Expression | null {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const { declarationList } = statement;
    if (declarationList.getFirstToken(source)?.kind !== ts.SyntaxKind.ConstKeyword) continue;
    const found = declarationList.declarations.find(
      (declaration) => declaration.name.getText() === name,
    );
    if (found?.initializer !== undefined) return unwrap(found.initializer);
  }

  return null;
}

/**
 * `export default` の式か関数を探す。名前を出していれば、同じファイルの `const` の値までたどる。
 *
 * @param source - 読むファイル
 * @returns 見つけた物。無ければ `null`
 */
function findDefaultExport(source: ts.SourceFile): ts.Expression | ts.FunctionDeclaration | null {
  for (const statement of source.statements) {
    if (ts.isExportAssignment(statement)) {
      const exported = unwrap(statement.expression);

      return ts.isIdentifier(exported) ? findConstant(source, exported.text) : exported;
    }
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.DefaultKeyword)
    ) {
      return statement;
    }
  }

  return null;
}

/**
 * JSX の開始タグの名前を読む。
 *
 * @param node - 調べるノード
 * @returns タグの名前。開始タグでなければ `null`
 */
function tagNameOf(node: ts.Node): string | null {
  return ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)
    ? node.tagName.getText()
    : null;
}

/**
 * `null` と書いた所か。
 *
 * @param node - 調べるノード
 * @returns `null` なら true
 */
function isNull(node: ts.Node): boolean {
  return node.kind === ts.SyntaxKind.NullKeyword;
}

/**
 * その場に書いた固定の値か。JSX は、中の値を見ずに固定とみなす。
 *
 * @param node - 調べる式
 * @returns `null`、文字列、JSX なら true
 */
function isFixedValue(node: ts.Expression): boolean {
  const value = unwrap(node);

  return (
    isNull(value) ||
    ts.isStringLiteralLike(value) ||
    ts.isJsxElement(value) ||
    ts.isJsxSelfClosingElement(value) ||
    ts.isJsxFragment(value)
  );
}

/**
 * その場に書いた真偽か数か。
 *
 * @param node - 調べる式
 * @returns `true`、`false`、符号の付いた数も含めて、数なら true
 */
function isFixedScalar(node: ts.Expression): boolean {
  const value = unwrap(node);
  if (ts.isPrefixUnaryExpression(value)) return ts.isNumericLiteral(value.operand);

  return (
    value.kind === ts.SyntaxKind.TrueKeyword ||
    value.kind === ts.SyntaxKind.FalseKeyword ||
    ts.isNumericLiteral(value)
  );
}

/**
 * HTML の要素へ、その場に書いた固定の値を渡しているか。
 *
 * @param attribute - 調べる属性
 * @returns 値を書いていないか、固定の値なら true。まとめて渡す所は false
 */
function isFixedAttribute(attribute: ts.JsxAttributeLike): boolean {
  if (ts.isJsxSpreadAttribute(attribute)) return false;
  const { initializer } = attribute;
  if (initializer === undefined || !ts.isJsxExpression(initializer)) return true;

  return (
    initializer.expression !== undefined &&
    (isFixedValue(initializer.expression) || isFixedScalar(initializer.expression))
  );
}

/**
 * 関数式を、それと同じ名前の変数へ入れているか。
 *
 * @param node - 調べるノード
 * @returns 変数の名前と、関数式自身の名前が同じなら true
 */
function isNamedAsVariable(node: ts.Node): boolean {
  return (
    ts.isFunctionExpression(node) &&
    ts.isVariableDeclaration(node.parent) &&
    node.parent.name.getText() === node.name?.text
  );
}

/**
 * 中で宣言している名前を集める。
 *
 * @param root - 調べる範囲
 * @returns 変数、引数、関数、class の名前。同じ名前の変数へ入れた関数式は、1 つに数える
 */
function listDeclaredNames(root: ts.Node): readonly string[] {
  const names: string[] = [];
  /**
   * 宣言の名前を、子までたどって加える。
   *
   * @param node - 調べるノード
   */
  const visit = (node: ts.Node): void => {
    const isNamed =
      ts.isVariableDeclaration(node) ||
      ts.isParameter(node) ||
      ts.isBindingElement(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isClassDeclaration(node);
    if (
      isNamed &&
      node.name !== undefined &&
      ts.isIdentifier(node.name) &&
      !isNamedAsVariable(node)
    ) {
      names.push(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(root);

  return names;
}

/**
 * HTML の要素か。点の付いた名前は、小文字で始まっていても部品として扱う。
 *
 * @param tag - タグの名前
 * @returns HTML の要素なら true
 */
function isHtmlTag(tag: string): boolean {
  return /^[a-z][a-z0-9-]*$/.test(tag);
}

/**
 * 区画の外に置いてよい部品か。
 *
 * @param tag - 部品の名前
 * @param imports - 入口の import
 * @param parts - 置いてよいと決めた部品
 * @returns `src/components` の部品、`Suspense`、決めた部品のどれかなら true
 */
function isBarePart(
  tag: string,
  imports: ReadonlyMap<string, Imported>,
  parts: readonly { readonly module: string; readonly name: string }[],
): boolean {
  const imported = imports.get(tag);
  if (imported === undefined) return false;

  return (
    imported.module.startsWith(COMPONENTS_PREFIX) ||
    (imported.module === "react" && imported.name === "Suspense") ||
    parts.some(({ module, name }) => imported.module === module && imported.name === name)
  );
}

/**
 * 読み込んだ名前が、固定の文を入れた定数か。
 *
 * @param node - 調べる式
 * @param imports - 入口の import
 * @param read - ファイルの中身を読む関数
 * @returns 読み込み元が、固定の文を直下の `const` に入れていれば true
 */
function isFixedImport(
  node: ts.Expression,
  imports: ReadonlyMap<string, Imported>,
  read: ReadSource,
): boolean {
  const imported = ts.isIdentifier(node) ? imports.get(node.text) : undefined;
  if (imported === undefined) return false;

  const file = `${imported.module}.ts`;
  const content = read(file);
  const value = content === null ? null : findConstant(parse(file, content), imported.name);

  return value !== null && ts.isStringLiteralLike(value);
}

/**
 * 区画の外へ出す物に、人の値を運び得る物が無いかを見る。
 *
 * @remarks
 * 属性には、数と真偽、固定の文を入れた定数も渡せます。
 *
 * @param label - 問題に書く、出す物の呼び名
 * @param shown - 出す物の式
 * @param isAllowed - 置いてよい部品か
 * @param isConstant - 固定の文を入れた定数か
 * @returns 見つけた問題
 */
function checkFixed(
  label: string,
  shown: ts.Expression,
  isAllowed: (tag: string) => boolean,
  isConstant: (value: ts.Expression) => boolean,
): string[] {
  if (!isFixedValue(shown)) return [`${label}が、その場に書いた固定の物ではありません`];

  const problems: string[] = [];
  /**
   * 部品、まとめて渡す所、埋め込んだ値を、子までたどって調べる。
   *
   * @param node - 調べるノード
   */
  const visit = (node: ts.Node): void => {
    const tag = tagNameOf(node);
    if (tag !== null && !isHtmlTag(tag) && !isAllowed(tag)) {
      problems.push(`${label}に、区画の外へ出してよいと決めていない ${tag} があります`);
    }
    if (ts.isJsxSpreadAttribute(node)) problems.push(`${label}に、値をまとめて渡す所があります`);
    if (
      ts.isJsxExpression(node) &&
      node.expression !== undefined &&
      !isFixedValue(node.expression) &&
      !(
        ts.isJsxAttribute(node.parent) &&
        (isFixedScalar(node.expression) || isConstant(node.expression))
      )
    ) {
      problems.push(`${label}に、固定の文ではない値 ${node.expression.getText()} があります`);
    }
    ts.forEachChild(node, visit);
  };
  visit(shown);

  return problems;
}

/**
 * 設定の名前を読む。
 *
 * @param name - 名前のノード
 * @returns 名前。式で計算していれば `null`
 */
function keyOf(name: ts.PropertyName): string | null {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null;
}

/**
 * その場に書いた設定を、名前と値の組で読む。
 *
 * @param parts - 設定のオブジェクト
 * @returns 名前と値。その場に書いていない物があれば `null`
 */
function readParts(parts: ts.ObjectLiteralExpression): ReadonlyMap<string, ts.Expression> | null {
  const values = new Map<string, ts.Expression>();
  for (const property of parts.properties) {
    if (!ts.isPropertyAssignment(property)) return null;
    const key = keyOf(property.name);
    if (key === null) return null;
    values.set(key, property.initializer);
  }

  return values;
}

/**
 * 人の中身を持つ入口が、決めた組み立て方で書かれているかを見る。
 *
 * @param source - 入口
 * @param rule - 入口の分類
 * @param read - ファイルの中身を読む関数
 * @returns 見つけた問題
 */
function checkPersonal(
  source: ts.SourceFile,
  rule: Extract<EntryRule, { kind: "personal" }>,
  read: ReadSource,
): string[] {
  const imports = readImports(source);
  const call = findDefaultExport(source);
  const factory =
    call !== null && ts.isCallExpression(call) ? imports.get(call.expression.getText()) : undefined;
  const parts = call !== null && ts.isCallExpression(call) ? call.arguments[0] : undefined;

  if (
    factory?.module !== PERSONAL_PAGE_MODULE ||
    !PERSONAL_PAGE_FACTORIES.has(factory.name) ||
    parts === undefined ||
    !ts.isObjectLiteralExpression(parts)
  ) {
    return ["`export default` が、`personalPage` か `personalSlot` の呼び出しではありません"];
  }

  const values = readParts(parts);
  if (values === null) {
    return [`\`${factory.name}\` に渡す物は、名前と値をその場に書いてください`];
  }

  const viewedAs = values.get("viewedAs");
  const problems =
    viewedAs !== undefined && ts.isStringLiteral(viewedAs) && viewedAs.text === rule.viewedAs
      ? []
      : [`\`viewedAs\` が "${rule.viewedAs}" ではありません`];
  const heading = values.get("heading");
  const fallback = values.get("fallback");
  if (heading === undefined && factory.name === "personalPage") {
    problems.push("`heading` がありません。見出しが無ければ null と書いてください");
  }
  if (fallback === undefined) {
    problems.push("`fallback` がありません。待つ間に何も出さなければ null と書いてください");
  }

  /**
   * 固定の文を入れた定数か。
   *
   * @param value - 調べる式
   * @returns 読み込んだ定数なら true
   */
  const isConstant = (value: ts.Expression) => isFixedImport(value, imports, read);
  const headingParts = [
    ...(rule.bareParts ?? []),
    ...(rule.headingEnclosures ?? []).map(({ file, name }) => ({ module: moduleOf(file), name })),
  ];
  /**
   * 見出しに置いてよい部品か。
   *
   * @param tag - 部品の名前
   * @returns 置いてよければ true
   */
  const isHeadingPart = (tag: string) => isBarePart(tag, imports, headingParts);
  /**
   * 待つ間に出してよい部品か。feature の部品も認める。
   *
   * @param tag - 部品の名前
   * @returns 置いてよければ true
   */
  const isFallbackPart = (tag: string) =>
    isBarePart(tag, imports, []) || imports.get(tag)?.module.startsWith(FEATURES_PREFIX) === true;

  return [
    ...problems,
    ...(heading === undefined ? [] : checkFixed("見出し", heading, isHeadingPart, isConstant)),
    ...(fallback === undefined
      ? []
      : checkFixed("待つ間の姿", fallback, isFallbackPart, isConstant)),
  ];
}

/**
 * 入口が `null` を返すだけかを見る。
 *
 * @param source - 入口
 * @returns 見つけた問題
 */
function checkNothing(source: ts.SourceFile): string[] {
  const entry = findDefaultExport(source);
  const statements =
    entry !== null && ts.isFunctionDeclaration(entry) ? entry.body?.statements : [];
  const [only] = statements ?? [];
  const isNothing =
    statements?.length === 1 &&
    only !== undefined &&
    ts.isReturnStatement(only) &&
    only.expression !== undefined &&
    isNull(unwrap(only.expression));

  return isNothing ? [] : ["何も出さない入口なのに、`return null` のほかの文があります"];
}

/**
 * 名前の付いた関数の本体を、入れ子の中まで探す。
 *
 * @param root - 探し始めるノード
 * @param name - 関数の名前
 * @returns 本体。無ければ `null`
 */
function findFunctionBody(root: ts.Node, name: string): ts.ConciseBody | null {
  let found: ts.ConciseBody | null = null;
  /**
   * 関数宣言と、関数を入れた変数を調べる。
   *
   * @param node - 調べるノード
   */
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node.body ?? null;
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText() === name &&
      node.initializer !== undefined &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      found = node.initializer.body;
    }
    ts.forEachChild(node, visit);
  };
  visit(root);

  return found;
}

/**
 * 関数が返し得る式を、条件式の枝に分けて集める。`&&` や変数の中身までは分けない。
 *
 * @param body - 関数の本体
 * @returns 返し得る式
 */
function listOutcomes(body: ts.ConciseBody): readonly ts.Expression[] {
  const outcomes: ts.Expression[] = [];
  /**
   * 条件式なら枝に分け、そうでなければ加える。
   *
   * @param node - 返す式
   */
  const split = (node: ts.Expression): void => {
    const value = unwrap(node);
    if (ts.isConditionalExpression(value)) {
      split(value.whenTrue);
      split(value.whenFalse);
    } else {
      outcomes.push(value);
    }
  };
  /**
   * 内側の関数に入らずに、`return` を集める。
   *
   * @param node - 調べるノード
   */
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression !== undefined) split(node.expression);
    ts.forEachChild(node, visit);
  };

  if (ts.isBlock(body)) visit(body);
  else split(body);

  return outcomes;
}

/**
 * 式を返すのが、決めた条件のときだけか。
 *
 * @param outcome - 返す式
 * @param when - 条件の書き方
 * @returns その条件の `if` の中で返していれば true
 */
function isGuarded(outcome: ts.Node, when: string): boolean {
  const { parent } = outcome;
  if (ts.isIfStatement(parent)) {
    return parent.thenStatement === outcome && parent.expression.getText() === when;
  }

  return (
    (ts.isReturnStatement(parent) || ts.isBlock(parent) || ts.isParenthesizedExpression(parent)) &&
    isGuarded(parent, when)
  );
}

/**
 * 要素が、空白と、空の式と、空白だけの文字列の式のほかに子を持つか。
 *
 * @param element - 調べる要素
 * @returns 子があれば true
 */
function hasContent(element: ts.JsxElement): boolean {
  return element.children.some((child) => {
    const shown = ts.isJsxExpression(child) ? child.expression : child;
    if (shown === undefined) return false;

    return !((ts.isJsxText(shown) || ts.isStringLiteralLike(shown)) && shown.text.trim() === "");
  });
}

/**
 * 中身のある人の区画か。
 *
 * @param node - 調べる式
 * @param areas - 認める区画
 * @param imports - その式があるファイルの import
 * @returns 認める区画のどれかなら true
 */
function isAreaElement(
  node: ts.Expression,
  areas: readonly Area[],
  imports: ReadonlyMap<string, Imported>,
): boolean {
  if (!ts.isJsxElement(node) || !hasContent(node)) return false;

  const { tagName, attributes } = node.openingElement;
  const imported = imports.get(tagName.getText());

  return areas.some(
    ({ module, name, viewedAs }) =>
      imported?.module === module &&
      imported.name === name &&
      (viewedAs === undefined ||
        attributes.properties.some(
          (attribute) => attribute.getText() === `viewedAs="${viewedAs}"`,
        )),
  );
}

/**
 * 部品として置いた所と、値としてそのまま渡した所を数える。
 *
 * @param source - 数えるファイル
 * @param name - 数える名前
 * @returns 置いた数
 */
function countUses(source: ts.SourceFile, name: string): number {
  let uses = 0;
  /**
   * 置いた所を、子までたどって数える。
   *
   * @param node - 調べるノード
   */
  const visit = (node: ts.Node): void => {
    if (tagNameOf(node) === name) uses += 1;
    if (ts.isJsxExpression(node) && node.expression?.getText() === name) uses += 1;
    ts.forEachChild(node, visit);
  };
  visit(source);

  return uses;
}

/**
 * 決めた関数が、出す物をすべて区画に入れ、入口に決めた数だけ置かれているかを見る。
 *
 * @param entry - 入口
 * @param enclosure - 調べる関数の決まり
 * @param read - ファイルの読み方
 * @returns 見つけた問題
 */
function checkEnclosure(
  entry: ts.SourceFile,
  { file, name, areas, uses, bare }: Enclosure,
  read: ReadSource,
): string[] {
  const content = read(file);
  const source = content === null ? null : parse(file, content);
  const body = source === null ? null : findFunctionBody(source, name);
  if (source === null || body === null) return [`${file} に ${name} がありません`];

  const imports = readImports(source);
  const declared = listDeclaredNames(source);
  const hidden = [...imports].filter(
    ([local, imported]) =>
      declared.includes(local) &&
      areas.some((area) => imported.module === area.module && imported.name === area.name),
  );
  const problems = hidden.map(
    ([local]) => `${file} で、読み込んだ ${local} と同じ名前を宣言しています`,
  );
  if (declared.filter((other) => other === name).length > 1) {
    problems.push(`${file} で、${name} と同じ名前を 2 つ以上宣言しています`);
  }
  const shown = listOutcomes(body).filter((outcome) => !isNull(outcome));
  const enclosed = shown.filter((outcome) => isAreaElement(outcome, areas, imports));
  const loose = shown.filter(
    (outcome) =>
      !enclosed.includes(outcome) &&
      (bare === undefined || outcome.getText() !== bare.name || !isGuarded(outcome, bare.when)),
  );
  if (enclosed.length === 0 || loose.length > 0) {
    problems.push(`${file} の ${name} が、区画に入れずに出す物を持っています`);
  }

  if (uses === undefined) return problems;

  const placed =
    file === entry.fileName
      ? [name]
      : [...readImports(entry)].flatMap(([local, imported]) =>
          imported.module === moduleOf(file) && imported.name === name ? [local] : [],
        );
  if (placed.reduce((total, local) => total + countUses(entry, local), 0) !== uses) {
    problems.push(`${file} の ${name} を、${uses} か所に置いていません`);
  }

  return problems;
}

/**
 * 一部だけを区画に入れる入口が、区画の外に、決めた物だけを置いているかを見る。
 *
 * @remarks
 * 部品へ渡す値は見ません。渡してよいことは、部品ごとの理由が受け持ちます。HTML の要素へ渡す値は、
 * 固定の物だけを通します。
 *
 * @param source - 入口
 * @param rule - 入口の分類
 * @returns 見つけた問題
 */
function checkOutside(
  source: ts.SourceFile,
  { enclosures, bareParts = [] }: Extract<EntryRule, { kind: "enclosed" }>,
): string[] {
  if (enclosures.length === 0) return ["区画に入れる物を 1 つも決めていません"];

  const entry = findDefaultExport(source);
  const body =
    entry !== null &&
    (ts.isFunctionDeclaration(entry) || ts.isArrowFunction(entry) || ts.isFunctionExpression(entry))
      ? entry.body
      : undefined;
  if (body === undefined) return ["`export default` の関数を読めません"];

  const imports = readImports(source);
  const own = new Set(
    enclosures.filter(({ file }) => file === source.fileName).map(({ name }) => name),
  );
  const areas = enclosures.flatMap((enclosure) => enclosure.areas);
  const parts = [
    ...bareParts,
    ...enclosures.map(({ file, name }) => ({ module: moduleOf(file), name })),
  ];
  const problems = listOutcomes(body)
    .filter((outcome) => !isFixedValue(outcome))
    .map((outcome) => `区画の外へ、固定の文ではない値 ${outcome.getText()} を返しています`);
  for (const name of new Set(listDeclaredNames(body.parent))) {
    if (imports.has(name)) problems.push(`読み込んだ ${name} と同じ名前を、中で宣言しています`);
  }
  /**
   * 部品と、子に埋め込んだ値を、子までたどって調べる。区画の内側には入らない。
   *
   * @param node - 調べるノード
   */
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) && isAreaElement(node, areas, imports)) return;

    const tag = tagNameOf(node);
    if (tag !== null && !isHtmlTag(tag) && !own.has(tag) && !isBarePart(tag, imports, parts)) {
      problems.push(`区画の外へ出してよいと決めていない ${tag} があります`);
    }
    if (
      ts.isJsxAttributes(node) &&
      isHtmlTag(node.parent.tagName.getText()) &&
      !node.properties.every(isFixedAttribute)
    ) {
      problems.push(`区画の外の ${node.parent.tagName.getText()} に、固定ではない値を渡しています`);
    }
    if (
      ts.isJsxExpression(node) &&
      !ts.isJsxAttribute(node.parent) &&
      node.expression !== undefined &&
      !isFixedValue(node.expression) &&
      node.expression.getText() !== "children"
    ) {
      problems.push(`区画の外に、固定の文ではない値 ${node.expression.getText()} があります`);
    }
    ts.forEachChild(node, visit);
  };
  visit(body);

  return problems;
}

/**
 * 入口が、分類のとおりに書かれているかを見る。
 *
 * @remarks
 * 見るのは構文の形だけです。型も実行時の値も読みません。
 *
 * @param path - 入口のパス
 * @param rule - 入口の分類
 * @param read - ファイルの読み方
 * @returns 見つけた問題。無ければ空
 */
export function checkEntry(path: string, rule: EntryRule, read: ReadSource): string[] {
  const content = read(path);
  if (content === null) return ["一覧にあるのに、ファイルがありません"];

  const source = parse(path, content);
  /**
   * 決まりを順に調べ、問題を 1 つに並べる。
   *
   * @param enclosures - 調べる決まり
   * @returns 見つけた問題
   */
  const checkAll = (enclosures: readonly Enclosure[]) =>
    enclosures.flatMap((enclosure) => checkEnclosure(source, enclosure, read));

  switch (rule.kind) {
    case "personal":
      return [...checkPersonal(source, rule, read), ...checkAll(rule.headingEnclosures ?? [])];
    case "nothing":
      return checkNothing(source);
    case "enclosed":
      return [...checkOutside(source, rule), ...checkAll(rule.enclosures)];
    case "public":
      return [];
  }
}

/** 経路の保護の宣言から見た、入口を開ける人。 */
export type EntryAudience = "anyone" | "signed-in" | "admin";

/**
 * 分類が、見ている人が管理者であることを確かめるか。
 *
 * @param rule - 入口の分類
 * @returns 確かめるか、何も出さなければ true
 */
function isForAdmins(rule: Exclude<EntryRule, { kind: "public" }>): boolean {
  switch (rule.kind) {
    case "personal":
      return rule.viewedAs === "admin";
    case "nothing":
      return true;
    case "enclosed":
      return rule.enclosures.every(({ areas }) =>
        areas.every(({ viewedAs }) => viewedAs === "admin"),
      );
  }
}

/**
 * 経路を開ける人と、入口の分類が食い違っていないかを見る。
 *
 * @param rule - 入口の分類
 * @param audience - 経路を開ける人
 * @returns 見つけた問題。無ければ空
 */
export function checkAudience(rule: EntryRule, audience: EntryAudience): string[] {
  if (audience === "anyone") return [];
  if (rule.kind === "public") {
    return ["ログインした人だけが開ける経路なのに、だれが見ても同じ画面に分類しています"];
  }

  return audience === "admin" && !isForAdmins(rule)
    ? ["管理者だけが開ける経路なのに、管理者であることを確かめない区画に分類しています"]
    : [];
}

/**
 * 送信の結果を受けるファイルが、断られたときに、いまの人をどう確かめるか。
 *
 * @remarks
 * 自分の受ける結果をすべて、`useRefusedResultRecheck` に渡すか `useRecheckOnRefusal` で受けるファイルは、一覧に書きません。
 * 理由が正しいかは、この検査では分かりません。レビューする人が読みます。
 */
export type ReceiverRule = {
  /** 検査が数える、結果を受ける所の数。増えたら、分類を見直してから直す。 */
  readonly receipts: number;
} & (
  | {
      /** 結果を渡した先の、`to` のファイルが確かめる。 */
      readonly kind: "delegated";
      readonly to: string;
    }
  | {
      /** 結果を受けた所で、確かめさせる関数を読んで自分で確かめる。 */
      readonly kind: "checked";
      readonly reason: string;
    }
  | {
      /** 確かめない。 */
      readonly kind: "exempt";
      readonly reason: string;
    }
);

const PERSONAL_CONTENT_MODULE = "src/components/personal-content";
/** 受けた結果を渡すと、断られたときに確かめさせる hook。 */
const RESULT_RECHECK = "useRefusedResultRecheck";
/** 結果を返す操作を、断られたときに確かめさせる形に包む hook。 */
const ACTION_RECHECK = "useRecheckOnRefusal";
/** 確かめさせる関数を返す hook。 */
const VIEWER_RECHECKS: readonly string[] = ["useViewerRecheck", "useScreenRecheck"];
const RECEIVER_FILE = /^src\/.+\.tsx?$/;
const NOT_RECEIVER_FILE = /\.(test|stories|fixture)\.tsx?$|\/__mocks__\//;
/** Server Action に付ける名前。`formAction` は、`useActionState` が返す送る口の名前なので除く。 */
const ACTION_NAME = /^(?!formAction$)[a-z]\w*Action$/;

/**
 * 木の中で、条件に合うノードを数える。
 *
 * @param root - 根
 * @param matches - 数えるノードなら true を返す関数
 * @returns 合うノードの数
 */
function countNodes(root: ts.Node, matches: (node: ts.Node) => boolean): number {
  let count = 0;
  /**
   * 子をたどって数える。
   *
   * @param node - 調べるノード
   */
  const visit = (node: ts.Node): void => {
    if (matches(node)) count += 1;
    ts.forEachChild(node, visit);
  };
  visit(root);

  return count;
}

/**
 * 名前だけで呼んでいる関数の名前を読む。
 *
 * @param node - 調べるノード
 * @returns 名前。呼び出しでないか、`props.save(…)` のように物から引いて呼んでいれば `null`
 */
function calledLocalOf(node: ts.Node): string | null {
  if (!ts.isCallExpression(node)) return null;
  const called = unwrap(node.expression);

  return ts.isIdentifier(called) ? called.text : null;
}

/**
 * 呼んでいる関数の名前を読む。`props.save(…)` のような呼び方では、最後の名前を返す。
 *
 * @param node - 調べるノード
 * @returns 名前。呼び出しでないか、名前で呼んでいなければ `null`
 */
function calledNameOf(node: ts.Node): string | null {
  if (!ts.isCallExpression(node)) return null;
  const called = unwrap(node.expression);

  return ts.isPropertyAccessExpression(called) ? called.name.text : calledLocalOf(node);
}

/**
 * 区画の部品から import した hook の、使う側の名前を並べる。
 *
 * @param source - 読むファイル
 * @param hooks - hook の元の名前
 * @returns 使う側の名前
 */
function localNamesOf(source: ts.SourceFile, hooks: readonly string[]): ReadonlySet<string> {
  return new Set(
    [...readImports(source)]
      .filter(([, { module, name }]) => module === PERSONAL_CONTENT_MODULE && hooks.includes(name))
      .map(([local]) => local),
  );
}

/**
 * 値を呼んでいるか、関数、部品、オブジェクトへ渡している所か。
 *
 * @param node - 調べる式
 * @returns 呼ぶか渡していれば true。捨てている所と、hook の依存の配列に並べた所は false
 */
function isHandedOver(node: ts.Node): boolean {
  const { parent } = node;

  return (
    ts.isCallExpression(parent) ||
    (ts.isPropertyAssignment(parent) && parent.initializer === node) ||
    ts.isShorthandPropertyAssignment(parent) ||
    ts.isJsxExpression(parent)
  );
}

/**
 * hook が返した関数を使っているか。
 *
 * @param source - 読むファイル
 * @param call - hook の呼び出し
 * @returns 返した関数を、その場か、変数に置いてから、呼ぶか渡していれば true
 */
function usesReturned(source: ts.SourceFile, call: ts.Node): boolean {
  if (!ts.isVariableDeclaration(call.parent)) return isHandedOver(call);
  const name = call.parent.name.getText();

  return (
    countNodes(
      source,
      (node) => ts.isIdentifier(node) && node.text === name && isHandedOver(node),
    ) > 0
  );
}

/**
 * 結果を渡す hook の呼び出しと、使っている包んだ操作を数える。
 *
 * @param source - 読むファイル
 * @returns 確かめさせている結果の数
 */
function countRechecks(source: ts.SourceFile): number {
  const receiving = localNamesOf(source, [RESULT_RECHECK]);
  const wrapping = localNamesOf(source, [ACTION_RECHECK]);

  return countNodes(source, (node) => {
    const name = calledLocalOf(node) ?? "";

    return receiving.has(name) || (wrapping.has(name) && usesReturned(source, node));
  });
}

/**
 * 確かめさせる関数を読み、それを使っているか。
 *
 * @param source - 読むファイル
 * @returns 読んだ関数を呼ぶか、ほかへ渡していれば true
 */
function usesViewerRecheck(source: ts.SourceFile): boolean {
  const hooks = localNamesOf(source, VIEWER_RECHECKS);

  return (
    countNodes(
      source,
      (node) => hooks.has(calledLocalOf(node) ?? "") && usesReturned(source, node),
    ) > 0
  );
}

/**
 * ほかのファイルから import した物を、呼ぶか描いているか。
 *
 * @param source - 読むファイル
 * @param file - import する元のファイル
 * @returns 呼ぶか描いていれば true
 */
function usesFile(source: ts.SourceFile, file: string): boolean {
  const names = new Set(
    [...readImports(source)]
      .filter(([, { module }]) => module === moduleOf(file))
      .map(([local]) => local),
  );

  return countNodes(source, (node) => names.has(calledLocalOf(node) ?? tagNameOf(node) ?? "")) > 0;
}

/**
 * サーバーの関数を置くファイルか。
 *
 * @param source - 読むファイル
 * @returns `"use server"` で始まれば true
 */
function isServerModule(source: ts.SourceFile): boolean {
  const [first] = source.statements;

  return (
    first !== undefined &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === "use server"
  );
}

/**
 * 送信の結果を受ける所を数える。
 *
 * @param source - 読むファイル
 * @returns `useActionState` の数と、Server Action を直に呼ぶ数
 */
function countReceipts(source: ts.SourceFile): {
  readonly states: number;
  readonly direct: number;
} {
  const stateHooks = new Set(["useActionState"]);
  for (const [local, { module, name }] of readImports(source)) {
    if (module === "react" && name === "useActionState") stateHooks.add(local);
  }

  return {
    states: countNodes(source, (node) => stateHooks.has(calledNameOf(node) ?? "")),
    direct: countNodes(source, (node) => ACTION_NAME.test(calledNameOf(node) ?? "")),
  };
}

/**
 * 送信の結果を受けるファイルか。
 *
 * @remarks
 * Server Action を、`…Action` でない名前で受け取って直に呼ぶファイルは分かりません。
 *
 * @param path - リポジトリの根からのパス
 * @param content - ファイルの中身
 * @returns 受けるなら true
 */
export function receivesActionResult(path: string, content: string): boolean {
  if (!RECEIVER_FILE.test(path) || NOT_RECEIVER_FILE.test(path)) return false;
  if (!content.includes("Action")) return false;

  const source = parse(path, content);
  const { states, direct } = countReceipts(source);

  return !isServerModule(source) && states + direct > 0;
}

/**
 * 送信の結果を受けるファイルが、分類したとおりに、いまの人を確かめるかを見る。
 *
 * @remarks
 * 見るのは構文の形だけです。hook に渡した値が受けた結果そのものか、確かめさせる関数を呼ぶ条件が
 * 正しいかは分かりません。hook が返した関数は名前で追うので、同じ名前の別の変数を使っていても、
 * 使っているとみなします。関数を入れたオブジェクトや JSX を捨てていても、使っているとみなします。
 *
 * @param path - 受けるファイルのパス
 * @param rule - 分類。一覧に無ければ undefined
 * @param read - ファイルの読み方
 * @returns 見つけた問題。無ければ空
 */
export function checkReceiver(
  path: string,
  rule: ReceiverRule | undefined,
  read: ReadSource,
): string[] {
  const content = read(path);
  if (content === null) return ["一覧にあるのに、ファイルがありません"];

  const source = parse(path, content);
  const { states, direct } = countReceipts(source);
  const receipts = states + direct;
  if (rule === undefined) {
    const passed = countRechecks(source);

    return direct === 0 && passed >= states
      ? []
      : [
          `送信の結果を ${receipts} か所で受けていますが、${RESULT_RECHECK} か ${ACTION_RECHECK} に渡すのは ${passed} か所です`,
        ];
  }
  if (receipts !== rule.receipts) {
    return [`送信の結果を ${receipts} か所で受けていますが、一覧では ${rule.receipts} か所です`];
  }

  switch (rule.kind) {
    case "exempt":
      return [];
    case "checked":
      return usesViewerRecheck(source)
        ? []
        : [
            `自分で確かめる分類なのに、${VIEWER_RECHECKS.join(" か ")} で読んだ関数を使っていません`,
          ];
    case "delegated":
      return checkDelegation(source, rule.to, read);
  }
}

/**
 * 結果を渡した先が、いまの人を確かめるかを見る。
 *
 * @param source - 結果を渡す側
 * @param to - 確かめる側のファイル
 * @param read - ファイルの読み方
 * @returns 見つけた問題。無ければ空
 */
function checkDelegation(source: ts.SourceFile, to: string, read: ReadSource): string[] {
  const target = read(to);
  if (target === null) return [`確かめる側の ${to} がありません`];
  if (!usesFile(source, to)) return [`確かめる側の ${to} を使っていません`];

  const checker = parse(to, target);

  return countRechecks(checker) > 0 || usesViewerRecheck(checker)
    ? []
    : [`確かめる側の ${to} が、いまの人を確かめていません`];
}
