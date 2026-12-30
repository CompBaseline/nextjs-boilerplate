"use client";

import { type ChangeEvent, useActionState, useCallback, useId, useState } from "react";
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
import { SESSION_ROLE, type SessionRole } from "@/model/session";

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

/** 画面が値を持つ項目の名前。送信の項目の名前と同じ綴り。 */
type ValueField = "subject" | "role" | "expiresInSeconds" | "issuerUrl" | "accessToken";

/** 既定の subject。実在の利用者を指さない値にしておく。 */
const DEFAULT_SUBJECT = "dev-user";

/** 既定の失効までの秒数。 */
const DEFAULT_EXPIRES_IN_SECONDS = "3600";

const ROLE_LABEL: Readonly<Record<SessionRole, string>> = {
  [SESSION_ROLE.user]: "一般利用者",
  [SESSION_ROLE.admin]: "管理者",
};

// sample:begin
/** 登録状態の選択肢。 */
const REGISTRATION_OPTIONS = [
  { value: "", label: "登録済み" },
  { value: "eligible", label: "未登録" },
  { value: "unavailable", label: "利用不可" },
] as const;
// sample:end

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
 * IdP を通さずに session を発行する指定。
 *
 * @remarks
 * 「API 接続モード」が入っているときはトークンを取りに行き、貼る欄の代わりに接続先を出します。
 * 両方を同時に出さないでください（[画面要件](../../../../../docs/spec/route/dev/session/page.screen.md)）。
 *
 * 打った値は画面が持ちます。送信が終わると form は最初の値へ戻るので、持たないと、弾かれた理由が
 * 既定値の隣に出ます。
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
  const [values, setValues] = useState<Record<ValueField, string>>({
    subject: DEFAULT_SUBJECT,
    role: SESSION_ROLE.user,
    expiresInSeconds: DEFAULT_EXPIRES_IN_SECONDS,
    issuerUrl: defaultIssuer,
    accessToken: "",
  });
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const feedback = toFeedback(state, authorization);
  // sample:replace-begin
  const [registration, setRegistration] = useState("");
  /**
   * 選ばれた登録状態を覚える。
   *
   * @param event - 登録状態の radio の change event。
   */
  const changeRegistration = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setRegistration(event.currentTarget.value);
  }, []);
  const registrationOptions = connectsLiveApi ? null : (
    <RadioGroupNative>
      <legend className="mb-3 font-emphasis text-sm">登録状態</legend>
      {REGISTRATION_OPTIONS.map(({ value, label }) => (
        <div className="flex items-center gap-2" key={value}>
          <RadioGroupNativeItem
            checked={registration === value}
            id={`${subjectId}-registration-${value}`}
            name="registration"
            onChange={changeRegistration}
            value={value}
          />
          <Label htmlFor={`${subjectId}-registration-${value}`}>{label}</Label>
        </div>
      ))}
    </RadioGroupNative>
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
  /**
   * 打たれた値を、その欄の名前で覚える。
   *
   * @param event - 入力欄か役割の radio の change event。
   */
  const changeValue = useCallback((event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = event.currentTarget;

    setValues((current) => ({ ...current, [name]: value }));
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
        {(control) => (
          <Input {...control} name="subject" onChange={changeValue} value={values.subject} />
        )}
      </FormField>

      <RadioGroupNative>
        <legend className="mb-3 font-emphasis text-sm">役割</legend>
        {Object.values(SESSION_ROLE).map((role) => (
          <div className="flex items-center gap-2" key={role}>
            <RadioGroupNativeItem
              checked={values.role === role}
              id={`${subjectId}-${role}`}
              name="role"
              onChange={changeValue}
              value={role}
            />
            <Label htmlFor={`${subjectId}-${role}`}>{ROLE_LABEL[role]}</Label>
          </div>
        ))}
      </RadioGroupNative>

      {registrationOptions}

      <FormField
        controlId={expiresId}
        description={EXPIRES_DESCRIPTION}
        label="失効までの秒数"
        message={errors?.expiresInSeconds?.[0]}
        required
      >
        {(control) => (
          <Input
            {...control}
            inputMode="numeric"
            name="expiresInSeconds"
            onChange={changeValue}
            value={values.expiresInSeconds}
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

      {issuesToken ? (
        <FormField
          controlId={issuerId}
          description={ISSUER_DESCRIPTION}
          label="IdP の接続先"
          message={errors?.issuerUrl?.[0]}
          required
        >
          {(control) => (
            <Input
              {...control}
              className="font-mono text-xs"
              inputMode="url"
              name="issuerUrl"
              onChange={changeValue}
              value={values.issuerUrl}
            />
          )}
        </FormField>
      ) : null}

      {issuesToken ? null : (
        <FormField
          controlId={tokenId}
          description={TOKEN_DESCRIPTION}
          label="Access Token（任意）"
          message={errors?.accessToken?.[0]}
          required={false}
        >
          {(control) => (
            <Textarea
              {...control}
              className="font-mono text-xs"
              name="accessToken"
              onChange={changeValue}
              rows={4}
              value={values.accessToken}
            />
          )}
        </FormField>
      )}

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
