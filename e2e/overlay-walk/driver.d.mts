import type { Browser } from "@playwright/test";

type Crossing = { how: string; stage: string; delta: number };
type Operation = [name: string, argument?: string | string[], after?: number | Crossing];

export const KNOWN: Record<string, Operation[]>;
export const CROSSINGS: Record<string, Operation[]>;
export const STARTS: Record<string, { first?: string; broken?: boolean }>;
export function rng(seed: number): () => number;
export function walk(
  browser: Browser,
  options: {
    baseURL: string | undefined;
    api: boolean;
    random: () => number;
    given?: Operation[];
    length?: number;
    slow?: boolean;
    first?: string;
    broken?: boolean;
    /** 進めすぎが起きないと見込む列か。 */
    isBlocked?: boolean;
  },
): Promise<{
  bad: string | null;
  /** 割り込みの結果。割り込みの無い列では `null`。 */
  crossing: { missed?: boolean; bad?: string; landed?: string } | null;
  done: string[];
  errors: string[];
  restored: number;
  outside: number;
  hasNavigation: boolean;
  trail: string[];
}>;
