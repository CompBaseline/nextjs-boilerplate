// 検証の枝だけの道具。about の処理と terms の最初の描画を、build の前にわざと重くする。

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const TRANSFER_BYTES = 720_000;

function insertAfterOpening(file, addition) {
  const opening = '    <ContentContainer className="py-8">\n';
  const source = readFileSync(file, "utf8");

  if (source.split(opening).length !== 2) throw new Error(`差し込む場所が決まりません: ${file}`);

  writeFileSync(
    file,
    source.replace(opening, () => `${opening}${addition}`),
  );
}

const blockOnce =
  'addEventListener("load",()=>setTimeout(()=>{const end=performance.now()+300;while(performance.now()<end);},1000));';

insertAfterOpening(
  "src/app/(site-info)/about/page.tsx",
  `      <script dangerouslySetInnerHTML={{ __html: ${JSON.stringify(blockOnce)} }} />\n`,
);
insertAfterOpening(
  "src/app/(site-info)/terms/page.tsx",
  '      <link rel="stylesheet" href="/trial-slow.css" precedence="trial" />\n',
);

// base64 は gzip で元のバイト数の近くまでしか縮まない。同じ中身にするため、乱数は使わない。
const chunks = [];

for (let index = 0; index * 32 < TRANSFER_BYTES; index += 1) {
  chunks.push(createHash("sha256").update(String(index)).digest());
}

writeFileSync("public/trial-slow.css", `/* ${Buffer.concat(chunks).toString("base64")} */\n`);
