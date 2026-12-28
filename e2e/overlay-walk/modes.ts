/**
 * 流し方。`api` は「何も開いていないときの空振りを 1 回も許さない」ことと、
 * Navigation API を使わせるかどうかの両方を表す。
 */
export const MODES = [
  { label: "Navigation API あり", api: true },
  { label: "Navigation API なし", api: false },
];
