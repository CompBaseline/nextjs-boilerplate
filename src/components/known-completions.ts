/** このタブが送っている最中の操作の照合値。結果が返れば、成立でも失敗でも外す。画面が作り直されても残す。 */
export const sendingSubmissions = new Set<string>();

/** このタブが成立を見せた操作の照合値。まだ見せていない成立は入れない。画面が作り直されても残す。 */
export const shownCompletions = new Set<string>();
