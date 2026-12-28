import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";

import type { Comparison } from "../../../lib/comparison";

/** 見比べる前に知っておくことを 1 つだけ出す。無ければ何も出さない。 */
export function ComparisonNotice({ comparison }: { readonly comparison: Comparison }) {
  const { images, merged, movement, pointerPullRequest } = comparison;

  if (movement === "diverged") {
    return (
      <Alert className="rounded-none border-x-0 border-t-0" variant="warning">
        <AlertTitle>取り込み先の基準画像も動いています</AlertTitle>
        <AlertDescription>
          分岐の後に、取り込み先でも撮り直しがありました。この PR
          が動かしていない画像も並びます。取り込み先を取り込んで、撮り直してから見比べてください。
        </AlertDescription>
      </Alert>
    );
  }
  if (images.length === 0) {
    return (
      <div className="p-6">
        <Alert>
          <AlertTitle>この PR で動いた基準画像はありません</AlertTitle>
          {pointerPullRequest === null ? null : (
            <AlertDescription>
              撮り直した画像は PR #{pointerPullRequest} に入っています。その番号で開いてください。
            </AlertDescription>
          )}
        </Alert>
      </div>
    );
  }

  return merged ? (
    <p className="border-border border-b px-4 py-2 text-muted-foreground text-sm">
      merge 済みの PR です。変更前の画像は、merge する直前の取り込み先のものです。
    </p>
  ) : null;
}
