import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { pollWhileVisible } from "../lib/poll";

const POLL_INTERVAL_MS = 30_000;

/** Total de mensagens não lidas na Central de Atendimento, pra badge na sidebar. */
export function useUnreadConversations() {
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const result = await api.get<{ unreadCount: number }>("/conversations/unread-count");
        if (!cancelled) setUnreadCount(result.unreadCount);
      } catch {
        // falha de rede pontual — mantém o último estado conhecido
      }
    }

    const stop = pollWhileVisible(poll, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  return unreadCount;
}
