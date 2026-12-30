"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useOptimistic,
  useState,
  useTransition,
} from "react";

import {
  FILTER_KEY,
  type ProductListSelection,
  toProductListHref,
  toSelectedValues,
} from "../facade/list-url/list-url";

/** 入力欄が受け持つ条件のキー。まとめて外す操作はこれだけを外す。 */
const FIELD_KEYS: readonly string[] = [
  FILTER_KEY.CATEGORY,
  FILTER_KEY.MIN_PRICE,
  FILTER_KEY.MAX_PRICE,
  FILTER_KEY.MIN_QUANTITY,
  FILTER_KEY.MAX_QUANTITY,
];

/** 上限と下限で 1 つの条件を表すキーの組。 */
const RANGE_KEYS: readonly (readonly string[])[] = [
  [FILTER_KEY.MIN_PRICE, FILTER_KEY.MAX_PRICE],
  [FILTER_KEY.MIN_QUANTITY, FILTER_KEY.MAX_QUANTITY],
];

/** 組み立て中の条件と、それを一覧へ反映する手段。 */
export type FilterDraft = {
  /** いま組み立てている条件。 */
  readonly draft: ProductListSelection;
  /** 一覧へ反映しようとしている条件。取得を待っていなければ、いま一覧に効いている条件。 */
  readonly requested: ProductListSelection;
  /** 反映の取得が終わっていないか。 */
  readonly pending: boolean;
  /** 条件を差し替える。一覧はまだ変わらない。 */
  readonly change: (next: ProductListSelection) => void;
  /** 条件を差し替え、そのまま一覧へ反映する。 */
  readonly commit: (next: ProductListSelection) => void;
  /** 反映しようとしている条件の一部だけを変え、そのまま一覧へ反映する。確定していない入力は反映しない。 */
  readonly amend: (edit: (current: ProductListSelection) => ProductListSelection) => void;
  /** 入力欄が受け持つ条件をすべて外す。 */
  readonly clear: () => void;
  /** 組み立てた条件を一覧へ反映する。履歴を 1 つ積む。 */
  readonly apply: () => void;
  /**
   * 組み立てた条件を、いま居る履歴を差し替えて反映する。
   *
   * @remarks
   * **overlay の中の確定はこちらを使います。** 背面を塞ぐ overlay は開いた時点で履歴を 1 つ
   * 積んでいます。差し替えれば、その 1 件が結果の 1 件へ置き換わり、履歴が増えません。
   */
  readonly applyInPlace: () => void;
};

/** 一覧へ反映した 1 回分の覚え。 */
type SentConditions = {
  /** 移る先の URL。 */
  readonly href: string;
  /** 反映した時点の下書き。 */
  readonly draft: ProductListSelection;
};

/**
 * 届いた条件に、反映した後で変えた条件だけを重ねる。
 *
 * @remarks
 * 上限と下限は組で重ねます。片方だけを重ねると、どちらの操作でも選んでいない範囲になります。
 *
 * @param arrived - 一覧に効いた条件
 * @param sentDraft - 反映した時点の下書き
 * @param draft - いまの下書き
 * @returns 新しい下書き
 */
function keepLaterChanges(
  arrived: ProductListSelection,
  sentDraft: ProductListSelection,
  draft: ProductListSelection,
): ProductListSelection {
  const changedKeys = [...new Set([...Object.keys(sentDraft), ...Object.keys(draft)])].filter(
    (key) =>
      JSON.stringify(toSelectedValues(sentDraft, key)) !==
      JSON.stringify(toSelectedValues(draft, key)),
  );
  const laterKeys = changedKeys.flatMap(
    (key) => RANGE_KEYS.find((range) => range.includes(key)) ?? [key],
  );

  return { ...arrived, ...Object.fromEntries(laterKeys.map((key) => [key, draft[key] ?? ""])) };
}

/**
 * アドレス欄の URL が表す条件を、一覧の URL として組む。
 *
 * @returns 読み進めた位置を除いた一覧の URL
 */
function hrefInAddressBar(): string {
  const params = new URLSearchParams(window.location.search);

  return toProductListHref(
    Object.fromEntries([...params.keys()].map((key) => [key, params.getAll(key)])),
  );
}

const FilterDraftContext = createContext<FilterDraft | null>(null);

/** `ProductFilterDraftProvider` の props。 */
export type ProductFilterDraftProviderProps = {
  /** いま一覧に効いている条件。 */
  selection: ProductListSelection;
  /** 下書きを読む側を含む部分木。 */
  children: ReactNode;
};

