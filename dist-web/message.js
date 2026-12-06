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
    var _a;
    return (_a = MSG_TYPE_BY_CODE[code]) !== null && _a !== void 0 ? _a : 'text';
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
    var _a;
    const v = Number((_a = obj === null || obj === void 0 ? void 0 : obj[key]) !== null && _a !== void 0 ? _a : 0);
    return v > 9999999999 ? Math.floor(v / 1000) : v;
}
export function buildOcMediaRef(chatId, mediaId, kind = 'orig') {
    if (mediaId <= 0)
        return '';
    return `ocmedia://${chatId > 0 ? chatId : 'pub'}/${mediaId}/${kind || 'orig'}`;
}
export function parseV3Message(rawIn, chatType, targetId, myUid, sender) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p;
    const raw = (rawIn === null || rawIn === void 0 ? void 0 : rawIn.message) && typeof rawIn.message === 'object' ? rawIn.message : rawIn;
    const m = emptyMessage();
    m.chatType = chatType;
    m.targetId = targetId;
    const chatId = Number((_b = (_a = raw.chat_id) !== null && _a !== void 0 ? _a : Number(targetId)) !== null && _b !== void 0 ? _b : 0);
    const seq = Number((_c = raw.seq) !== null && _c !== void 0 ? _c : 0);
    m.seq = seq;
    m.id = `${chatId}:${seq}`;
    const senderId = Number((_d = raw.sender_id) !== null && _d !== void 0 ? _d : 0);
    m.fromUid = senderId > 0 ? String(senderId) : '';
    if (sender) {
        m.fromNcuid = String((_e = sender.uid_code) !== null && _e !== void 0 ? _e : '');
        m.fromName = String((_g = (_f = sender.nickname) !== null && _f !== void 0 ? _f : sender.username) !== null && _g !== void 0 ? _g : m.fromUid);
        m.fromTitle = String((_h = sender.title) !== null && _h !== void 0 ? _h : '');
        m.fromAvatar = String((_j = sender.avatar_url) !== null && _j !== void 0 ? _j : '');
    }
    m.isMine = m.fromUid.length > 0 && m.fromUid === myUid;
    m.body = String((_k = raw.body) !== null && _k !== void 0 ? _k : '');
    m.voiceText = extractVoiceText(m.body);
    const deleted = !!raw.deleted;
    m.recalled = deleted;
    m.msgType = deleted ? 'recall' : mapCodeToMsgType(Number((_l = raw.type) !== null && _l !== void 0 ? _l : 1));
    const mediaId = Number((_m = raw.media_id) !== null && _m !== void 0 ? _m : 0);
    if (mediaId > 0) {
        m.mediaId = mediaId;
        m.mediaUrl = buildOcMediaRef(chatId, mediaId, 'orig');
        m.originalUrl = m.mediaUrl;
        if (m.msgType === 'image')
            m.thumbUrl = buildOcMediaRef(chatId, mediaId, 'thumb');
    }
    const ext = raw.ext;
    if (ext && typeof ext === 'object') {
        m.burnAfterSeconds = Number((_o = ext.burn_after) !== null && _o !== void 0 ? _o : 0);
        const extra = ext.extra;
        if (extra && typeof extra === 'object')
            m.durationMs = Number((_p = extra.duration_ms) !== null && _p !== void 0 ? _p : 0);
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
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q;
    const src = raw && !('id' in raw) && raw.message && typeof raw.message === 'object' ? raw.message : raw;
    const m = emptyMessage();
    m.chatType = chatType;
    m.targetId = targetId;
    m.id = String((_a = src.id) !== null && _a !== void 0 ? _a : '');
    m.fromUid = String((_b = src.from_uid) !== null && _b !== void 0 ? _b : '');
    m.fromNcuid = String((_c = src.from_ncuid) !== null && _c !== void 0 ? _c : '');
    m.fromName = String((_d = src.from_name) !== null && _d !== void 0 ? _d : '');
    m.fromTitle = String((_e = src.from_title) !== null && _e !== void 0 ? _e : '');
    m.fromAvatar = String((_f = src.from_avatar) !== null && _f !== void 0 ? _f : '');
    m.isMine = m.fromUid === myUid;
    m.body = String((_g = src.body) !== null && _g !== void 0 ? _g : '');
    m.msgType = ((_h = src.msg_type) !== null && _h !== void 0 ? _h : 'text');
    m.mediaUrl = String((_j = src.media_url) !== null && _j !== void 0 ? _j : '');
    m.thumbUrl = String((_k = src.thumb_url) !== null && _k !== void 0 ? _k : '');
    m.originalUrl = String((_l = src.original_url) !== null && _l !== void 0 ? _l : '');
    m.mediaId = 0;
    m.durationMs = Number((_m = src.duration_ms) !== null && _m !== void 0 ? _m : 0);
    m.burnAfterSeconds = Number((_o = src.burn_after_seconds) !== null && _o !== void 0 ? _o : 0);
    m.voiceText = extractVoiceText(m.body);
    m.recalled = m.msgType === 'recall';
    m.createdAt = parseUnixSeconds(src, 'created_at');
    m.sortSeq = Number((_p = src.sort_seq) !== null && _p !== void 0 ? _p : 0);
    m.groupSeq = Number((_q = src.group_seq) !== null && _q !== void 0 ? _q : 0);
    return m;
}
export function parseMessage(raw, chatType, targetId, myUid) {
    const inner = raw === null || raw === void 0 ? void 0 : raw.message;
    if ('seq' in (raw !== null && raw !== void 0 ? raw : {}) || (inner && 'seq' in inner))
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
    var _a, _b, _c, _d, _e;
    const users = new Map();
    for (const u of (_a = payload.users) !== null && _a !== void 0 ? _a : []) {
        const id = Number((_b = u === null || u === void 0 ? void 0 : u.user_id) !== null && _b !== void 0 ? _b : 0);
        if (id > 0)
            users.set(id, u);
    }
    const out = [];
    for (const raw of (_c = payload.messages) !== null && _c !== void 0 ? _c : []) {
        if (!raw)
            continue;
        if ('seq' in raw)
            out.push(parseV3Message(raw, chatType, targetId, myUid, (_e = users.get(Number((_d = raw.sender_id) !== null && _d !== void 0 ? _d : 0))) !== null && _e !== void 0 ? _e : null));
        else
            out.push(parseLegacyMessage(raw, chatType, targetId, myUid));
    }
    return out.sort(compareMessages);
}
export function parseDialogs(payload) {
    var _a;
    return ((_a = payload.dialogs) !== null && _a !== void 0 ? _a : []).map((d) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q;
        const type = Number((_a = d.type) !== null && _a !== void 0 ? _a : 1);
        return {
            chatId: Number((_b = d.chat_id) !== null && _b !== void 0 ? _b : 0),
            type,
            chatType: type === 2 ? CHAT_GROUP : CHAT_DIRECT,
            topSeq: Number((_c = d.top_seq) !== null && _c !== void 0 ? _c : 0),
            readSeq: Number((_d = d.read_seq) !== null && _d !== void 0 ? _d : 0),
            unread: Number((_e = d.unread) !== null && _e !== void 0 ? _e : 0),
            mentions: Number((_f = d.mentions) !== null && _f !== void 0 ? _f : 0),
            activityMs: Number((_g = d.activity_ms) !== null && _g !== void 0 ? _g : 0),
            lastPreview: String((_h = d.last_preview) !== null && _h !== void 0 ? _h : ''),
            title: String((_j = d.title) !== null && _j !== void 0 ? _j : ''),
            avatarMediaId: Number((_k = d.avatar_media_id) !== null && _k !== void 0 ? _k : 0),
            avatarUrl: String((_l = d.avatar_url) !== null && _l !== void 0 ? _l : ''),
            membersVer: Number((_m = d.members_ver) !== null && _m !== void 0 ? _m : 0),
            memberCount: Number((_o = d.member_count) !== null && _o !== void 0 ? _o : 0),
            announcement: String((_p = d.announcement) !== null && _p !== void 0 ? _p : ''),
            isOfficial: !!d.is_official,
            peerUserId: Number((_q = d.peer_user_id) !== null && _q !== void 0 ? _q : 0),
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
        return forwardItemSummary(Object.assign(Object.assign({}, bundle.items[0]), { sender: bundle.title }));
    return m.body.slice(0, 40);
}
