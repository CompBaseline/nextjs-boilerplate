import { browserAttemptContext, verifySession } from "@/adapters/server/auth/session";
import { MypageLogoutForm } from "@/features/account/mypage/header";

/** マイページのログアウト操作。 */
export async function MypageLogout() {
  if ((await verifySession()) === null) return null;

  const context = await browserAttemptContext();

  return <MypageLogoutForm formKey={context?.formKey} />;
}
