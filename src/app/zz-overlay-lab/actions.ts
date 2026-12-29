"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

export async function sendAndMove(to: string) {
  redirect(to);
}

/** カートの数量の変更と同じ取り直し方。 */
export async function renew() {
  // eslint-disable-next-line project-rules/no-app-wide-revalidate -- カートの操作と同じ形で確かめる
  revalidatePath("/", "layout");
}
