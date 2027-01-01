// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, Suspense, startTransition, use, useCallback, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import * as z from "zod/mini";

import { toStreamCursor } from "@/adapters/client/stream/cursor";
import type { OpenStreamOptions } from "@/adapters/client/stream/subscription";
import { useStream } from "@/adapters/client/stream/use-stream";
import { CompletionHeading } from "@/components/patterns/submission-notice/completion-heading";
import {
  PersonalContent,
  PersonalWatch,
  usePersonalVisibility,
} from "@/components/personal-content";
import { openedWith, SeenObserver, stoppedReply } from "@/components/recorded-submission.fixture";
import { AppShellMenu } from "@/components/shell/app-shell/app-shell-menu";
import { ToastProvider, useToast } from "@/components/shell/toaster/toaster";
import {
  SubmissionRecordProvider,
  useRecordedSubmission,
} from "@/components/use-recorded-submission";
import { LOGIN_PATH } from "@/features/auth/facade/paths";
import { type ActionState, idleActionState } from "@/model/action-state";
import type { RecordedActions } from "@/model/submission-record";
import type { DiscardReason, ViewerReply } from "@/model/viewer";

import { TURN_LIMIT_MS } from "./viewer-turns";
import { ViewerChangeNotice, ViewerWatch } from "./viewer-watch";

const screenPath = vi.hoisted(() => ({ pathname: "/orders", search: "" }));
const cookies = vi.hoisted(() => ({ pair: "x" }));
const checkViewer = vi.hoisted(() => vi.fn<() => Promise<ViewerReply>>());
const stream = vi.hoisted(() => ({ openStream: vi.fn(), close: vi.fn(), resume: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => screenPath.pathname,
  useSearchParams: () => new URLSearchParams(screenPath.search),
}));
vi.mock("@/capabilities/use-viewer-pair", () => ({ readViewerPair: () => cookies.pair }));
vi.mock("@/adapters/client/http/viewer-check", () => ({ checkViewer }));
vi.mock("@/adapters/client/stream/subscription", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/client/stream/subscription")>()),
  openStream: stream.openStream,
}));

const arrivalSchema = z.string();
const onArrive = vi.fn();
const onResync = vi.fn();

/** 区画の中で購読する部品。 */
function Subscriber() {
  const gate = usePersonalVisibility();
  useStream({
    ticketPath: "/api/resource/stream-ticket",
    viewer: "a",
    gate,
    initialCursor: toStreamCursor(1),
    schema: arrivalSchema,
    onEvents: onArrive,
    onResync,
    isRetaking: false,
  });

  return null;
}

const reserve = vi.fn<RecordedActions<ActionState<string>>["reserve"]>();
const RECORDED: RecordedActions<ActionState<string>> = {
  reserve,
  send: () => Promise.resolve({ status: "failed", state: idleActionState(), view: null }),
  end: () => Promise.resolve(stoppedReply("record-missing")),
};
const RECORD_PORTS = { reportShown: () => Promise.resolve() };

/** 記録してから送る欄。 */
function RecordedForm() {
  const { dispatch } = useRecordedSubmission<ActionState<string>>({
    actions: RECORDED,
    initial: idleActionState(),
    conflict: "in-progress",
  });
  const submit = useCallback(() => startTransition(() => dispatch(new FormData())), [dispatch]);

  return (
    <>
      <input aria-label="本文" />
      <button onClick={submit} type="button">
        送る
      </button>
    </>
  );
}

/** 保存が終わったら通知を出す部品。 */
function Announcer({
  saved,
  onAnnounced,
}: {
  readonly saved: Promise<void>;
  readonly onAnnounced?: () => void;
}) {
  const { toast } = useToast();
  useEffect(() => {
    void saved.then(() => {
      toast({ title: "保存しました" });
      onAnnounced?.();
    });
  }, [onAnnounced, saved, toast]);

  return <p>中身</p>;
}

