import { create } from "zustand"
import type { Attachment } from "../components/chat/ImageAttachments"

// EN: Keep content from an incoming Android share intent in memory until a chat screen consumes it. This store does not send anything.
// RU: Храним полученные через меню Android материалы в памяти, пока их не заберёт экран чата. Само хранилище ничего не отправляет.
export interface PendingShare {
  text: string
  attachments: Attachment[]
}
interface ShareState {
  pending: PendingShare | null
  setPending: (p: PendingShare) => void
  take: () => PendingShare | null
}
export const useShare = create<ShareState>((set, get) => ({
  pending: null,
  setPending: (pending) => set({ pending }),
  // EN: Reading consumes the draft so another render or screen cannot apply it twice.
  // RU: При чтении забираем черновик, чтобы повторная отрисовка или другой экран не применили его дважды.
  take: () => {
    const p = get().pending
    if (p) set({ pending: null })
    return p
  },
}))
