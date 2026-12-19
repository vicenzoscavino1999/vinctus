import { auth } from '@/shared/lib/firebase';
import {
  likeArenaDebateWithSync as likeArenaDebateWithSyncRaw,
  saveArenaDebateWithSync as saveArenaDebateWithSyncRaw,
  unlikeArenaDebateWithSync as unlikeArenaDebateWithSyncRaw,
  unsaveArenaDebateWithSync as unsaveArenaDebateWithSyncRaw,
} from '@/shared/lib/firestore';
import type { CreateDebateParams, CreateDebateResult } from '@/features/arena/types';
import { LIMITS } from '@/shared/lib/firestore/firestoreContract';

interface SaveArenaDebateInput {
  debateId: string;
  topic: string;
  personaA: string;
  personaB: string;
  summary?: string | null;
  verdictWinner?: 'A' | 'B' | 'draw' | null;
}

export async function createDebate(params: CreateDebateParams): Promise<CreateDebateResult> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Inicia sesión para crear debates.');
  const result = await fetch('/api/arena', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const payload = await result.json().catch(() => null);
  if (!result.ok || !payload?.success || !payload.debateId) {
    throw new Error(payload?.error || 'No se pudo generar el debate. Intenta de nuevo.');
  }
  return payload;
}

export async function saveArenaDebateWithSync(
  input: SaveArenaDebateInput,
  uid: string,
): Promise<void> {
  const safeUid = uid.trim();
  const safeDebateId = input.debateId.trim();
  const safeTopic = input.topic.trim();
  const safePersonaA = input.personaA.trim();
  const safePersonaB = input.personaB.trim();

  if (!safeUid || !safeDebateId || !safeTopic || !safePersonaA || !safePersonaB) {
    throw new Error('No se pudo guardar el debate por datos incompletos.');
  }

  const safeSummary =
    typeof input.summary === 'string' && input.summary.trim().length > 0
      ? input.summary.trim().slice(0, LIMITS.savedArenaDebates.summaryMaxLength)
      : null;

  const safeWinner =
    input.verdictWinner === 'A' || input.verdictWinner === 'B' || input.verdictWinner === 'draw'
      ? input.verdictWinner
      : null;

  await saveArenaDebateWithSyncRaw(
    {
      debateId: safeDebateId,
      topic: safeTopic.slice(0, LIMITS.savedArenaDebates.topicMaxLength),
      personaA: safePersonaA.slice(0, LIMITS.savedArenaDebates.personaMaxLength),
      personaB: safePersonaB.slice(0, LIMITS.savedArenaDebates.personaMaxLength),
      summary: safeSummary,
      verdictWinner: safeWinner,
    },
    safeUid,
  );
}

export async function unsaveArenaDebateWithSync(debateId: string, uid: string): Promise<void> {
  const safeUid = uid.trim();
  const safeDebateId = debateId.trim();
  if (!safeUid || !safeDebateId) {
    throw new Error('No se pudo actualizar el guardado del debate.');
  }
  await unsaveArenaDebateWithSyncRaw(safeDebateId, safeUid);
}

export async function likeArenaDebateWithSync(debateId: string, uid: string): Promise<void> {
  const safeUid = uid.trim();
  const safeDebateId = debateId.trim();
  if (!safeUid || !safeDebateId) {
    throw new Error('No se pudo registrar el like del debate.');
  }
  await likeArenaDebateWithSyncRaw(safeDebateId, safeUid);
}

export async function unlikeArenaDebateWithSync(debateId: string, uid: string): Promise<void> {
  const safeUid = uid.trim();
  const safeDebateId = debateId.trim();
  if (!safeUid || !safeDebateId) {
    throw new Error('No se pudo actualizar el like del debate.');
  }
  await unlikeArenaDebateWithSyncRaw(safeDebateId, safeUid);
}
