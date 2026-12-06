export const FORWARD_BUNDLE_PREFIX = '[[OC_FWD_V1]]';

export interface ForwardItem {
  sender: string;
  avatar: string;
  time: number;
  type: string;
  body: string;
  mediaId: number;
  mediaUrl: string;
  durationMs: number;
}

export interface ForwardBundle {
  title: string;
  items: ForwardItem[];
}

export interface QuoteInfo {
  id: string;
  fromUid: string;
  fromName: string;
  text: string;
}

function tryParseJson(text: string | null | undefined): Record<string, any> | null {
  if (!text) return null;
  const t = text.trim();
  if (!t.startsWith('{') || !t.endsWith('}')) return null;
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

function nonEmpty(v: string | null | undefined): boolean {
  return typeof v === 'string' && v.trim().length > 0;
}



export interface MiniAppCardInfo {
  appId: string;
  storeId: number;
  name: string;
  icon: string;
  author: string;
  version: number;
  versionName: string;
  page: string;
  query: Record<string, unknown>;
  title: string;
  desc: string;
  image: string;
  sharerUid: string;
  sharerName: string;
}

export function parseMiniAppCard(body: string | null | undefined): MiniAppCardInfo | null {
  const root = tryParseJson(body);
  const raw = root?.miniapp;
  if (!raw || typeof raw !== 'object') return null;
  const appId = String(raw.app_id ?? '').trim();
  if (!appId) return null;
  const query = raw.query && typeof raw.query === 'object' ? raw.query as Record<string, unknown> : {};
  return {
    appId,
    storeId: Number(raw.store_id ?? 0),
    name: String(raw.name ?? '').trim(),
    icon: String(raw.icon ?? '').trim(),
    author: String(raw.author ?? '').trim(),
    version: Number(raw.version ?? 0),
    versionName: String(raw.version_name ?? '').trim(),
    page: String(raw.page ?? '').trim(),
    query,
    title: String(raw.title ?? '').trim(),
    desc: String(raw.desc ?? '').trim(),
    image: String(raw.image ?? '').trim(),
    sharerUid: String(raw.sharer_uid ?? '').trim(),
    sharerName: String(raw.sharer_name ?? '').trim(),
  };
}

export function buildMiniAppCardBody(card: Partial<MiniAppCardInfo>): string {
  const miniapp: Record<string, unknown> = {};
  const strings = ['app_id', 'name', 'icon', 'author', 'version_name', 'page', 'title', 'desc', 'image', 'sharer_uid', 'sharer_name'];
  const keys = ['appId', 'name', 'icon', 'author', 'versionName', 'page', 'title', 'desc', 'image', 'sharerUid', 'sharerName'];
  for (let i = 0; i < strings.length; i++) {
    const v = (card as Record<string, unknown>)[keys[i]];
    if (typeof v === 'string' && v) miniapp[strings[i]] = v;
  }
  if (typeof card.storeId === 'number') miniapp.store_id = card.storeId;
  if (typeof card.version === 'number') miniapp.version = card.version;
  if (card.query && typeof card.query === 'object') miniapp.query = card.query;
  return JSON.stringify({ miniapp });
}

export function isForwardBundle(body: string | null | undefined): boolean {
  return typeof body === 'string' && body.trim().startsWith(FORWARD_BUNDLE_PREFIX);
}

export function parseForwardBundle(body: string | null | undefined): ForwardBundle | null {
  if (!isForwardBundle(body)) return null;
  try {
    const raw = JSON.parse(body!.trim().slice(FORWARD_BUNDLE_PREFIX.length));
    const bundle: ForwardBundle = { title: '聊天记录', items: [] };
    const title = String(raw.title ?? '').trim();
    if (title) bundle.title = title;
    for (const it of Array.isArray(raw.items) ? raw.items : []) {
      if (!it || typeof it !== 'object') continue;
      bundle.items.push({
        sender: String(it.sender ?? ''),
        avatar: String(it.avatar ?? ''),
        time: Number(it.time ?? 0),
        type: String(it.type ?? 'text'),
        body: String(it.body ?? ''),
        mediaId: Number(it.media_id ?? 0),
        mediaUrl: String(it.media_url ?? ''),
        durationMs: Number(it.duration_ms ?? 0),
      });
    }
    return bundle;
  } catch {
    return null;
  }
}

export function buildForwardBundle(title: string, items: ForwardItem[]): string {
  const out = { title: nonEmpty(title) ? title.trim() : '聊天记录', items: items.slice(0, 80).map((it) => {
    const o: Record<string, unknown> = {
      sender: it.sender ?? '',
      type: nonEmpty(it.type) ? it.type : 'text',
    };
    if (nonEmpty(it.avatar)) o.avatar = it.avatar;
    if (it.time > 0) o.time = it.time;
    if (nonEmpty(it.body)) o.body = it.body;
    if (it.mediaId > 0) o.media_id = it.mediaId;
    else if (nonEmpty(it.mediaUrl)) o.media_url = it.mediaUrl;
    if (it.durationMs > 0) o.duration_ms = it.durationMs;
    return o;
  }) };
  return FORWARD_BUNDLE_PREFIX + JSON.stringify(out);
}

export function extractQuote(body: string | null | undefined): QuoteInfo | null {
  const parsed = tryParseJson(body);
  const quote = parsed?.quote;
  if (!quote) return null;
  let text = String(quote.text ?? '').trim();
  if (!text) {
    const kind = String(quote.type ?? quote.media_kind ?? '').trim().toLowerCase();
    if (kind === 'image') text = '[图片]';
    else if (kind === 'voice') text = '[语音]';
    else if (kind === 'video') text = '[视频]';
    else if (kind === 'red_packet') text = '[红包]';
    else if (kind === 'file' || kind === 'resource') text = '[文件]';
  }
  return {
    id: String(quote.id ?? ''),
    fromUid: String(quote.from_uid ?? ''),
    fromName: String(quote.from_name ?? ''),
    text,
  };
}

export function extractVoiceText(body: string | null | undefined): string {
  const parsed = tryParseJson(body);
  return parsed ? String(parsed.voice_text ?? '').trim() : '';
}

export function extractRedPacketId(body: string | null | undefined): string {
  const parsed = tryParseJson(body);
  return parsed ? String(parsed.packet_id ?? '') : '';
}

export function extractRedPacketTitle(body: string | null | undefined): string {
  const parsed = tryParseJson(body);
  const text = parsed ? String(parsed.text ?? '') : '';
  return nonEmpty(text) ? text.trim() : '恭喜发财，大吉大利';
}

export function formatSize(size: number): string {
  if (size <= 0) return '';
  let d = size;
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (d >= 1024 && i < 3) {
    d /= 1024;
    i++;
  }
  return i === 0 ? `${Math.trunc(d)} ${units[i]}` : `${d.toFixed(1)} ${units[i]}`;
}

export function extractFileName(body: string | null | undefined, mediaUrl = ''): string {
  const parsed = tryParseJson(body);
  if (parsed) {
    const name = String(parsed.file_name ?? parsed.name ?? '').trim();
    if (name) return name;
  }
  if (body) {
    for (const line of body.split(/\r?\n/)) {
      const t = line.trim();
      if (t.startsWith('文件:') || t.startsWith('文件：')) return t.slice(3).trim();
    }
  }
  if (mediaUrl) {
    const clean = mediaUrl.split('?')[0];
    const idx = clean.lastIndexOf('/');
    if (idx >= 0 && idx + 1 < clean.length) return clean.slice(idx + 1);
  }
  return '文件';
}

export function extractFileSizeText(body: string | null | undefined): string {
  const parsed = tryParseJson(body);
  if (parsed && Number(parsed.size_bytes ?? 0) > 0) return formatSize(Number(parsed.size_bytes));
  if (!body) return '';
  for (const line of body.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('大小:') || t.startsWith('大小：')) return t.slice(3).trim();
  }
  return '';
}

