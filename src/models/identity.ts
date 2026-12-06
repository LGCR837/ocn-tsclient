export interface UserIdentity {
  uid: string;
  ncuid: string;
  username: string;
  displayName: string;
}

export type IdentifierKind = 'numeric' | 'code' | 'empty';

const NUMERIC_RE = /^\d+$/;
const CODE_RE = /^(USR-?[0-9A-Za-z]+|[A-Z]{2,}-?[0-9A-Za-z]+)$/i;

export function isNumericUid(value: unknown): boolean {
  const s = String(value ?? '').trim();
  return NUMERIC_RE.test(s) && BigInt(s) > 0n;
}

export function isUidCode(value: unknown): boolean {
  return CODE_RE.test(String(value ?? '').trim());
}

export function normalizeUid(value: unknown): string {
  const s = String(value ?? '').trim();
  if (!NUMERIC_RE.test(s)) return '';
  return BigInt(s) > 0n ? BigInt(s).toString() : '';
}

export function normalizeUidCode(value: Record<string, unknown> | null | undefined): string {
  if (!value) return '';
  const raw = value.uid_code ?? value.ncuid ?? '';
  return String(raw).trim();
}

export function buildIdentity(raw: Record<string, unknown> | null | undefined): UserIdentity {
  const r = raw ?? {};
  const uid = normalizeUid(r.user_id ?? r.id ?? r.uid);
  const ncuid = normalizeUidCode(r);
  const username = String(r.username ?? '').trim();
  const displayName = String(r.nickname ?? r.display_name ?? r.name ?? username).trim();
  return { uid, ncuid, username, displayName };
}

export function isSameUser(a: UserIdentity | null | undefined, b: UserIdentity | null | undefined): boolean {
  if (!a || !b) return false;
  if (a.uid && b.uid && a.uid === b.uid) return true;
  return !!a.ncuid && !!b.ncuid && a.ncuid === b.ncuid;
}

export function matchesIdentity(identity: UserIdentity | null | undefined, key: unknown): boolean {
  if (!identity) return false;
  const s = String(key ?? '').trim();
  if (!s) return false;
  if (identity.uid && identity.uid === s) return true;
  return !!identity.ncuid && identity.ncuid === s;
}

export function classifyIdentifier(value: unknown): IdentifierKind {
  const s = String(value ?? '').trim();
  if (!s) return 'empty';
  return isNumericUid(s) ? 'numeric' : 'code';
}

export function userTargetParam(uidOrCode: unknown, ncuid = ''): Record<string, string> {
  const s = String(uidOrCode ?? '').trim();
  if (isNumericUid(s)) return { user_id: normalizeUid(s) };
  if (s) return { uid_code: s };
  const code = String(ncuid).trim();
  return code ? { uid_code: code } : { q: '' };
}

export class IdentityIndex {
  private readonly byUid = new Map<string, UserIdentity>();
  private readonly uidByNcuid = new Map<string, string>();

  upsert(raw: Record<string, unknown> | null | undefined): UserIdentity {
    const next = buildIdentity(raw);
    const prevKey = next.uid || (next.ncuid ? this.uidByNcuid.get(next.ncuid) ?? '' : '');
    const prev = prevKey ? this.byUid.get(prevKey) : undefined;
    const merged: UserIdentity = {
      uid: next.uid || prev?.uid || '',
      ncuid: next.ncuid || prev?.ncuid || '',
      username: next.username || prev?.username || '',
      displayName: next.displayName || prev?.displayName || '',
    };
    const key = merged.uid || merged.ncuid;
    if (!key) return merged;
    if (prev && prevKey && prevKey !== key) this.byUid.delete(prevKey);
    this.byUid.set(key, merged);
    if (merged.ncuid) {
      this.uidByNcuid.set(merged.ncuid, merged.uid || key);
      if (merged.uid) this.byUid.set(merged.uid, merged);
    }
    return merged;
  }

  upsertMany(rows: Array<Record<string, unknown>> | null | undefined): void {
    for (const row of rows ?? []) this.upsert(row);
  }

  get(key: unknown): UserIdentity | undefined {
    const s = String(key ?? '').trim();
    if (!s) return undefined;
    const direct = this.byUid.get(s);
    if (direct) return direct;
    const uid = this.uidByNcuid.get(s);
    return uid ? this.byUid.get(uid) : undefined;
  }

  resolveUid(key: unknown): string {
    const s = String(key ?? '').trim();
    if (!s) return '';
    if (isNumericUid(s)) return normalizeUid(s);
    const uid = this.uidByNcuid.get(s);
    return uid ?? this.get(s)?.uid ?? '';
  }

  isMe(key: unknown, me: UserIdentity): boolean {
    return matchesIdentity(me, key);
  }

  clear(): void {
    this.byUid.clear();
    this.uidByNcuid.clear();
  }
}
