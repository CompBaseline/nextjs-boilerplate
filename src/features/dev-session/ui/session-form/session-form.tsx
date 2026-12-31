"use client";

import {
  type ChangeEvent,
  type ComponentProps,
  useActionState,
  useCallback,
  useId,
  useState,
} from "react";
import { useFormStatus } from "react-dom";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Button } from "@/components/design-system/action/button/button";
import { Input } from "@/components/design-system/form/input/input";
import { Label } from "@/components/design-system/form/label/label";
import {
  RadioGroupNative,
  RadioGroupNativeItem,
} from "@/components/design-system/form/radio-group-native/radio-group-native";
import { SwitchNative } from "@/components/design-system/form/switch-native/switch-native";
import { Textarea } from "@/components/design-system/form/textarea/textarea";
import { FormField } from "@/components/patterns/form-field/form-field";
import { idleActionState } from "@/model/action-state";
import { SESSION_ROLE } from "@/model/session";

import { AUTHORIZE_ERROR, type AuthorizeError } from "../../authorize-error";
import type { DevSessionFormState, IssueDevSessionAction } from "../../form-state";
import { DEV_AUTHORIZE_PATH, RETURN_URL_PARAM, STATE_PARAM } from "../../paths";

/**
 * 認可の往復の途中で開かれたときに、route segment から渡されるもの。
 *
 * @remarks
 * 理由が立つのは認可 endpoint から戻されたときだけで、そのときは対応づける値も必ず載っています。
 */
export type AuthorizationHandoff = {
  /** 要求と応答を対応づける値。送信へそのまま載せる。 */
  readonly state: string;
  /** 認可を成立させられなかった理由。初めて開いたときは null。 */
  readonly notice: AuthorizeError | null;
};

/** {@link DevSessionForm} の props。 */
export type DevSessionFormProps = {
  /** 発行したあとの戻り先。 */
  returnUrl: string;
  /**
   * 認可の往復からの引き渡し。直接開いたときは null。
   *
   * @remarks
   * **送信先が変わります。** 入っていれば認可 endpoint（`/dev/session/authorize`）へ素の form で
   * 送り、入っていなければ Server Action へ送ります。
   */
  authorization: AuthorizationHandoff | null;
  /** 発行の送信先。route が渡す。 */
  action: IssueDevSessionAction;
  /**
   * 実物の API へ繋いでいるか。
   *
   * @remarks
   * トークンを取りに行くかどうかの**既定**にします。画面が推測すると、設定を変えるたびに
   * 既定と実態がずれます。切り替え自体は残すので、繋ぎ先と違う組み合わせも試せます。
   */
  connectsLiveApi: boolean;
  /**
   * 設定が指している IdP。接続先の**初期値**にする。
   *
   * @remarks
   * 初期値であって固定値ではなく、書き換えられる形で出します（[画面要件](../../../../../docs/spec/route/dev/session/page.screen.md)）。
   */
  defaultIssuer: string;
};

/** 既定の subject。実在の利用者を指さない値にしておく。 */
const DEFAULT_SUBJECT = "dev-user";

/** 既定の失効までの秒数。 */
const DEFAULT_EXPIRES_IN_SECONDS = "3600";

/** 択一の選択肢 1 つ。 */
type RadioOption = {
  /** 送る値。 */
  readonly value: string;
  /** 見せる名前。 */
  readonly label: string;
};

/** 役割の選択肢。 */
const ROLE_OPTIONS: readonly RadioOption[] = [
  { value: SESSION_ROLE.admin, label: "管理者" },
  { value: SESSION_ROLE.user, label: "一般利用者" },
];

const SUBJECT_DESCRIPTION = "この値がそのまま session の利用者 ID になります。";
const EXPIRES_DESCRIPTION = "短くすると、失効したあとの見え方をその場で確かめられます。";
const ISSUER_DESCRIPTION =
  "いま叩いている API が期待する IdP を指します。設定の値を初期値にしていますが、口を分けて並行して立てているならそちらへ書き換えます。";
const TOKEN_DESCRIPTION = "自分で取ったトークンを使うときだけ貼ります。空欄でも発行はできます。";

/** 理由ごとの案内。 */
const NOTICE_TEXT = {
  [AUTHORIZE_ERROR.INVALID]: "発行の指定を確認してください。",
  [AUTHORIZE_ERROR.UNAVAILABLE]:
    "IdP からトークンを取れませんでした。接続先を確かめてから、もう一度お試しください。",
} as const satisfies Readonly<Record<AuthorizeError, string>>;

