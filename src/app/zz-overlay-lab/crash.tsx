"use client";
import { useEffect, useState } from "react";

/** 最初の描画から落とすときに、検査が立てておく目印。 */
const BROKEN_START = "labBrokenStart";

/** ルートのエラー画面を出すために、頼まれたらルートレイアウトの中で落ちる。 */
export function LabCrash() {
  const [isBroken, setBroken] = useState(
    () => typeof window !== "undefined" && window.sessionStorage.getItem(BROKEN_START) !== null,
  );
  useEffect(() => {
    Object.assign(window, { labCrash: () => setBroken(true) });
  }, []);
  if (isBroken) {
    throw new Error("labCrash");
  }
  return null;
}
