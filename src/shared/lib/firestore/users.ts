export type AccountVisibility = 'public' | 'private';

export interface PublicUserRead {
  username?: string;
  uid: string;
  displayName: string | null;
  photoURL: string | null;
  accountVisibility?: AccountVisibility;
}
