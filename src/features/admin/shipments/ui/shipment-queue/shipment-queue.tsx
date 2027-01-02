"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

import { usePersonalFocus } from "@/components/personal-layer";
import type { PurchaseDispatchGroup } from "@/model/purchase/purchase";
import { type ShipmentAction, type ShipmentState, unshippedCounts } from "../../form-state";
import { DepartedGroupCard, type DepartedGroupCardProps } from "../departed-group/departed-group";
import { DispatchGroupCard } from "../dispatch-group/dispatch-group";
import { useShipmentResults } from "../shipment-results/shipment-results";

/** `ShipmentQueue` の props。 */
export type ShipmentQueueProps = {
  /** 発送を待っている便。 */
  groups: readonly PurchaseDispatchGroup[];
  /** 発送の送信先。 */
  shipAction: ShipmentAction;
};

/**
 * 発送を待っている便と、その上に、通っていない注文を残して消えた便の結果を並べる。
 *
 * @param props - {@link ShipmentQueueProps} を参照。
 * @see Storybook `Page/Admin/Shipments`
 */
export function ShipmentQueue({ groups, shipAction }: ShipmentQueueProps) {
  const { latest, reportListed } = useShipmentResults();
  const lostFocus = useRef<string | null>(null);
  const departed = latest.flatMap(({ result, userId }) => {
    const counts = unshippedCounts(result);
    const isListed = groups.some((group) => group.userId === userId);

    return counts === null || isListed ? [] : [{ counts, result, userId }];
  });
  const noteLostFocus = useCallback((userId: string | null) => {
    lostFocus.current = userId;
  }, []);
  const claimLostFocus = useCallback((userId: string) => {
    if (lostFocus.current !== userId) return false;

    lostFocus.current = null;

    return document.activeElement === document.body;
  }, []);

  useLayoutEffect(() => {
    reportListed(groups.map(({ userId }) => userId));
  }, [groups, reportListed]);

  useEffect(() => {
    /** focus を失った便の控えを捨てる。 */
    const forget = () => noteLostFocus(null);

    document.addEventListener("focusin", forget);

    return () => {
      document.removeEventListener("focusin", forget);
      forget();
    };
  }, [noteLostFocus]);

  return (
    <>
      {departed.map((shipment) => (
        <DepartedGroup claimLostFocus={claimLostFocus} key={shipment.userId} {...shipment} />
      ))}
      {groups.map((group) => (
        <ListedGroup
          group={group}
          key={group.userId}
          noteLostFocus={noteLostFocus}
          shipAction={shipAction}
        />
      ))}
    </>
  );
}

/**
 * 一覧に並んでいる便。届いた結果を、一覧の外にも控える。
 *
 * @remarks
 * 結果は、送信先の応答を受けた所で控えます。描画を待つと、先に一覧から消えた便の結果を失います。
 *
 * @param props - 便と、発送の送信先と、focus を持ったまま消えた便を控える関数
 */
function ListedGroup({
  group,
  noteLostFocus,
  shipAction,
}: {
  group: PurchaseDispatchGroup;
  noteLostFocus: (userId: string | null) => void;
  shipAction: ShipmentAction;
}) {
  const { generationOf, record } = useShipmentResults();
  const { readFocused } = usePersonalFocus();
  const container = useRef<HTMLDivElement>(null);
  const { userId } = group;
  const generation = generationOf(userId);
  const shipAndRecord = useCallback(
    async (previous: ShipmentState, formData: FormData) => {
      const result = await shipAction(previous, formData);

      record(userId, generation, result);

      return result;
    },
    [generation, record, shipAction, userId],
  );

  useLayoutEffect(() => {
    const element = container.current;

    return () => {
      if (element === null || !element.contains(readFocused())) return;

      noteLostFocus(userId);
      // 画面が隠れただけなら、要素は文書に残る。
      queueMicrotask(() => {
        if (element.isConnected) noteLostFocus(null);
      });
    };
  }, [noteLostFocus, readFocused, userId]);

  return (
    <div className="contents" ref={container}>
      <DispatchGroupCard group={group} shipAction={shipAndRecord} />
    </div>
  );
}

/**
 * 一覧から消えた便の結果。消えた便が focus を持っていたら、知らせへ移す。
 *
 * @param props - 便に最後に届いた結果と、その便が focus を持ったまま消えたかを答える関数
 */
function DepartedGroup({
  claimLostFocus,
  counts,
  result,
  userId,
}: Omit<DepartedGroupCardProps, "noticeRef"> & { claimLostFocus: (userId: string) => boolean }) {
  const notice = useRef<HTMLElement>(null);
  const { runWhenShown } = usePersonalFocus();

  useLayoutEffect(() => {
    runWhenShown(() => {
      if (claimLostFocus(userId)) notice.current?.focus();
    });
  }, [claimLostFocus, runWhenShown, userId]);

  return <DepartedGroupCard counts={counts} noticeRef={notice} result={result} userId={userId} />;
}
