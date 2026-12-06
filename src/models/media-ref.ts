import type { RpcClient } from '../api/rpc.ts';
import { M } from '../api/methods.ts';

export const OC_MEDIA_SCHEME = 'ocmedia://';

export interface OcMediaRef {
  chatId: number;
  mediaId: number;
  kind: string;
}

export function isOcMediaRef(url: string): boolean {
  return typeof url === 'string' && url.trim().startsWith(OC_MEDIA_SCHEME);
}

export function buildOcMediaRef(chatId: number, mediaId: number, kind = 'orig'): string {
  if (mediaId <= 0) return '';
  return `${OC_MEDIA_SCHEME}${chatId > 0 ? chatId : 'pub'}/${mediaId}/${kind || 'orig'}`;
}

export function parseOcMediaRef(ref: string): OcMediaRef | null {
  if (!isOcMediaRef(ref)) return null;
  const parts = ref.trim().slice(OC_MEDIA_SCHEME.length).split('/');
  if (parts.length < 2) return null;
  const chatId = parts[0] === 'pub' || parts[0] === '0' ? 0 : Number(parts[0]);
  const mediaId = Number(parts[1]);
  if (!Number.isFinite(chatId) || chatId < 0 || !(mediaId > 0)) return null;
  const kind = parts.length >= 3 && parts[2] ? parts[2] : 'orig';
  return { chatId, mediaId, kind };
}

interface CacheEntry {
  url: string;
  fallbackUrl: string;
  expiresAt: number;
}

export class MediaResolver {
  private readonly rpc: RpcClient;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly ttlMs: number;

  constructor(rpc: RpcClient, ttlMs = 540000) {
    this.rpc = rpc;
    this.ttlMs = ttlMs;
  }

  async resolve(ref: string, chatIdOverride?: number): Promise<string[]> {
    const parsed = parseOcMediaRef(ref);
    if (!parsed) return [];
    const scope = chatIdOverride ?? parsed.chatId;
    const key = `${scope}:${parsed.mediaId}:${parsed.kind}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() < hit.expiresAt - 60000) return [hit.url, hit.fallbackUrl].filter((u, i, a) => u && a.indexOf(u) === i);

    const res = await this.rpc.call<{ urls?: Array<{ url?: string; fallback_url?: string; expires_at?: number }> }>(M.mediaGetUrls, {
      chat_id: scope,
      items: [{ media_id: parsed.mediaId, kind: parsed.kind }],
    });
    const first = res.urls?.[0];
    if (!first) return [];
    const entry: CacheEntry = {
      url: String(first.url ?? ''),
      fallbackUrl: String(first.fallback_url ?? ''),
      expiresAt: Number(first.expires_at ?? Date.now() + this.ttlMs),
    };
    this.cache.set(key, entry);
    return [entry.url, entry.fallbackUrl].filter((u, i, a) => u && a.indexOf(u) === i);
  }

  invalidate(ref: string): void {
    const parsed = parseOcMediaRef(ref);
    if (parsed) this.cache.delete(`${parsed.chatId}:${parsed.mediaId}:${parsed.kind}`);
  }
}
