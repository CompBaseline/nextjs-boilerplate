import type { ReactNode } from "react";

import { createRandomToken } from "@/adapters/server/auth/random-token";
import { identifyRegistrant, readDrawnPair } from "@/adapters/server/auth/session";
import { readViewer } from "@/adapters/server/auth/viewer";
import { PersonalContent } from "@/components/personal-content";
import { toViewerValue, type ViewedAs } from "@/model/viewer";

/** {@link PersonalArea} の props。 */
export type PersonalAreaProps = {
  /** 中身を、どの立場の人に見せるか。 */
  readonly viewedAs: Extract<ViewedAs, "person" | "admin">;
  /** その人の中身。 */
  readonly children: ReactNode;
};

/**
 * ログインしている人の中身を囲む。
 *
 * @remarks
 * 見ている人と印を、中身と同じレンダリングで読みます。cookie を読むので、`Suspense` の内側に置きます。
 */
export async function PersonalArea({ viewedAs, children }: PersonalAreaProps) {
  const [viewer, pair] = await Promise.all([readViewer(), readDrawnPair()]);

  return (
    <PersonalContent
      attempt={null}
      pair={pair}
      renderId={createRandomToken()}
      viewedAs={viewedAs}
      viewer={toViewerValue(viewer)}
    >
      {children}
    </PersonalContent>
  );
}

/** {@link RegistrationArea} の props。 */
export type RegistrationAreaProps = {
  /** 中身を描いたログインの試行。 */
  readonly attempt: string;
  /** 登録の途中の人の中身。 */
  readonly children: ReactNode;
};

/**
 * 登録の途中の人の中身を囲む。
 *
 * @remarks
 * 通常の session がまだ無いので、人はログインの試行から読みます。`Suspense` の内側に置きます。
 */
export async function RegistrationArea({ attempt, children }: RegistrationAreaProps) {
  const [registrant, pair] = await Promise.all([identifyRegistrant(), readDrawnPair()]);

  return (
    <PersonalContent
      attempt={attempt}
      pair={pair}
      renderId={createRandomToken()}
      viewedAs="registration"
      viewer={toViewerValue(
        registrant.kind === "identified"
          ? { kind: "person", reference: registrant.reference }
          : { kind: "unidentified" },
      )}
    >
      {children}
    </PersonalContent>
  );
}
