import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { trackFirestoreWrite } from '@/shared/lib/devMetrics';
import { db } from '@/shared/lib/firebase';
import { COLLECTIONS } from '@/shared/lib/firestore/firestoreContract';

export type PushPlatform = 'web' | 'ios';

/**
 * A device that receives push alerts: push_tokens/{token}. Whoever is signed in on the device
 * owns it; saving it again after a change of account moves it to the new person
 * (firestore.rules). The Cloud Functions (functions/src/push.ts) send to these.
 */
export async function savePushToken(
  uid: string,
  token: string,
  platform: PushPlatform,
): Promise<void> {
  trackFirestoreWrite('firestore.setDoc');
  await setDoc(doc(db, COLLECTIONS.pushTokens, token), {
    uid,
    token,
    platform,
    updatedAt: serverTimestamp(),
  });
}

/** Stops alerts to a device of the signed-in user; deleting a missing one is a no-op. */
export async function deletePushToken(token: string): Promise<void> {
  trackFirestoreWrite('firestore.deleteDoc');
  await deleteDoc(doc(db, COLLECTIONS.pushTokens, token));
}
