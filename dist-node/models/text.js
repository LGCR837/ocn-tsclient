export const FORWARD_BUNDLE_PREFIX = '[[OC_FWD_V1]]';
function tryParseJson(text) {
    if (!text)
        return null;
    const t = text.trim();
    if (!t.startsWith('{') || !t.endsWith('}'))
        return null;
    try {
        return JSON.parse(t);
    }
    catch {
        return null;
    }
}
function nonEmpty(v) {
    return typeof v === 'string' && v.trim().length > 0;
}
export function isForwardBundle(body) {
    return typeof body === 'string' && body.trim().startsWith(FORWARD_BUNDLE_PREFIX);
}
export function parseForwardBundle(body) {
    if (!isForwardBundle(body))
        return null;
    try {
        const raw = JSON.parse(body.trim().slice(FORWARD_BUNDLE_PREFIX.length));
        const bundle = { title: '聊天记录', items: [] };
        const title = String(raw.title ?? '').trim();
        if (title)
            bundle.title = title;
        for (const it of Array.isArray(raw.items) ? raw.items : []) {
            if (!it || typeof it !== 'object')
                continue;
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
    }
    catch {
        return null;
    }
}
export function buildForwardBundle(title, items) {
    const out = { title: nonEmpty(title) ? title.trim() : '聊天记录', items: items.slice(0, 80).map((it) => {
            const o = {
                sender: it.sender ?? '',
                type: nonEmpty(it.type) ? it.type : 'text',
            };
            if (nonEmpty(it.avatar))
                o.avatar = it.avatar;
            if (it.time > 0)
                o.time = it.time;
            if (nonEmpty(it.body))
                o.body = it.body;
            if (it.mediaId > 0)
                o.media_id = it.mediaId;
            else if (nonEmpty(it.mediaUrl))
                o.media_url = it.mediaUrl;
            if (it.durationMs > 0)
                o.duration_ms = it.durationMs;
            return o;
        }) };
    return FORWARD_BUNDLE_PREFIX + JSON.stringify(out);
}
export function extractQuote(body) {
    const parsed = tryParseJson(body);
    const quote = parsed?.quote;
    if (!quote)
        return null;
    let text = String(quote.text ?? '').trim();
    if (!text) {
        const kind = String(quote.type ?? quote.media_kind ?? '').trim().toLowerCase();
        if (kind === 'image')
            text = '[图片]';
        else if (kind === 'voice')
            text = '[语音]';
        else if (kind === 'video')
            text = '[视频]';
        else if (kind === 'red_packet')
            text = '[红包]';
        else if (kind === 'file' || kind === 'resource')
            text = '[文件]';
    }
    return {
        id: String(quote.id ?? ''),
        fromUid: String(quote.from_uid ?? ''),
        fromName: String(quote.from_name ?? ''),
        text,
    };
}
export function extractVoiceText(body) {
    const parsed = tryParseJson(body);
    return parsed ? String(parsed.voice_text ?? '').trim() : '';
}
export function extractRedPacketId(body) {
    const parsed = tryParseJson(body);
    return parsed ? String(parsed.packet_id ?? '') : '';
}
export function extractRedPacketTitle(body) {
    const parsed = tryParseJson(body);
    const text = parsed ? String(parsed.text ?? '') : '';
    return nonEmpty(text) ? text.trim() : '恭喜发财，大吉大利';
}
export function formatSize(size) {
    if (size <= 0)
        return '';
    let d = size;
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (d >= 1024 && i < 3) {
        d /= 1024;
        i++;
    }
    return i === 0 ? `${Math.trunc(d)} ${units[i]}` : `${d.toFixed(1)} ${units[i]}`;
}
export function extractFileName(body, mediaUrl = '') {
    const parsed = tryParseJson(body);
    if (parsed) {
        const name = String(parsed.file_name ?? parsed.name ?? '').trim();
        if (name)
            return name;
    }
    if (body) {
        for (const line of body.split(/\r?\n/)) {
            const t = line.trim();
            if (t.startsWith('文件:') || t.startsWith('文件：'))
                return t.slice(3).trim();
        }
    }
    if (mediaUrl) {
        const clean = mediaUrl.split('?')[0];
        const idx = clean.lastIndexOf('/');
        if (idx >= 0 && idx + 1 < clean.length)
            return clean.slice(idx + 1);
    }
    return '文件';
}
export function extractFileSizeText(body) {
    const parsed = tryParseJson(body);
    if (parsed && Number(parsed.size_bytes ?? 0) > 0)
        return formatSize(Number(parsed.size_bytes));
    if (!body)
        return '';
    for (const line of body.split(/\r?\n/)) {
        const t = line.trim();
        if (t.startsWith('大小:') || t.startsWith('大小：'))
            return t.slice(3).trim();
    }
    return '';
}
export function buildFileBody(name, size) {
    let out = `文件: ${nonEmpty(name) ? name.trim() : '未命名文件'}`;
    if (size > 0)
        out += `\n大小: ${formatSize(size)}`;
    return out;
}
export function buildQuoteBody(text, quoted, fromName = '') {
    const quote = {
        id: quoted.id,
        from_uid: quoted.fromUid,
        from_name: nonEmpty(fromName) ? fromName : quoted.fromUid,
        type: nonEmpty(quoted.msgType) ? quoted.msgType : 'text',
        text: formatBody(quoted.msgType, quoted.body),
    };
    if (nonEmpty(quoted.fromNcuid))
        quote.from_ncuid = quoted.fromNcuid;
    return JSON.stringify({ v: 2, text, quote });
}
export function extractMainText(msgType, body) {
    const parsed = tryParseJson(body);
    if (parsed && parsed.quote) {
        if ('text' in parsed)
            return String(parsed.text ?? '').trim();
        if ('body' in parsed)
            return String(parsed.body ?? '').trim();
    }
    return formatBody(msgType, body);
}
export function formatBody(msgType, body) {
    const kind = (msgType ?? 'text').trim().toLowerCase();
    if (kind === 'recall')
        return '[已撤回]';
    if (kind === 'red_packet')
        return `[红包] ${extractRedPacketTitle(body)}`;
    const bundle = parseForwardBundle(body);
    if (bundle)
        return `[聊天记录] ${bundle.title}`;
    const parsed = tryParseJson(body);
    let prefix = '';
    let text = body ?? '';
    if (parsed) {
        if ('forward_v2' in parsed || 'forward' in parsed)
            return '[聊天记录]';
        if (parsed.quote) {
            const q = String(parsed.quote.text ?? '').trim();
            prefix = q ? `[引用: ${q}]\n` : '[引用] ';
        }
        if ('text' in parsed)
            text = String(parsed.text ?? '');
        else if ('body' in parsed)
            text = String(parsed.body ?? '');
        else if ('voice_text' in parsed)
            text = String(parsed.voice_text ?? '');
    }
    const trimmed = (text ?? '').trim();
    if (trimmed)
        return prefix + trimmed;
    if (kind === 'image')
        return '[图片]';
    if (kind === 'voice')
        return '[语音]';
    if (kind === 'video')
        return '[视频]';
    if (kind === 'resource' || kind === 'file')
        return `[文件] ${extractFileName(body, '')}`;
    return prefix.trim();
}
export function forwardItemSummary(item) {
    const who = item.sender || '成员';
    const kind = (item.type ?? 'text').toLowerCase();
    let text;
    if (kind === 'image')
        text = '[图片]';
    else if (kind === 'voice')
        text = '[语音]';
    else if (kind === 'resource' || kind === 'file')
        text = `[文件] ${extractFileName(item.body, item.mediaUrl)}`;
    else if (kind === 'red_packet')
        text = `[红包] ${extractRedPacketTitle(item.body)}`;
    else
        text = extractMainText(kind, item.body).replace(/\n/g, ' ');
    if (text.length > 36)
        text = text.slice(0, 36) + '…';
    return `${who}：${text}`;
}
