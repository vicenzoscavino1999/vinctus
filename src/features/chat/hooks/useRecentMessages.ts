import { useConversationMessages } from './useConversationMessages';
import { getBlockedUsers } from '@/features/chat/api';
import { loadClearedConversations } from '@/features/chat/lib/clearedConversations';
import { useSessionResource } from '@/shared/hooks/useSessionResource';

export function useRecentMessages(conversationId: string | null, uid: string | null) {
  const history = useConversationMessages(conversationId, uid ?? undefined);
  const blocks = useSessionResource(uid ? 'blocked:' + uid : null, () => getBlockedUsers(uid!));
  const clearedAt = conversationId && uid ? loadClearedConversations(uid)[conversationId] : null;
  const blocked = blocks.data;
  const messages = blocked
    ? history.messages.filter(
        (message) =>
          !blocked.includes(message.senderId) &&
          (!clearedAt || message.createdAt.getTime() > clearedAt),
      )
    : [];
  return {
    ...history,
    messages,
    ready: history.ready && !!blocks.data,
    hasMore: history.hasMore && !!blocks.data,
    error: blocks.error ? 'No se pudieron cargar tus preferencias de privacidad.' : history.error,
    retry: blocks.error ? blocks.reload : history.retry,
  };
}