/**
 * 組み立て中の条件を持ち、画面で 1 つに保つ。
 *
 * @remarks
 * **反映の契機を 2 つ持ちます。** 選んだ時点で反映する形と、組み立ててからまとめて反映する形の
 * どちらを使うかは、置く側が決めます。一覧を見ながら選べる幅では前者、一覧が overlay に隠れる
 * 幅では後者になります（[画面要件](../../../../docs/spec/route/shop/products/page.screen.md)）。
 *
 * **下書きをそれぞれの入力欄が持つと、片方で確定したときにもう片方の入力途中が捨てられます。**
 * 確定の操作が画面のどこに何個あるかは画面が決めます
 * （[README](../README.md) / [画面要件](../../../../docs/spec/route/shop/products/page.screen.md)）。
 *
 * 反映を `useTransition` で包むのは、取得が終わるまで前の一覧を残すためです。包まないと押した
 * 瞬間に一覧が待機表示へ落ち、続けて絞り込む操作の足場が消えます。
 *
 * 一覧に効いている条件が外から変わったら、下書きを捨ててそちらへ揃えます。条件の chip を外す
 * 操作や戻る操作は入力欄を通らないため、揃えないと画面の一覧と入力欄が違うものを指します。
 * 揃える判断を描画の中で行うのは、描画のあとで直すと一度古い姿が出てしまうためです。
 *
 * ここから反映した条件が届いたときも揃えますが、反映した後に変えた条件は残します。反映した覚えは、
 * 届くか、待ち終わるか、戻る・進むで別の条件へ移るまで持ちます。移った先が反映した条件と同じでも、
 * 応答ではないので、下書きを捨てて揃えます。
 */
export function ProductFilterDraftProvider({
  selection,
  children,
}: ProductFilterDraftProviderProps) {
  "use memo";

  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const appliedHref = toProductListHref(selection);
  const [knownHref, setKnownHref] = useState(appliedHref);
  const [draft, setDraft] = useState(selection);
  const [sent, setSent] = useState<readonly SentConditions[]>([]);
  const [requested, showRequested] = useOptimistic(selection);

  if (knownHref !== appliedHref) {
    const arrivedAt = sent.findLastIndex(({ href }) => href === appliedHref);
    const arrived = sent[arrivedAt];

    setKnownHref(appliedHref);
    setSent(arrived === undefined ? [] : sent.slice(arrivedAt + 1));
    setDraft(arrived === undefined ? selection : keepLaterChanges(selection, arrived.draft, draft));
  } else if (!pending && sent.length > 0) {
    setSent([]);
  }

  useEffect(() => {
    /** 戻る・進むで別の条件へ移ったら、反映した覚えを捨てる。 */
    const forgetSent = () => {
      if (hrefInAddressBar() !== appliedHref) setSent([]);
    };

    // ルーターが復元した一覧を描く前に捨てる。
    window.addEventListener("popstate", forgetSent, { capture: true });

    return () => window.removeEventListener("popstate", forgetSent, { capture: true });
  }, [appliedHref]);

  const navigate = useCallback(
    (next: ProductListSelection, sentDraft: ProductListSelection, inPlace = false) => {
      const href = toProductListHref(next);

      setSent((current) => [...current, { href, draft: sentDraft }]);
      startTransition(() => {
        showRequested(next);

        if (inPlace) {
          router.replace(href);

          return;
        }

        router.push(href);
      });
    },
    [router, showRequested],
  );

  const change = useCallback((next: ProductListSelection) => {
    setDraft(next);
  }, []);

  const commit = useCallback(
    (next: ProductListSelection) => {
      setDraft(next);
      navigate(next, next);
    },
    [navigate],
  );

  const amend = useCallback(
    (edit: (current: ProductListSelection) => ProductListSelection) => {
      setDraft(edit);

      const next = edit(requested);

      if (toProductListHref(next) !== toProductListHref(requested)) navigate(next, edit(draft));
    },
    [draft, navigate, requested],
  );

  const clear = useCallback(() => {
    setDraft((current) => ({
      ...current,
      ...Object.fromEntries(FIELD_KEYS.map((key) => [key, ""])),
    }));
  }, []);

  const apply = useCallback(() => {
    navigate(draft, draft);
  }, [draft, navigate]);

  const applyInPlace = useCallback(() => {
    navigate(draft, draft, true);
  }, [draft, navigate]);

  const value = useMemo(
    () => ({ draft, requested, pending, change, commit, amend, clear, apply, applyInPlace }),
    [draft, requested, pending, change, commit, amend, clear, apply, applyInPlace],
  );

  return <FilterDraftContext value={value}>{children}</FilterDraftContext>;
}

/**
 * 組み立て中の条件を読む。
 *
 * @remarks
 * 供給の外では既定値を返さず、その場で失敗させます。返してしまうと、条件を変えても確定が何も
 * 起こさない画面ができ、壊れていることが誰の目にも見えません。
 *
 * @returns 組み立て中の条件と、それを一覧へ反映する手段
 * @throws {Error} {@link ProductFilterDraftProvider} の外で呼んだとき
 */
export function useProductFilterDraft(): FilterDraft {
  const draft = use(FilterDraftContext);

  if (draft === null) {
    throw new Error("ProductFilterDraftProvider の外で下書きを読もうとしました");
  }

  return draft;
}