export function buildFileBody(name: string, size: number): string {
  let out = `文件: ${nonEmpty(name) ? name.trim() : '未命名文件'}`;
  if (size > 0) out += `\n大小: ${formatSize(size)}`;
  return out;
}

export function buildQuoteBody(text: string, quoted: { id: string; fromUid: string; fromNcuid?: string; msgType: string; body: string }, fromName = ''): string {
  const quote: Record<string, unknown> = {
    id: quoted.id,
    from_uid: quoted.fromUid,
    from_name: nonEmpty(fromName) ? fromName : quoted.fromUid,
    type: nonEmpty(quoted.msgType) ? quoted.msgType : 'text',
    text: formatBody(quoted.msgType, quoted.body),
  };
  if (nonEmpty(quoted.fromNcuid)) quote.from_ncuid = quoted.fromNcuid;
  return JSON.stringify({ v: 2, text, quote });
}

export function extractMainText(msgType: string, body: string): string {
  const parsed = tryParseJson(body);
  if (parsed && parsed.quote) {
    if ('text' in parsed) return String(parsed.text ?? '').trim();
    if ('body' in parsed) return String(parsed.body ?? '').trim();
  }
  return formatBody(msgType, body);
}

export function formatBody(msgType: string, body: string): string {
  const kind = (msgType ?? 'text').trim().toLowerCase();
  if (kind === 'recall') return '[已撤回]';
  if (kind === 'red_packet') return `[红包] ${extractRedPacketTitle(body)}`;
  if (kind === 'miniapp') {
    const card = parseMiniAppCard(body);
    return `[小程序] ${card?.title || card?.name || ''}`.trim();
  }
  if (kind === 'card') return '[名片]';

  const bundle = parseForwardBundle(body);
  if (bundle) return `[聊天记录] ${bundle.title}`;

  const parsed = tryParseJson(body);
  let prefix = '';
  let text = body ?? '';
  if (parsed) {
    if ('forward_v2' in parsed || 'forward' in parsed) return '[聊天记录]';
    if (parsed.quote) {
      const q = String(parsed.quote.text ?? '').trim();
      prefix = q ? `[引用: ${q}]\n` : '[引用] ';
    }
    if ('text' in parsed) text = String(parsed.text ?? '');
    else if ('body' in parsed) text = String(parsed.body ?? '');
    else if ('voice_text' in parsed) text = String(parsed.voice_text ?? '');
  }
  const trimmed = (text ?? '').trim();
  if (trimmed) return prefix + trimmed;

  if (kind === 'image') return '[图片]';
  if (kind === 'voice') return '[语音]';
  if (kind === 'video') return '[视频]';
  if (kind === 'resource' || kind === 'file') return `[文件] ${extractFileName(body, '')}`;
  return prefix.trim();
}

export function forwardItemSummary(item: ForwardItem): string {
  const who = item.sender || '成员';
  const kind = (item.type ?? 'text').toLowerCase();
  let text: string;
  if (kind === 'image') text = '[图片]';
  else if (kind === 'voice') text = '[语音]';
  else if (kind === 'resource' || kind === 'file') text = `[文件] ${extractFileName(item.body, item.mediaUrl)}`;
  else if (kind === 'red_packet') text = `[红包] ${extractRedPacketTitle(item.body)}`;
  else if (kind === 'miniapp') {
    const card = parseMiniAppCard(item.body);
    text = `[小程序] ${card?.title || card?.name || ''}`.trim();
  }
  else if (kind === 'card') text = '[名片]';
  else text = extractMainText(kind, item.body).replace(/\n/g, ' ');
  if (text.length > 36) text = text.slice(0, 36) + '…';
  return `${who}：${text}`;
}
