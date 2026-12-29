import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";

// Chromium は window に届く通知を、capture の指定によらず登録した順に渡す。描画の後に登録すると、
// ルーターが先に受け取り、応答を待っている移動を捨てる。
overlayHistoryStore.listen();