/** 通知を出すのと同じ描画で、画面から外れる区画。`isKept` なら、裏に残す。 */
function Departing({ saved, isKept }: { readonly saved: Promise<void>; readonly isKept: boolean }) {
  const [isGone, setIsGone] = useState(false);
  const depart = useCallback(() => setIsGone(true), []);
  const region = (
    <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
      <Announcer onAnnounced={depart} saved={saved} />
    </PersonalContent>
  );
  if (isKept) return <Activity mode={isGone ? "hidden" : "visible"}>{region}</Activity>;

  return isGone ? null : region;
}

/** 時計を進める。描画の側の時計は進めない。 */
function passTime(ms: number): void {
  const later = Date.now() + ms;
  vi.spyOn(Date, "now").mockReturnValue(later);
}

/** 中身が隠れているか。 */
const isHidden = (text: string) =>
  screen.getByText(text).closest('[data-personal="hidden"]') !== null;

/** 渡された物を待つ間、囲んでいる `Suspense` の中身を外す部品。 */
function Loading({ until }: { readonly until: Promise<void> | null }) {
  if (until !== null) use(until);

  return null;
}

const PERSONAL = (
  <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
    <p>中身</p>
  </PersonalContent>
);

/** 中身を残したまま画面から外す形。`draw` に待つ物を渡している間、外れている。 */
const AWAYS = [
  {
    title: "別の画面にいる",
    draw: (until: Promise<void> | null) => (
      <ViewerWatch>
        <Activity mode={until === null ? "visible" : "hidden"}>{PERSONAL}</Activity>
      </ViewerWatch>
    ),
  },
  {
    title: "読み込みを待つ",
    draw: (until: Promise<void> | null) => (
      <ViewerWatch>
        <Suspense fallback={null}>
          <Loading until={until} />
          {PERSONAL}
        </Suspense>
      </ViewerWatch>
    ),
  },
];

const screenOf = (pair: string) => (
  <ViewerWatch>
    <PersonalContent attempt={null} pair={pair} viewedAs="person" viewer="a">
      <p>中身</p>
    </PersonalContent>
  </ViewerWatch>
);

const open = async (pair: string) => {
  const view = render(screenOf(pair));
  await act(async () => {});

  return view;
};

