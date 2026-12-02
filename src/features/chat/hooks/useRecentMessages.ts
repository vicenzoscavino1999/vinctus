import { useEffect, useState } from 'react';
import { loadClearedConversations } from '@/features/chat/lib/clearedConversations';
import { subscribeToMessages, type MessageRead } from '@/features/chat/api';

/**
 * The conversation's latest messages (the same page the thread opens with), for the details'
 * files and search.
 */
export function useRecentMessages(conversationId: string | null, uid: string | null) {
  const key = JSON.stringify([conversationId, uid]);
  const [state, setState] = useState<{ key: string; messages: MessageRead[] }>({
    key: '',
    messages: [],
  });

  useEffect(() => {
    if (!conversationId || !uid) return;
    try {
      return subscribeToMessages(conversationId, (messages) => setState({ key, messages }));
    } catch (error) {
      console.error('Error loading the conversation messages:', error);
    }
  }, [conversationId, uid, key]);

  if (state.key !== key || !uid || !conversationId) return [];
  const clearedAt = loadClearedConversations(uid)[conversationId];
  return clearedAt
    ? state.messages.filter((message) => message.createdAt.getTime() > clearedAt)
    : state.messages;
}
