/**
 * フォームから、送信の記録に残す項目を取り出す。
 *
 * @param formData - 送られたフォーム
 * @param names - 記録に残す項目の名前
 * @returns 項目の名前と値。空の項目は除く
 */
export function recordedFieldsOf(
  formData: FormData,
  names: readonly string[],
): readonly (readonly [name: string, value: string])[] {
  return names.flatMap((name) => {
    const value = formData.get(name);

    return typeof value === "string" && value !== "" ? [[name, value] as const] : [];
  });
}

/**
 * 記録した項目を、フォームの形に戻す。
 *
 * @param content - 記録した項目の名前と値
 * @returns 項目を載せたフォーム
 */
export function formDataOf(content: readonly (readonly [name: string, value: string])[]): FormData {
  const formData = new FormData();
  for (const [name, value] of content) formData.append(name, value);

  return formData;
}