beforeEach(() => {
  cookies.pair = "x";
  Object.assign(screenPath, { pathname: "/orders", search: "" });
  checkViewer.mockReset();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ViewerWatch", () => {
  it("いまと違う組で描かれた中身を、答えが届くまで隠す", async () => {
    const answer = Promise.withResolvers<ViewerReply>();
    checkViewer.mockReturnValue(answer.promise);
    await open("w");
    expect(screen.getByText("中身").closest('[data-personal="hidden"]')).not.toBeNull();

    await act(async () => answer.resolve({ answer: "same" }));

    expect(screen.getByText("中身").closest("[data-personal]")).toBeNull();
  });

  it.each(AWAYS)(
    "$title間に確かめた中身は、時間がたってから戻ると、確かめ直すまで隠す",
    async ({ draw }) => {
      checkViewer.mockResolvedValue({ answer: "same" });
      const loading = Promise.withResolvers<void>();
      const { rerender } = render(draw(null));
      await act(async () => {});
      const content = screen.getByText("中身");
      await act(async () => rerender(draw(loading.promise)));
      cookies.pair = "y";
      await act(async () => void window.dispatchEvent(new Event("focus")));
      passTime(TURN_LIMIT_MS);
      const answer = Promise.withResolvers<ViewerReply>();
      checkViewer.mockReturnValue(answer.promise);

      await act(async () => {
        loading.resolve();
        rerender(draw(null));
      });
      expect(screen.getByText("中身")).toBe(content);
      expect(isHidden("中身")).toBe(true);
      await act(async () => answer.resolve({ answer: "same" }));

      expect(isHidden("中身")).toBe(false);
    },
  );

  it.each(AWAYS)(
    "一度も隠れていない中身は、$title間に時間がたっても作り直さず、戻ると訊く",
    async ({ draw }) => {
      checkViewer.mockResolvedValue({ answer: "same", validForMs: 100 });
      const loading = Promise.withResolvers<void>();
      const { rerender } = render(draw(null));
      await act(async () => {});
      const content = screen.getByText("中身");
      await act(async () => rerender(draw(loading.promise)));
      passTime(TURN_LIMIT_MS);
      checkViewer.mockClear();
      checkViewer.mockReturnValue(new Promise(() => {}));

      await act(async () => {
        loading.resolve();
        rerender(draw(null));
      });

      expect(screen.getByText("中身")).toBe(content);
      expect(isHidden("中身")).toBe(false);
      expect(checkViewer).toHaveBeenCalledOnce();
    },
  );

  it.each(AWAYS)(
    "$title間に確かめた中身は、すぐに戻れば、次の答えを待たずに見せる",
    async ({ draw }) => {
      checkViewer.mockResolvedValue({ answer: "same" });
      const loading = Promise.withResolvers<void>();
      const { rerender } = render(draw(null));
      await act(async () => {});
      const content = screen.getByText("中身");
      await act(async () => rerender(draw(loading.promise)));
      cookies.pair = "y";
      await act(async () => void window.dispatchEvent(new Event("focus")));
      checkViewer.mockClear();
      checkViewer.mockReturnValue(new Promise(() => {}));

      await act(async () => {
        loading.resolve();
        rerender(draw(null));
      });

      expect(screen.getByText("中身")).toBe(content);
      expect(isHidden("中身")).toBe(false);
      expect(checkViewer).toHaveBeenCalledOnce();
    },
  );

  it("元の中身が隠れている間に出した通知は、中身と一緒に隠し、一緒に見せる", async () => {
    const saved = Promise.withResolvers<void>();
    checkViewer.mockResolvedValue({ answer: "same" });
    render(
      <ViewerWatch>
        <ToastProvider>
          <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
            <Announcer saved={saved.promise} />
          </PersonalContent>
        </ToastProvider>
      </ViewerWatch>,
    );
    await act(async () => {});
    const answer = Promise.withResolvers<ViewerReply>();
    checkViewer.mockReturnValue(answer.promise);
    await act(async () => {
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });

    await act(async () => saved.resolve());
    expect([isHidden("中身"), isHidden("保存しました")]).toEqual([true, true]);
    await act(async () => answer.resolve({ answer: "same" }));

    expect([isHidden("中身"), isHidden("保存しました")]).toEqual([false, false]);
  });

  it.each([
    { title: "裏に残る", isKept: true },
    { title: "無くなる", isKept: false },
  ])(
    "元の中身が、通知を出すのと同じ描画で$titleときも、通知は、確かめ直すまで隠す",
    async ({ isKept }) => {
      const saved = Promise.withResolvers<void>();
      checkViewer.mockResolvedValue({ answer: "same" });
      render(
        <ViewerWatch>
          <ToastProvider>
            <Departing isKept={isKept} saved={saved.promise} />
          </ToastProvider>
        </ViewerWatch>,
      );
      await act(async () => {});
      const answer = Promise.withResolvers<ViewerReply>();
      checkViewer.mockReturnValue(answer.promise);
      await act(async () => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      });

      await act(async () => saved.resolve());
      expect(isHidden("保存しました")).toBe(true);
      await act(async () => answer.resolve({ answer: "same" }));

      expect(isHidden("保存しました")).toBe(false);
    },
  );

  it("隠れている間に成立した見出しは、見せた後に 1 回だけ、見せたと知らせる", async () => {
    vi.stubGlobal("IntersectionObserver", SeenObserver);
    onTestFinished(() => void vi.unstubAllGlobals());
    const answer = Promise.withResolvers<ViewerReply>();
    checkViewer.mockReturnValue(answer.promise);
    const completion = { path: null, onShown: vi.fn() };
    render(
      <ViewerWatch>
        <PersonalContent attempt={null} pair="w" viewedAs="person" viewer="a">
          <CompletionHeading completion={completion}>できました</CompletionHeading>
        </PersonalContent>
      </ViewerWatch>,
    );
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    await settle();
    expect(isHidden("できました")).toBe(true);
    expect(completion.onShown).not.toHaveBeenCalled();

    await act(async () => answer.resolve({ answer: "same" }));
    await settle();

    expect(isHidden("できました")).toBe(false);
    expect(completion.onShown).toHaveBeenCalledOnce();
  });

  it.each([
    { title: "同じ人なら見せる", first: "same", answer: "same", isKept: true },
    {
      title: "同じ人なら、前の答えが違う人でも見せる",
      first: "changed",
      answer: "same",
      isKept: true,
    },
    { title: "違う人なら見せずに外す", first: "same", answer: "changed", isKept: false },
  ] as const)(
    "確かめ終えるまで見せない区画は、現れる前に送った照会の答えに従わない。その後の答えが、$title",
    async ({ first, answer, isKept }) => {
      const earlier = Promise.withResolvers<ViewerReply>();
      const later = Promise.withResolvers<ViewerReply>();
      checkViewer.mockReturnValueOnce(earlier.promise).mockReturnValue(later.promise);
      const person = { attempt: null, pair: "x", viewedAs: "person", viewer: "a" } as const;
      const draw = (isArrived: boolean) => (
        <ViewerWatch>
          <PersonalContent {...person}>
            <p>中身</p>
          </PersonalContent>
          {isArrived ? (
            <PersonalContent {...person} startsHidden>
              <p>結果</p>
            </PersonalContent>
          ) : null}
        </ViewerWatch>
      );
      const { rerender } = render(draw(false));
      await waitFor(() => expect(checkViewer).toHaveBeenCalledTimes(1));
      rerender(draw(true));
      await waitFor(() => expect(checkViewer).toHaveBeenCalledTimes(2));
      expect(isHidden("結果")).toBe(true);
      expect(isHidden("中身")).toBe(false);

      await act(async () => earlier.resolve({ answer: first }));
      expect(isHidden("結果")).toBe(true);

      await act(async () => later.resolve({ answer }));
      expect(screen.queryByText("結果") !== null).toBe(isKept);
      expect(document.querySelector('[data-personal="hidden"]')).toBeNull();
    },
  );

  it("違う人なら、中身を外す", async () => {
    checkViewer.mockResolvedValue({ answer: "changed" });
    await open("x");

    expect(screen.queryByText("中身")).toBeNull();
  });

  it("裏にある間に新着が届いたとき、組が替わっていたら、新着を渡さずに購読を閉じる", async () => {
    checkViewer.mockResolvedValue({ answer: "same" });
    let opened: OpenStreamOptions<string> | undefined;
    stream.openStream.mockImplementation((options: OpenStreamOptions<string>) => {
      opened = options;

      return { close: stream.close, resume: stream.resume };
    });
    render(
      <ViewerWatch>
        <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
          <Subscriber />
        </PersonalContent>
      </ViewerWatch>,
    );
    await act(async () => {});
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    checkViewer.mockClear();
    cookies.pair = "y";
    expect(stream.close).not.toHaveBeenCalled();

    await act(async () => opened?.onEvents(["新着"], toStreamCursor(2)));

    expect(stream.close).toHaveBeenCalledOnce();
    expect(onArrive).not.toHaveBeenCalled();
    expect(checkViewer).not.toHaveBeenCalled();
  });

  it.each<{ title: string; reply: ViewerReply; typed: string | null }>([
    { title: "同じ人なら、書きかけごと残す", reply: { answer: "same" }, typed: "書きかけ" },
    { title: "違う人なら、中身を外す", reply: { answer: "changed" }, typed: null },
    { title: "ログインしていなければ、中身を外す", reply: { answer: "signed-out" }, typed: null },
    { title: "その立場でなければ、中身を外す", reply: { answer: "lapsed" }, typed: null },
  ])("購読がログインの理由で打ち切られたら 1 度だけ訊き、$title", async ({ reply, typed }) => {
    const user = userEvent.setup();
    checkViewer.mockResolvedValue({ answer: "same" });
    let opened: OpenStreamOptions<string> | undefined;
    stream.openStream.mockImplementation((options: OpenStreamOptions<string>) => {
      opened = options;

      return { close: stream.close, resume: stream.resume };
    });
    render(
      <ViewerWatch>
        <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
          <Subscriber />
          <input aria-label="本文" />
        </PersonalContent>
      </ViewerWatch>,
    );
    await act(async () => {});
    await user.type(screen.getByRole("textbox", { name: "本文" }), "書きかけ");
    checkViewer.mockClear();
    checkViewer.mockResolvedValue(reply);

    await act(async () => opened?.onState({ kind: "stopped", reason: "viewer-changed" }));

    expect(checkViewer).toHaveBeenCalledOnce();
    expect(stream.openStream).toHaveBeenCalledOnce();
    const field = screen.queryByRole<HTMLInputElement>("textbox", { name: "本文" });
    expect(field?.value ?? null).toBe(typed);
  });

  it("購読がログインの理由で打ち切られたら、答えが届くまで中身を隠す。同じ人と分かった後にまた打ち切られても、隠さずに訊く", async () => {
    checkViewer.mockResolvedValue({ answer: "same" });
    let opened: OpenStreamOptions<string> | undefined;
    stream.openStream.mockImplementation((options: OpenStreamOptions<string>) => {
      opened = options;

      return { close: stream.close, resume: stream.resume };
    });
    render(
      <ViewerWatch>
        <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
          <Subscriber />
          <p>中身</p>
        </PersonalContent>
      </ViewerWatch>,
    );
    await act(async () => {});
    const answer = Promise.withResolvers<ViewerReply>();
    checkViewer.mockReturnValue(answer.promise);

    await act(async () => opened?.onState({ kind: "stopped", reason: "viewer-changed" }));
    expect(isHidden("中身")).toBe(true);
    await act(async () => answer.resolve({ answer: "same" }));
    expect(isHidden("中身")).toBe(false);
    checkViewer.mockClear();
    await act(async () => opened?.onState({ kind: "stopped", reason: "viewer-changed" }));

    expect(isHidden("中身")).toBe(false);
    expect(checkViewer).toHaveBeenCalledOnce();
    expect(stream.openStream).toHaveBeenCalledOnce();
  });

  it.each<{ title: string; reply: ViewerReply; typed: string | null }>([
    {
      title: "同じ人なら、書きかけを残し、また送れる",
      reply: { answer: "same" },
      typed: "書きかけ",
    },
    { title: "違う人なら、中身を外す", reply: { answer: "changed" }, typed: null },
    { title: "ログインしていなければ、中身を外す", reply: { answer: "signed-out" }, typed: null },
    { title: "その立場でなければ、中身を外す", reply: { answer: "lapsed" }, typed: null },
  ])("送信がログインの理由で断られたら 1 度だけ訊き、$title", async ({ reply, typed }) => {
    const user = userEvent.setup();
    checkViewer.mockResolvedValue({ answer: "same" });
    reserve.mockReset().mockResolvedValue(stoppedReply("person-changed", null));
    render(
      <ViewerWatch>
        <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
          <SubmissionRecordProvider
            actions={RECORDED}
            opened={openedWith()}
            operation="transfer"
            ports={RECORD_PORTS}
          >
            <RecordedForm />
          </SubmissionRecordProvider>
        </PersonalContent>
      </ViewerWatch>,
    );
    await act(async () => {});
    await user.type(screen.getByRole("textbox", { name: "本文" }), "書きかけ");
    checkViewer.mockClear();
    checkViewer.mockResolvedValue(reply);

    await user.click(screen.getByRole("button", { name: "送る" }));

    await waitFor(() => expect(checkViewer).toHaveBeenCalledOnce());
    await act(async () => {});
    const field = screen.queryByRole<HTMLInputElement>("textbox", { name: "本文" });
    expect(field?.value ?? null).toBe(typed);
    if (typed === null) return;

    await user.click(screen.getByRole("button", { name: "送る" }));

    await waitFor(() => expect(reserve).toHaveBeenCalledTimes(2));
  });

  it.each([{ pathname: "/reports" }, { search: "page=2" }])(
    "画面が替わったら（%j）、残っている中身の分を訊く。同じ画面の描き直しでは訊かない",
    async (next) => {
      checkViewer.mockResolvedValue({ answer: "same" });
      const { rerender } = await open("x");
      rerender(screenOf("x"));
      await act(async () => {});
      expect(checkViewer).toHaveBeenCalledOnce();

      Object.assign(screenPath, next);
      rerender(screenOf("x"));
      await act(async () => {});

      expect(checkViewer).toHaveBeenCalledTimes(2);
    },
  );

  it("ページを離れる知らせの中で、隠し終える", async () => {
    checkViewer.mockResolvedValue({ answer: "same" });
    await open("x");

    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));

    expect(screen.getByText("中身").closest('[data-personal="hidden"]')).not.toBeNull();
  });

  it("ページを離れる知らせの中では、先に決めていた分も隠し終える", async () => {
    checkViewer.mockResolvedValue({ answer: "same" });
    await open("x");
    cookies.pair = "y";
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(isHidden("中身")).toBe(false);

    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));

    expect(isHidden("中身")).toBe(true);
  });

  it("外れたら、きっかけを受けない", async () => {
    checkViewer.mockResolvedValue({ answer: "same" });
    const { unmount } = await open("x");
    const count = checkViewer.mock.calls.length;
    unmount();
    window.dispatchEvent(new Event("focus"));
    await act(async () => {});

    expect(checkViewer).toHaveBeenCalledTimes(count);
  });
});

