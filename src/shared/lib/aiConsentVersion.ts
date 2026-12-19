export function isCurrentAISource(source: unknown): boolean {
  return source === 'v2:settings' || source === 'v2:ai_chat' || source === 'v2:arena';
}
