import { usePresence } from '@/features/presence/hooks/usePresence';

/** "En línea" with a green dot, or "Activo hace 5 min"; nothing when they don't share it. */
export default function PresenceLabel({
  uid,
  fallback = null,
  className = '',
}: {
  uid: string | null | undefined;
  /** Shown when there is no presence to show. */
  fallback?: string | null;
  className?: string;
}) {
  const presence = usePresence(uid);
  const label = presence?.label ?? fallback;
  if (!label) return null;
  return (
    <span className={`inline-flex min-w-0 items-center gap-1.5 ${className}`}>
      {presence?.online && (
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
      )}
      <span className="truncate">{label}</span>
    </span>
  );
}
