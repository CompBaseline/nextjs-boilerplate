/** このタブが成立を見せた操作と、送っている最中の操作の照合値。画面が作り直されても残す。 */
export const knownCompletions = new Set<string>();

/** {@link knownCompletions} のうち、送っている最中で、成立したとはまだ言えない操作の照合値。 */
export const sendingSubmissions = new Set<string>();