describe("ViewerChangeNotice", () => {
  const show = (reasons: readonly DiscardReason[], ignoresLapse?: boolean) =>
    render(
      <PersonalWatch
        views={{ views: new Map(), reasons: new Set(reasons) }}
        watcher={{
          arrive: vi.fn(),
          leave: vi.fn(),
          isShown: () => true,
          reveal: () => true,
          isConfirmed: () => true,
          hear: vi.fn(),
        }}
      >
        <ViewerChangeNotice ignoresLapse={ignoresLapse} />
      </PersonalWatch>,
    );

  const RETURNING_HREF = `/login?returnUrl=${encodeURIComponent("/orders?page=2")}`;

  /** 戻る先を付ける部品の読み込みを `load` で見張り、その結果まで待たせる。 */
  const watchReturnLoad = (load: () => Promise<void>) => {
    const loaded = vi.fn(load);
    vi.doMock("@/model/return-url", async (importOriginal) => {
      await loaded();

      return importOriginal();
    });
    onTestFinished(() => vi.doUnmock("@/model/return-url"));

    return loaded;
  };

  afterEach(() => vi.unstubAllGlobals());

  it("捨てた物が無ければ、何も描かない", () => {
    expect(show([]).container).toBeEmptyDOMElement();
  });

  it.each<[DiscardReason[], string]>([
    [["unconfirmed", "lapsed", "signed-out", "changed"], "ログインしている人が変わりました。"],
    [["unconfirmed", "lapsed", "signed-out"], "ログインしていません。"],
    [["unconfirmed", "lapsed"], "ログインの状態が変わりました。"],
    [["unconfirmed"], "ログインしている人を確かめられませんでした。"],
  ])("理由が %j なら、強い順に 1 つだけ伝える", (reasons, title) => {
    show(reasons);

    expect(screen.getAllByRole("heading").map(({ textContent }) => textContent)).toEqual([title]);
  });

  it("管理への入口だけの画面では、権限が無くなったことを伝えない", () => {
    expect(show(["lapsed"], true).container).toBeEmptyDOMElement();
  });

  it("管理への入口だけの画面でも、ほかの理由は伝える", () => {
    show(["lapsed", "unconfirmed"], true);

    expect(screen.getByRole("heading")).toHaveTextContent("確かめられませんでした");
  });

  it("開いているメニューを閉じて、見出しへフォーカスを移す", async () => {
    const draw = (reasons: readonly DiscardReason[]) => (
      <PersonalWatch
        views={{ views: new Map(), reasons: new Set(reasons) }}
        watcher={{
          arrive: vi.fn(),
          leave: vi.fn(),
          isShown: () => true,
          reveal: () => true,
          isConfirmed: () => true,
          hear: vi.fn(),
        }}
      >
        <AppShellMenu items={[]} />
        <ViewerChangeNotice />
      </PersonalWatch>
    );
    const { rerender } = render(draw([]));
    await userEvent.click(screen.getByRole("button", { name: "メニューを開く" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    rerender(draw(["changed"]));

    await waitFor(() => expect(screen.getByRole("heading")).toHaveFocus());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("答えが言い切れない間は入力を残し、その立場でないと分かったら捨てて、見出しへフォーカスを移す", async () => {
    checkViewer.mockResolvedValue({ answer: "failed" });
    render(
      <ViewerWatch>
        <ViewerChangeNotice />
        <PersonalContent attempt="1" pair="x" viewedAs="registration" viewer="a">
          <input aria-label="名前" />
        </PersonalContent>
      </ViewerWatch>,
    );
    await act(async () => {});
    await userEvent.type(screen.getByLabelText("名前"), "書きかけ");
    expect(screen.getByLabelText("名前")).toHaveFocus();
    expect(screen.getByLabelText("名前")).toHaveValue("書きかけ");
    expect(screen.queryByRole("heading")).toBeNull();

    checkViewer.mockResolvedValue({ answer: "lapsed" });
    await act(async () => void window.dispatchEvent(new Event("focus")));

    expect(screen.queryByLabelText("名前")).toBeNull();
    expect(screen.getByRole("heading")).toHaveFocus();
  });

  it("ログインの後は、いまの画面へ戻す", async () => {
    vi.stubGlobal("location", { pathname: "/orders", search: "?page=2", reload: vi.fn() });
    show(["signed-out"]);

    await waitFor(() => expect(screen.getByRole("link")).toHaveAttribute("href", RETURNING_HREF));
  });

  it("戻る先を付ける部品を待たずに中身を外して伝え、読み終えたら行き先だけを替える", async () => {
    const loading = Promise.withResolvers<void>();
    const load = watchReturnLoad(() => loading.promise);
    vi.stubGlobal("location", { pathname: "/orders", search: "?page=2", reload: vi.fn() });
    checkViewer.mockResolvedValue({ answer: "signed-out" });
    render(
      <ViewerWatch>
        <ViewerChangeNotice />
        <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
          <p>中身</p>
        </PersonalContent>
      </ViewerWatch>,
    );
    await act(async () => {});

    await waitFor(() => expect(load).toHaveBeenCalledOnce());
    expect(screen.queryByText("中身")).toBeNull();
    const heading = screen.getByRole("heading", { name: "ログインしていません。" });
    const link = screen.getByRole("link", { name: "ログインする" });
    expect(heading).toHaveFocus();
    expect(link).toHaveAttribute("href", LOGIN_PATH);

    loading.resolve();

    await waitFor(() => expect(link).toHaveAttribute("href", RETURNING_HREF));
    expect(link).toBeInTheDocument();
    expect(heading).toHaveFocus();
  });

  it("戻る先を付ける部品を読み込めなければ、ログインの画面だけを指し続ける", async () => {
    const load = watchReturnLoad(() => Promise.reject(new Error("読み込めない")));
    show(["signed-out"]);
    await waitFor(() => expect(load).toHaveBeenCalledOnce());
    await act(async () => {});

    expect(screen.getByRole("link", { name: "ログインする" })).toHaveAttribute("href", LOGIN_PATH);
  });

  it("ログインへ進む操作を出さなければ、戻る先を付ける部品を読み込まない", async () => {
    const load = watchReturnLoad(() => Promise.resolve());
    show(["changed"]);
    await act(async () => {});

    expect(load).not.toHaveBeenCalled();
  });

  it("読み込み直す操作で、画面を読み込み直す", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { pathname: "/orders", search: "", reload });
    show(["changed"]);
    await userEvent.click(screen.getByRole("button"));

    expect(reload).toHaveBeenCalledOnce();
  });
});
