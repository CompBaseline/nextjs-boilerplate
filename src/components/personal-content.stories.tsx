import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useCallback, useMemo, useRef, useState } from "react";
import { fn } from "storybook/test";

import { ViewerNotice } from "@/components/app-starter/viewer-notice/viewer-notice";
import { Button } from "@/components/design-system/action/button/button";
import { Input } from "@/components/design-system/form/input/input";
import { ToastProvider, useToast } from "@/components/shell/toaster/toaster";
import type { PersonalView } from "@/model/viewer";

import { PersonalContent, PersonalWatch, type PersonalWatcher } from "./personal-content";

const SHOWN: PersonalView = { kind: "shown" };
const HIDDEN: PersonalView = { kind: "hidden" };
const DISCARDED: PersonalView = { kind: "discarded", reason: "changed" };

const reload = fn();

function PersonalForm() {
  const { toast } = useToast();
  const save = useCallback(() => {
    toast({ duration: 10_000, title: "下書きを保存しました" });
  }, [toast]);

  return (
    <div className="flex flex-col gap-3 rounded-md border p-4">
      <p>山田 太郎 さんの内容</p>
      <Input aria-label="本文" defaultValue="書きかけの文" />
      <Button className="self-start" onClick={save} type="button">
        下書きを保存する
      </Button>
    </div>
  );
}

/** 見え方を外の操作で替えられる、区画 1 つの画面。 */
function Stage({ initial }: { readonly initial: PersonalView }) {
  const [ids, setIds] = useState<readonly string[]>([]);
  const [view, setView] = useState(initial);
  const current = useRef(view);
  const turn = useCallback((next: PersonalView) => {
    current.current = next;
    setView(next);
  }, []);
  const watcher = useMemo<PersonalWatcher>(
    () => ({
      arrive: (id) => setIds((known) => (known.includes(id) ? known : [...known, id])),
      leave: () => undefined,
      isShown: () => current.current.kind === "shown",
      reveal: () => current.current.kind === "shown",
      isConfirmed: () => current.current.kind === "shown",
      hear: () => ({
        ask: () => undefined,
        refuse: () => undefined,
        look: () => undefined,
        stop: () => undefined,
      }),
    }),
    [],
  );
  const views = useMemo(
    () => ({ views: new Map(ids.map((id) => [id, view])), reasons: new Set<never>() }),
    [ids, view],
  );
  const hide = useCallback(() => turn(HIDDEN), [turn]);
  const show = useCallback(() => turn(SHOWN), [turn]);
  const discard = useCallback(() => turn(DISCARDED), [turn]);
  const isDiscarded = view.kind === "discarded";

  return (
    <PersonalWatch views={views} watcher={watcher}>
      <ToastProvider>
        <div className="flex max-w-lg flex-col gap-4">
          {isDiscarded ? <ViewerNotice onReload={reload} reason="changed" signInHref="#" /> : null}
          <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="person-1">
            <PersonalForm />
          </PersonalContent>
          <Input aria-label="検索" placeholder="だれが見ても同じ部分" />
          <div className="flex gap-2">
            <Button disabled={isDiscarded} onClick={hide} type="button" variant="outline">
              確かめ始める
            </Button>
            <Button disabled={isDiscarded} onClick={show} type="button" variant="outline">
              同じ人だった
            </Button>
            <Button disabled={isDiscarded} onClick={discard} type="button" variant="outline">
              違う人だった
            </Button>
          </div>
        </div>
      </ToastProvider>
    </PersonalWatch>
  );
}

const meta = {
  title: "Feedback/PersonalContent",
  component: Stage,
  parameters: {
    docs: {
      description: {
        component:
          "人ごとの中身を囲む区画。見ている人が替わったかもしれない間は中身を見えなくし、同じ人なら戻し、違う人なら外す。だれが見ても同じ中身は囲まない。外した後に何が起きたかを伝えるのは ViewerNotice が受け持つ。",
      },
    },
  },
} satisfies Meta<typeof Stage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** 中身を見せている。下の操作で、確かめ始めたときと、答えが届いたときの見え方へ替えられる。 */
export const Shown: Story = { args: { initial: SHOWN } };

/** いまも同じ人かを確かめている。中身は場所を残したまま見えず、操作も届かない。 */
export const Checking: Story = { args: { initial: HIDDEN } };

/** 違う人だと分かった。中身を外し、何が起きたかを伝える。 */
export const Discarded: Story = { args: { initial: DISCARDED } };