const SUBMIT_LABEL = "この内容で入る";
const PENDING_LABEL = "session を発行しています";

/**
 * 送信の下に出す 1 文を決める。
 *
 * @remarks
 * 出所が 2 つあります。その場で発行する送信の結果（Server Action の戻り値）と、認可 endpoint が
 * URL で戻した理由です。**同時には立ちません** —— 送信先はどちらか一方だけなので、直近の送信の
 * 結果があればそちらを採ります。
 *
 * @param state - その場で発行した送信の結果。
 * @param authorization - 認可の往復からの引き渡し。直接開いたときは null。
 * @returns 出す 1 文。無ければ null。
 */
function toFeedback(
  state: DevSessionFormState,
  authorization: AuthorizationHandoff | null,
): string | null {
  if (state.status === "error") {
    return state.formError;
  }

  const notice = authorization?.notice ?? null;

  return notice === null ? null : NOTICE_TEXT[notice];
}

/** 送信部。`useFormStatus` は form の子でしか状態を読めないため切り出している。 */
function IssueSubmit() {
  const { pending } = useFormStatus();

  return (
    <Button aria-label={pending ? PENDING_LABEL : undefined} aria-disabled={pending} type="submit">
      {SUBMIT_LABEL}
    </Button>
  );
}

/**
 * 打った文を持つ 1 行の欄。
 *
 * @remarks
 * 送信が終わると form は最初の値へ戻るので、持たないと、弾かれた理由が既定値の隣に出ます。
 *
 * **値は欄ごとに持ちます。** ほかの欄の変更でこの欄まで描き直すと、画面がつながる前に打たれて、まだ
 * 伝わっていない文を、最初の値で上書きします。
 */
function HeldInput({
  initialValue,
  ...props
}: Omit<ComponentProps<typeof Input>, "defaultValue" | "onChange" | "value"> & {
  /** 最初に入れておく値。 */
  initialValue: string;
}) {
  const [value, setValue] = useState(initialValue);
  /**
   * 打たれた文を覚える。
   *
   * @param event - 入力欄の change event。
   */
  const keep = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setValue(event.currentTarget.value);
  }, []);

  return <Input {...props} onChange={keep} value={value} />;
}

/**
 * 打った文を持つ複数行の欄。空で始まる。値を欄ごとに持つ理由は {@link HeldInput} と同じ。
 *
 * @param props - 欄へそのまま渡す属性。
 */
function HeldTextarea(
  props: Omit<ComponentProps<typeof Textarea>, "defaultValue" | "onChange" | "value">,
) {
  const [value, setValue] = useState("");
  /**
   * 打たれた文を覚える。
   *
   * @param event - 入力欄の change event。
   */
  const keep = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => {
    setValue(event.currentTarget.value);
  }, []);

  return <Textarea {...props} onChange={keep} value={value} />;
}

/** 選んだ値を持つ、択一の選択肢。値を持つ理由は {@link HeldInput} と同じ。 */
function HeldRadioGroup({
  initialValue,
  legend,
  name,
  options,
}: {
  /** 最初に選んでおく値。 */
  initialValue: string;
  /** 選択肢の全体に付ける名前。 */
  legend: string;
  /** 送信の項目の名前。 */
  name: string;
  /** 選択肢。並べる順。 */
  options: readonly RadioOption[];
}) {
  const id = useId();
  const [selected, setSelected] = useState(initialValue);
  /**
   * 選ばれた値を覚える。
   *
   * @param event - radio の change event。
   */
  const select = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setSelected(event.currentTarget.value);
  }, []);

  return (
    <RadioGroupNative>
      <legend className="mb-3 font-emphasis text-sm">{legend}</legend>
      {options.map(({ label, value }) => (
        <div className="flex items-center gap-2" key={value}>
          <RadioGroupNativeItem
            checked={selected === value}
            id={`${id}-${value}`}
            name={name}
            onChange={select}
            value={value}
          />
          <Label htmlFor={`${id}-${value}`}>{label}</Label>
        </div>
      ))}
    </RadioGroupNative>
  );
}

/**
 * IdP を通さずに session を発行する指定。
 *
 * @remarks
 * 「API 接続モード」が入っているときはトークンを取りに行き、貼る欄の代わりに接続先を出します。
 * 両方を同時に出さないでください（[画面要件](../../../../../docs/spec/route/dev/session/page.screen.md)）。
 * 使わない方の欄は、外さずに隠します。外すと、切り替えて戻したときに打った値が消えます。
 *
 * 認可の往復の途中は素の form 送信になり、送信中の表示と項目ごとの理由は出ません
 * （[機能要件](../../../../../docs/spec/route/dev/session/page.function.md)）。
 */
