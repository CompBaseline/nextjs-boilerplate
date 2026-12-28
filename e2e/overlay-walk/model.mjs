// 利用者から見た履歴の模型。実装の印や番号には触れず、約束①〜⑤だけから許される結果を決める。
// entry: { url, opened（この画面で面を開いたことがある）, ghost（replace で置き換えたが、下に残ってよい元の画面） }
const same = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
export const REFUSES = new Set(["wall"]);
export const begin = () => ({
  list: [{ url: "start", opened: false }],
  at: 0,
  open: [],
  empties: 0,
});
const clone = (m) => structuredClone(m);
/** 操作の結果を見て、許されるなら次の模型を、許されないなら理由を返す。 */
export function step(m0, op, seen, env) {
  const m = clone(m0);
  const cur = m.list[m.at];
  const [name, arg] = op;
  const now = `${seen.url} [${seen.open.join("+")}]`;
  const no = (promise, want) => ({ bad: `${promise} 見込み ${want} / 実際 ${now}` });
  const stay = (promise) =>
    seen.url === cur.url && same(seen.open, m.open)
      ? { next: m }
      : no(promise, `${cur.url} [${m.open.join("+")}]`);
  const arrive = (index) => {
    m.at = index;
    m.open = [];
    m.empties = 0;
    return { next: m };
  };
  const moved = (list, index) => {
    m.list = list;
    return arrive(index);
  };
  const go = (to, how) => {
    if (seen.url !== to) return no("③", to);
    if (seen.open.length) return no("⑤", `${to} []`);
    cur.doc = false;
    if (how === "push")
      return moved([...m.list.slice(0, m.at + 1), { url: to, opened: false }], m.at + 1);
    const list = [...m.list];
    list[m.at] = { url: to, opened: false, ghost: cur.opened ? cur : cur.ghost };
    return moved(list, m.at);
  };
  switch (name) {
    case "open":
      m.open = [...m.open, ...arg];
      cur.opened = true;
      cur.doc = false;
      m.list = m.list.slice(0, m.at + 1); /* 積むので、進む先は無くなる */
      return stay("開く");
    case "close":
      m.open = m.open.filter((x) => x !== arg && !(arg === "outer" && x === "inner"));
      return stay("閉じる");
    case "refresh":
    case "write":
    case "resize":
      return stay("変わらない");
    case "reload":
      m.open = [];
      return stay("変わらない");
    case "push":
    case "closePush":
    case "backPush":
    case "pushBack":
    case "sendBack":
      return go(arg, "push");
    case "replace":
    case "closeReplace":
    case "backReplace":
    case "replaceBack":
      return go(arg, "replace");
    case "doc":
      if (seen.url !== cur.url) return no("④", cur.url);
      m.open = [];
      m.list = m.list.slice(0, m.at + 1);
      cur.doc = true;
      return stay("⑤");
    case "forward": {
      const next = m.list[m.at + 1];
      if (next && seen.url === next.url)
        return seen.open.length ? no("⑤", `${next.url} []`) : arrive(m.at + 1);
      if (seen.url === cur.url && same(seen.open, m.open) && cur.opened && m.open.length === 0) {
        m.empties = 0;
        return { next: m };
      }
      if (cur.ghost && seen.url === cur.ghost.url && seen.open.length === 0) {
        const { ghost, ...rest } = cur;
        return moved([...m.list.slice(0, m.at), rest, ghost, ...m.list.slice(m.at + 1)], m.at + 1);
      }
      return no("進む", next ? next.url : cur.url);
    }
    case "back": {
      if (m.open.length) {
        const top = m.open.at(-1);
        if (!REFUSES.has(top)) m.open = m.open.slice(0, -1);
        return stay(REFUSES.has(top) ? "②" : "①");
      }
      if (seen.open.length) return no("⑤", "面が無い");
      if (seen.url === cur.url) {
        if (env.api) return no("④", "前の画面（空振り 0 回）");
        if (!cur.opened || m.empties >= 1)
          return no("④", `前の画面（空振り ${m.empties + 1} 回め）`);
        m.empties++;
        return { next: m };
      }
      if (cur.ghost && seen.url === cur.ghost.url) {
        const list = [...m.list];
        const { ghost, ...rest } = cur;
        list.splice(m.at, 1, ghost, rest);
        return moved(list, m.at);
      }
      const prev = m.list[m.at - 1];
      if (prev && seen.url === prev.url) return arrive(m.at - 1);
      return no("④", prev?.url ?? "（無い）");
    }
    default:
      throw new Error(name);
  }
}
/** いまできる操作を、重みを付けて並べる。 */
export function choices(m, env) {
  const cur = m.list[m.at];
  const out = [];
  const add = (w, ...op) => out.push([w, op]);
  const near = new Set([cur.url, m.list[m.at - 1]?.url, m.list[m.at + 1]?.url, cur.ghost?.url]);
  const path = (u) => u.split("?")[0];
  // 検索条件だけの移動で、ほかの面が残るかは約束に無い。面が残る操作の列には混ぜない。
  const pushTo = ["a", "b", "a?q=1", "b?q=1"].filter(
    (u) => u !== cur.url && (m.open.length === 0 || path(u) !== path(cur.url)),
  );
  const replaceTo = pushTo.filter((u) => !near.has(u));
  const next = m.list[m.at + 1];
  if (next && (m.open.length === 0 || path(next.url) !== path(cur.url))) add(2, "forward");
  if (cur.url === "start") {
    for (const u of ["a", "b"]) add(2, "push", u);
    return out;
  }
  add(6, "back");
  add(1, "refresh");
  add(1, "resize");
  add(0.6, "write");
  for (const u of pushTo) add(0.5, "push", u);
  for (const u of replaceTo) add(0.4, "replace", u);
  if (m.open.length === 0) {
    add(0.4, "reload");
    add(0.4, "doc");
    if (cur.opened && !next && !cur.doc) add(1, "forward");
    for (const x of ["outer", "side", "wall", "bar", "cart"]) add(1.2, "open", [x]);
    add(0.6, "open", ["outer", "inner"]);
  } else {
    const top = m.open.at(-1);
    add(4, "close", top);
    add(0.3, "doc");
    for (const x of ["side", "wall", ...(m.open.includes("outer") ? ["inner"] : [])])
      if (!m.open.includes(x)) add(0.8, "open", [x]);
    for (const u of pushTo) add(0.4, "closePush", u);
    for (const u of replaceTo) add(0.4, "closeReplace", u);
    if (m.open.length > 1 || REFUSES.has(top)) {
      for (const u of pushTo) add(0.3, "backPush", u);
      for (const u of replaceTo) add(0.3, "backReplace", u);
    }
  }
  return out;
}
