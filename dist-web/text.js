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
    catch (_a) {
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
    var _a, _b, _c, _d, _e, _f, _g, _h, _j;
    if (!isForwardBundle(body))
        return null;
    try {
        const raw = JSON.parse(body.trim().slice(FORWARD_BUNDLE_PREFIX.length));
        const bundle = { title: '聊天记录', items: [] };
        const title = String((_a = raw.title) !== null && _a !== void 0 ? _a : '').trim();
        if (title)
            bundle.title = title;
        for (const it of Array.isArray(raw.items) ? raw.items : []) {
            if (!it || typeof it !== 'object')
                continue;
            bundle.items.push({
                sender: String((_b = it.sender) !== null && _b !== void 0 ? _b : ''),
                avatar: String((_c = it.avatar) !== null && _c !== void 0 ? _c : ''),
                time: Number((_d = it.time) !== null && _d !== void 0 ? _d : 0),
                type: String((_e = it.type) !== null && _e !== void 0 ? _e : 'text'),
                body: String((_f = it.body) !== null && _f !== void 0 ? _f : ''),
                mediaId: Number((_g = it.media_id) !== null && _g !== void 0 ? _g : 0),
                mediaUrl: String((_h = it.media_url) !== null && _h !== void 0 ? _h : ''),
                durationMs: Number((_j = it.duration_ms) !== null && _j !== void 0 ? _j : 0),
            });
        }
        return bundle;
    }
    catch (_k) {
        return null;
    }
}
export function buildForwardBundle(title, items) {
    const out = { title: nonEmpty(title) ? title.trim() : '聊天记录', items: items.slice(0, 80).map((it) => {
            var _a;
            const o = {
                sender: (_a = it.sender) !== null && _a !== void 0 ? _a : '',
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
    var _a, _b, _c, _d, _e, _f;
    const parsed = tryParseJson(body);
    const quote = parsed === null || parsed === void 0 ? void 0 : parsed.quote;
    if (!quote)
        return null;
    let text = String((_a = quote.text) !== null && _a !== void 0 ? _a : '').trim();
    if (!text) {
        const kind = String((_c = (_b = quote.type) !== null && _b !== void 0 ? _b : quote.media_kind) !== null && _c !== void 0 ? _c : '').trim().toLowerCase();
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
        id: String((_d = quote.id) !== null && _d !== void 0 ? _d : ''),
        fromUid: String((_e = quote.from_uid) !== null && _e !== void 0 ? _e : ''),
        fromName: String((_f = quote.from_name) !== null && _f !== void 0 ? _f : ''),
        text,
    };
}
export function extractVoiceText(body) {
    var _a;
    const parsed = tryParseJson(body);
    return parsed ? String((_a = parsed.voice_text) !== null && _a !== void 0 ? _a : '').trim() : '';
}
export function extractRedPacketId(body) {
    var _a;
    const parsed = tryParseJson(body);
    return parsed ? String((_a = parsed.packet_id) !== null && _a !== void 0 ? _a : '') : '';
}
export function extractRedPacketTitle(body) {
    var _a;
    const parsed = tryParseJson(body);
    const text = parsed ? String((_a = parsed.text) !== null && _a !== void 0 ? _a : '') : '';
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
    var _a, _b;
    const parsed = tryParseJson(body);
    if (parsed) {
        const name = String((_b = (_a = parsed.file_name) !== null && _a !== void 0 ? _a : parsed.name) !== null && _b !== void 0 ? _b : '').trim();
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
    var _a;
    const parsed = tryParseJson(body);
    if (parsed && Number((_a = parsed.size_bytes) !== null && _a !== void 0 ? _a : 0) > 0)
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
    var _a, _b;
    const parsed = tryParseJson(body);
    if (parsed && parsed.quote) {
        if ('text' in parsed)
            return String((_a = parsed.text) !== null && _a !== void 0 ? _a : '').trim();
        if ('body' in parsed)
            return String((_b = parsed.body) !== null && _b !== void 0 ? _b : '').trim();
    }
    return formatBody(msgType, body);
}
export function formatBody(msgType, body) {
    var _a, _b, _c, _d;
    const kind = (msgType !== null && msgType !== void 0 ? msgType : 'text').trim().toLowerCase();
    if (kind === 'recall')
        return '[已撤回]';
    if (kind === 'red_packet')
        return `[红包] ${extractRedPacketTitle(body)}`;
    const bundle = parseForwardBundle(body);
    if (bundle)
        return `[聊天记录] ${bundle.title}`;
    const parsed = tryParseJson(body);
    let prefix = '';
    let text = body !== null && body !== void 0 ? body : '';
    if (parsed) {
        if ('forward_v2' in parsed || 'forward' in parsed)
            return '[聊天记录]';
        if (parsed.quote) {
            const q = String((_a = parsed.quote.text) !== null && _a !== void 0 ? _a : '').trim();
            prefix = q ? `[引用: ${q}]\n` : '[引用] ';
        }
        if ('text' in parsed)
            text = String((_b = parsed.text) !== null && _b !== void 0 ? _b : '');
        else if ('body' in parsed)
            text = String((_c = parsed.body) !== null && _c !== void 0 ? _c : '');
        else if ('voice_text' in parsed)
            text = String((_d = parsed.voice_text) !== null && _d !== void 0 ? _d : '');
    }
    const trimmed = (text !== null && text !== void 0 ? text : '').trim();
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
    var _a;
    const who = item.sender || '成员';
    const kind = ((_a = item.type) !== null && _a !== void 0 ? _a : 'text').toLowerCase();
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