export function DevSessionForm({
  returnUrl,
  authorization,
  action,
  connectsLiveApi,
  defaultIssuer,
}: DevSessionFormProps) {
  const [state, formAction] = useActionState<DevSessionFormState, FormData>(
    action,
    idleActionState(),
  );
  const subjectId = useId();
  const expiresId = useId();
  const tokenId = useId();
  const issueTokenId = useId();
  const issuerId = useId();
  const [issuesToken, setIssuesToken] = useState(connectsLiveApi);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const feedback = toFeedback(state, authorization);
  // sample:replace-begin
  const registrationOptions = connectsLiveApi ? null : (
    <HeldRadioGroup
      initialValue=""
      legend="登録状態"
      name="registration"
      options={[
        { value: "", label: "登録済み" },
        { value: "eligible", label: "未登録" },
        { value: "unavailable", label: "利用不可" },
      ]}
    />
  );
  // sample:replace-with
  // = const registrationOptions: null = null;
  // sample:replace-end
  /**
   * API 接続モードの切り替えから、トークンを取りに行くかの状態を更新する。
   *
   * @param event - switch の change event。
   */
  const toggleIssuesToken = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setIssuesToken(event.currentTarget.checked);
  }, []);

  return (
    <form
      action={authorization === null ? formAction : DEV_AUTHORIZE_PATH}
      className="flex flex-col gap-6"
      method={authorization === null ? undefined : "post"}
    >
      <input name={RETURN_URL_PARAM} type="hidden" value={returnUrl} />
      {authorization === null ? null : (
        <input name={STATE_PARAM} type="hidden" value={authorization.state} />
      )}

      <FormField
        controlId={subjectId}
        description={SUBJECT_DESCRIPTION}
        label="誰として入るか"
        message={errors?.subject?.[0]}
        required
      >
        {(control) => <HeldInput {...control} initialValue={DEFAULT_SUBJECT} name="subject" />}
      </FormField>

      <HeldRadioGroup
        initialValue={SESSION_ROLE.user}
        legend="役割"
        name="role"
        options={ROLE_OPTIONS}
      />

      {registrationOptions}

      <FormField
        controlId={expiresId}
        description={EXPIRES_DESCRIPTION}
        label="失効までの秒数"
        message={errors?.expiresInSeconds?.[0]}
        required
      >
        {(control) => (
          <HeldInput
            {...control}
            initialValue={DEFAULT_EXPIRES_IN_SECONDS}
            inputMode="numeric"
            name="expiresInSeconds"
          />
        )}
      </FormField>

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <SwitchNative
            checked={issuesToken}
            id={issueTokenId}
            name="issueAccessToken"
            onChange={toggleIssuesToken}
          />
          <Label htmlFor={issueTokenId}>API 接続モード</Label>
        </div>
        <p className="text-sm text-muted-foreground">
          {issuesToken
            ? "上の「誰として入るか」で開発用 IdP からトークンを取り、session に載せます。実物の API へそのまま繋がります。"
            : "検証されない前提のトークンを載せます。モックへ繋いでいる間はこれで足ります。"}
        </p>
      </div>

      <div hidden={!issuesToken}>
        <FormField
          controlId={issuerId}
          description={ISSUER_DESCRIPTION}
          label="IdP の接続先"
          message={errors?.issuerUrl?.[0]}
          required
        >
          {(control) => (
            <HeldInput
              {...control}
              className="font-mono text-xs"
              disabled={!issuesToken}
              initialValue={defaultIssuer}
              inputMode="url"
              name="issuerUrl"
            />
          )}
        </FormField>
      </div>

      <div hidden={issuesToken}>
        <FormField
          controlId={tokenId}
          description={TOKEN_DESCRIPTION}
          label="Access Token（任意）"
          message={errors?.accessToken?.[0]}
          required={false}
        >
          {(control) => (
            <HeldTextarea
              {...control}
              className="font-mono text-xs"
              disabled={issuesToken}
              name="accessToken"
              rows={4}
            />
          )}
        </FormField>
      </div>

      <div className="flex flex-col gap-2">
        <IssueSubmit />
        {feedback === null ? null : (
          <FormFeedback
            description={feedback}
            title="session を発行できませんでした"
            variant="destructive"
          />
        )}
      </div>
    </form>
  );
}
