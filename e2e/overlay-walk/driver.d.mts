import type { Browser } from "@playwright/test";

type Operation = [name: string, argument?: string | string[], after?: number];

export const KNOWN: Record<string, Operation[]>;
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
  },
): Promise<{
  bad: string | null;
  done: string[];
  errors: string[];
  restored: number;
  trail: string[];
}>;
