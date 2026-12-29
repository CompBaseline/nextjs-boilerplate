import type { Browser } from "@playwright/test";

type Operation = [name: string, argument?: string | string[], after?: number];

export const KNOWN: Record<string, Operation[]>;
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
  },
): Promise<{
  bad: string | null;
  done: string[];
  errors: string[];
  restored: number;
  outside: number;
  hasNavigation: boolean;
  trail: string[];
}>;
