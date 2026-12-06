import { extractVoiceText, forwardItemSummary, isForwardBundle, parseForwardBundle } from "./text.js";
export const CHAT_DIRECT = 'direct';
export const CHAT_GROUP = 'group';
export const MSG_TYPE_BY_CODE = {
    1: 'text',
    2: 'image',
    3: 'voice',
    4: 'resource',
    5: 'red_packet',
    6: 'system',
};
export const MSG_CODE_BY_TYPE = {
    text: 1,
    image: 2,
    voice: 3,
    resource: 4,
    red_packet: 5,
    system: 6,
};
export function mapCodeToMsgType(code) {
    return MSG_TYPE_BY_CODE[code] ?? 'text';
}
export function emptyMessage() {
    return {
        id: '',
        localId: '',
        chatType: CHAT_DIRECT,
        targetId: '',
        seq: 0,
        fromUid: '',
        fromNcuid: '',
        fromName: '',
        fromTitle: '',
        fromAvatar: '',
        isMine: false,
        body: '',
        msgType: 'text',
        mediaId: 0,
        mediaUrl: '',
        thumbUrl: '',
        originalUrl: '',
        voiceText: '',
        durationMs: 0,
        burnAfterSeconds: 0,
        recalled: false,
        createdAt: 0,
        sortSeq: 0,
        groupSeq: 0,
        sendState: 0,
        uploadProgress: -1,
        forwardTitle: '',
    };
}
export function parseUnixSeconds(obj, key) {
    const v = Number(obj?.[key] ?? 0);
    return v > 9999999999 ? Math.floor(v / 1000) : v;
}
export function buildOcMediaRef(chatId, mediaId, kind = 'orig') {
    if (mediaId <= 0)
        return '';
    return `ocmedia://${chatId > 0 ? chatId : 'pub'}/${mediaId}/${kind || 'orig'}`;
}
export function parseV3Message(rawIn, chatType, targetId, myUid, sender) {
    const raw = rawIn?.message && typeof rawIn.message === 'object' ? rawIn.message : rawIn;
    const m = emptyMessage();
    m.chatType = chatType;
    m.targetId = targetId;
    const chatId = Number(raw.chat_id ?? Number(targetId) ?? 0);
    const seq = Number(raw.seq ?? 0);
    m.seq = seq;
    m.id = `${chatId}:${seq}`;
    const senderId = Number(raw.sender_id ?? 0);
    m.fromUid = senderId > 0 ? String(senderId) : '';
    if (sender) {
        m.fromNcuid = String(sender.uid_code ?? '');
        m.fromName = String(sender.nickname ?? sender.username ?? m.fromUid);
        m.fromTitle = String(sender.title ?? '');
        m.fromAvatar = String(sender.avatar_url ?? '');
    }
    m.isMine = m.fromUid.length > 0 && m.fromUid === myUid;
    m.body = String(raw.body ?? '');
    m.voiceText = extractVoiceText(m.body);
    const deleted = !!raw.deleted;
    m.recalled = deleted;
    m.msgType = deleted ? 'recall' : mapCodeToMsgType(Number(raw.type ?? 1));
    const mediaId = Number(raw.media_id ?? 0);
    if (mediaId > 0) {
        m.mediaId = mediaId;
        m.mediaUrl = buildOcMediaRef(chatId, mediaId, 'orig');
        m.originalUrl = m.mediaUrl;
        if (m.msgType === 'image')
            m.thumbUrl = buildOcMediaRef(chatId, mediaId, 'thumb');
    }
    const ext = raw.ext;
    if (ext && typeof ext === 'object') {
        m.burnAfterSeconds = Number(ext.burn_after ?? 0);
        const extra = ext.extra;
        if (extra && typeof extra === 'object')
            m.durationMs = Number(extra.duration_ms ?? 0);
    }
    if (isForwardBundle(m.body)) {
        const bundle = parseForwardBundle(m.body);
        if (bundle)
            m.forwardTitle = bundle.title;
    }
    m.createdAt = parseUnixSeconds(raw, 'created_at');
    m.sortSeq = seq;
    m.groupSeq = seq;
    return m;
}
export function parseLegacyMessage(raw, chatType, targetId, myUid) {
    const src = raw && !('id' in raw) && raw.message && typeof raw.message === 'object' ? raw.message : raw;
    const m = emptyMessage();
    m.chatType = chatType;
    m.targetId = targetId;
    m.id = String(src.id ?? '');
    m.fromUid = String(src.from_uid ?? '');
    m.fromNcuid = String(src.from_ncuid ?? '');
    m.fromName = String(src.from_name ?? '');
    m.fromTitle = String(src.from_title ?? '');
    m.fromAvatar = String(src.from_avatar ?? '');
    m.isMine = m.fromUid === myUid;
    m.body = String(src.body ?? '');
    m.msgType = (src.msg_type ?? 'text');
    m.mediaUrl = String(src.media_url ?? '');
    m.thumbUrl = String(src.thumb_url ?? '');
    m.originalUrl = String(src.original_url ?? '');
    m.mediaId = 0;
    m.durationMs = Number(src.duration_ms ?? 0);
    m.burnAfterSeconds = Number(src.burn_after_seconds ?? 0);
    m.voiceText = extractVoiceText(m.body);
    m.recalled = m.msgType === 'recall';
    m.createdAt = parseUnixSeconds(src, 'created_at');
    m.sortSeq = Number(src.sort_seq ?? 0);
    m.groupSeq = Number(src.group_seq ?? 0);
    return m;
}
export function parseMessage(raw, chatType, targetId, myUid) {
    const inner = raw?.message;
    if ('seq' in (raw ?? {}) || (inner && 'seq' in inner))
        return parseV3Message(raw, chatType, targetId, myUid, null);
    return parseLegacyMessage(raw, chatType, targetId, myUid);
}
export function compareMessages(a, b) {
    if (a.createdAt !== b.createdAt)
        return a.createdAt - b.createdAt;
    const localA = a.sendState !== 0 || a.id.startsWith('local_');
    const localB = b.sendState !== 0 || b.id.startsWith('local_');
    if (localA !== localB)
        return localA ? 1 : -1;
    return (a.groupSeq > 0 ? a.groupSeq : a.sortSeq) - (b.groupSeq > 0 ? b.groupSeq : b.sortSeq);
}
export function parseHistory(payload, chatType, targetId, myUid) {
    const users = new Map();
    for (const u of payload.users ?? []) {
        const id = Number(u?.user_id ?? 0);
        if (id > 0)
            users.set(id, u);
    }
    const out = [];
    for (const raw of payload.messages ?? []) {
        if (!raw)
            continue;
        if ('seq' in raw)
            out.push(parseV3Message(raw, chatType, targetId, myUid, users.get(Number(raw.sender_id ?? 0)) ?? null));
        else
            out.push(parseLegacyMessage(raw, chatType, targetId, myUid));
    }
    return out.sort(compareMessages);
}
export function parseDialogs(payload) {
    return (payload.dialogs ?? []).map((d) => {
        const type = Number(d.type ?? 1);
        return {
            chatId: Number(d.chat_id ?? 0),
            type,
            chatType: type === 2 ? CHAT_GROUP : CHAT_DIRECT,
            topSeq: Number(d.top_seq ?? 0),
            readSeq: Number(d.read_seq ?? 0),
            unread: Number(d.unread ?? 0),
            mentions: Number(d.mentions ?? 0),
            activityMs: Number(d.activity_ms ?? 0),
            lastPreview: String(d.last_preview ?? ''),
            title: String(d.title ?? ''),
            avatarMediaId: Number(d.avatar_media_id ?? 0),
            avatarUrl: String(d.avatar_url ?? ''),
            membersVer: Number(d.members_ver ?? 0),
            memberCount: Number(d.member_count ?? 0),
            announcement: String(d.announcement ?? ''),
            isOfficial: !!d.is_official,
            peerUserId: Number(d.peer_user_id ?? 0),
            pinned: !!d.pinned,
        };
    });
}
export function summarizeMessage(m) {
    if (m.msgType === 'recall')
        return '[已撤回]';
    if (m.forwardTitle)
        return `[聊天记录] ${m.forwardTitle}`;
    const bundle = parseForwardBundle(m.body);
    if (bundle)
        return forwardItemSummary({ ...bundle.items[0], sender: bundle.title });
    return m.body.slice(0, 40);
}
