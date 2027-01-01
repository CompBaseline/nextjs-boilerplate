import { browserAttemptContext, verifySession } from "@/adapters/server/auth/session";
import { PersonalArea } from "@/app/personal-area";
import { MypageLogoutForm } from "@/features/account/mypage/header";

/** マイページのログアウト操作。 */
export async function MypageLogout() {
  if ((await verifySession()) === null) return null;

  const context = await browserAttemptContext();

  return (
    <PersonalArea viewedAs="person">
      <MypageLogoutForm formKey={context?.formKey} />
    </PersonalArea>
  );
}
