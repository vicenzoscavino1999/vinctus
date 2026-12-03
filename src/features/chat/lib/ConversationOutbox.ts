import { openDB, type IDBPDatabase } from 'idb';
import {
  sendMessage,
  uploadMessageAttachment,
  type MessageAttachmentRead,
} from '@/features/chat/api';
import { validateChatFile } from '@/shared/lib/chat-media';
import { LIMITS } from '@/shared/lib/firestore/firestoreContract';

export type PendingFile = { id: string; file: File };
export type OutboxMessage = {
  id: string;
  text: string;
  files: PendingFile[];
  uploaded: Map<string, MessageAttachmentRead>;
};
type Session = {
  draft: string;
  files: PendingFile[];
  failed: OutboxMessage[];
  pending: string | null;
  progress: number;
  error: string | null;
  draftConflict: boolean;
};
const EMPTY: Session = {
  draft: '',
  files: [],
  failed: [],
  pending: null,
  progress: 0,
  error: null,
  draftConflict: false,
};
const keyFor = (uid: string, conversationId: string) => JSON.stringify([uid, conversationId]);

/** Drafts and retry IDs belong to a specific account and conversation, including during awaits. */
export class ConversationOutbox {
  private sessions = new Map<string, Session>();
  private database?: Promise<IDBPDatabase>;
  private revisions = new Map<string, string | undefined>();
  private restores = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();
  constructor(private deps = { send: sendMessage, upload: uploadMessageAttachment }) {}
  private db() {
    return (this.database ??= openDB('vinctus-chat-drafts-v1', 1, {
      upgrade(db) {
        db.createObjectStore('drafts');
      },
    }).catch((error) => {
      this.database = undefined;
      throw error;
    }));
  }
  restore(uid: string, id: string, reload = false) {
    const key = keyFor(uid, id);
    const existing = this.restores.get(key);
    if (existing && !reload) return existing;
    const before = this.snapshot(uid, id);
    const task = (async () => {
      try {
        const db = await this.db();
        const tx = db.transaction('drafts');
        const [revision, draft, files, failed] = await Promise.all([
          tx.store.get([key, 'revision']),
          tx.store.get([key, 'draft']),
          tx.store.get([key, 'files']),
          tx.store.getAll(IDBKeyRange.bound([key, 'message'], [key, 'message', []])),
        ]);
        const current = this.snapshot(uid, id);
        if (reload && (current.draft !== before.draft || current.files !== before.files)) return;
        this.revisions.set(key, revision);
        this.patch(uid, id, {
          draft: draft ?? '',
          files: files ?? [],
          failed: failed ?? [],
          draftConflict: false,
          error: null,
        });
      } catch {
        this.patch(uid, id, { error: 'El guardado local no está disponible en este navegador.' });
      }
    })();
    this.restores.set(key, task);
    return task;
  }
  private async persist(
    uid: string,
    id: string,
    changes: Partial<Pick<Session, 'draft' | 'files'>>,
    message?: OutboxMessage | string,
  ) {
    const key = keyFor(uid, id);
    if (!this.revisions.has(key)) return true; // Storage unavailable: keep the live composer usable.
    const editing = changes.draft !== undefined || changes.files !== undefined;
    if (editing && this.snapshot(uid, id).draftConflict) return false;
    const before = this.revisions.get(key);
    const next = editing ? crypto.randomUUID() : undefined;
    // Reserve the revision before awaiting so this tab's consecutive edits are ordered.
    if (next) this.revisions.set(key, next);
    try {
      const tx = (await this.db()).transaction('drafts', 'readwrite');
      if (next && (await tx.store.get([key, 'revision'])) !== before) {
        await tx.done;
        this.patch(uid, id, { draftConflict: true });
        return false;
      }
      const writes = Object.entries(changes).map(([field, value]) =>
        value.length ? tx.store.put(value, [key, field]) : tx.store.delete([key, field]),
      );
      if (next) writes.push(tx.store.put(next, [key, 'revision']));
      if (typeof message === 'string') writes.push(tx.store.delete([key, 'message', message]));
      else if (message) writes.push(tx.store.put(message, [key, 'message', message.id]));
      await Promise.all([...writes, tx.done]);
      return true;
    } catch {
      if (next && this.revisions.get(key) === next) this.revisions.set(key, before);
      this.patch(uid, id, { error: 'No se pudo guardar el borrador en este dispositivo.' });
      return false;
    }
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = (uid: string, conversationId: string) =>
    this.sessions.get(keyFor(uid, conversationId)) ?? EMPTY;
  private patch(uid: string, id: string, change: Partial<Session>) {
    this.sessions.set(keyFor(uid, id), { ...this.snapshot(uid, id), ...change });
    this.listeners.forEach((listener) => listener());
  }
  draft(uid: string, id: string, draft: string) {
    this.patch(uid, id, { draft });
    void this.persist(uid, id, { draft });
  }
  add(uid: string, id: string, files: File[]) {
    const state = this.snapshot(uid, id);
    if (state.files.length + files.length > 10)
      throw new Error('Puedes adjuntar hasta 10 archivos por mensaje.');
    files.forEach(validateChatFile);
    const next = [...state.files, ...files.map((file) => ({ id: crypto.randomUUID(), file }))];
    void this.persist(uid, id, { files: next });
    this.patch(uid, id, {
      files: next,
      error: null,
    });
  }
  remove(uid: string, id: string, fileId: string) {
    const files = this.snapshot(uid, id).files.filter((file) => file.id !== fileId);
    this.patch(uid, id, { files });
    void this.persist(uid, id, { files });
  }
  discard(uid: string, id: string, messageId: string) {
    const failed = this.snapshot(uid, id).failed.filter((message) => message.id !== messageId);
    this.patch(uid, id, { failed });
    void this.persist(uid, id, {}, messageId);
  }
  async send(
    uid: string,
    id: string,
    retry?: OutboxMessage,
    name?: string | null,
    photo?: string | null,
  ) {
    const state = this.snapshot(uid, id);
    if (state.pending || (!retry && state.draftConflict)) return;
    if (retry && !state.failed.some((message) => message.id === retry.id)) return;
    const message = retry ?? {
      id: crypto.randomUUID(),
      text: state.draft.trim(),
      files: state.files,
      uploaded: new Map<string, MessageAttachmentRead>(),
    };
    if (
      (!message.text && !message.files.length) ||
      message.text.length > LIMITS.messages.textMaxLength
    )
      return;
    this.patch(uid, id, {
      pending: message.id,
      progress: 0,
      error: null,
      ...(retry ? {} : { draft: '', files: [] }),
    });
    if (!retry && !(await this.persist(uid, id, { draft: '', files: [] }, message))) {
      const current = this.snapshot(uid, id);
      this.patch(uid, id, {
        pending: null,
        draft: current.draft || state.draft,
        files: current.files.length ? current.files : state.files,
      });
      return;
    }
    try {
      const total = Math.max(
        1,
        message.files.reduce((sum, entry) => sum + entry.file.size, 0),
      );
      let completed = 0;
      for (const entry of message.files) {
        if (!message.uploaded.has(entry.id)) {
          const bytes = completed;
          const uploaded = await this.deps.upload(
            entry.file,
            id,
            uid,
            message.id,
            entry.id,
            (fraction) => {
              if (this.snapshot(uid, id).pending === message.id)
                this.patch(uid, id, { progress: (bytes + fraction * entry.file.size) / total });
            },
          );
          message.uploaded.set(entry.id, uploaded);
        }
        completed += entry.file.size;
      }
      await this.deps.send(
        id,
        uid,
        message.text,
        name,
        photo,
        message.files.map((file) => message.uploaded.get(file.id)!),
        message.id,
      );
      const failed = this.snapshot(uid, id).failed.filter((item) => item.id !== message.id);
      void this.persist(uid, id, {}, message.id);
      this.patch(uid, id, {
        failed,
        progress: 1,
      });
    } catch (error) {
      const current = this.snapshot(uid, id);
      const failed = retry ? current.failed : [...current.failed, message];
      void this.persist(uid, id, {}, message);
      this.patch(uid, id, {
        failed,
        error: error instanceof Error ? error.message : 'No se pudo enviar el mensaje.',
      });
    } finally {
      this.patch(uid, id, { pending: null });
    }
  }
}
