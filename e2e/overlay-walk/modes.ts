/** 流し方。`api` が偽なら、Navigation API の無いブラウザと同じにして流す。約束はどちらも同じ。 */
export const MODES = [
  { label: "Navigation API を消さない", api: true },
  { label: "Navigation API を消す", api: false },
];
