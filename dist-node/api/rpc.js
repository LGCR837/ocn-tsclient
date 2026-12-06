export function translateErrorCode(code) {
    if (!code)
        return '请求失败';
    if (code.startsWith('FLOOD_WAIT_'))
        return `操作过于频繁，请 ${code.slice(11)} 秒后再试`;
    const map = {
        INVALID_CREDENTIALS: '用户名或密码错误',
        USER_EXISTS: '该用户名已被注册',
        INVALID_USERNAME: '用户名需为 2~32 位且不能包含空格',
        INVALID_PASSWORD: '密码长度需为 6~128 位',
        INVALID_NICKNAME: '昵称不能为空',
        UNAUTHORIZED: '请先登录',
        USER_NOT_FOUND: '未找到该用户',
        CHAT_NOT_FOUND: '会话不存在',
        CHAT_OR_MEDIA_NOT_FOUND: '会话或媒体不存在',
        NOT_MEMBER: '你不是该会话的成员',
        PERMISSION_DENIED: '没有操作权限',
        GROUP_MUTED: '当前已开启全员禁言',
        CANNOT_CHAT_SELF: '不能和自己发起私聊',
        EMPTY_BODY: '消息内容不能为空',
        SESSION_REQUIRED: '加密会话已过期，请重试',
        REPLAY_DETECTED: '帧序号被判定为重放',
        BAD_FRAME: '加密帧无法解析',
    };
    return map[code] ?? code;
}
export class RpcError extends Error {
    constructor(code) {
        super(`${code}: ${translateErrorCode(code)}`);
        this.code = code;
        this.name = 'RpcError';
    }
}
export class RpcClient {
    constructor(session) {
        this.token = '';
        this.nextId = 1;
        this.session = session;
        this.baseHost = session.baseHost;
    }
    callBatch(calls, withToken) {
        return this.callBatchInternal(calls, withToken, 0);
    }
    async callBatchInternal(calls, withToken, attempt) {
        const body = {};
        if (withToken && this.token)
            body.token = this.token;
        body.calls = calls.map((c) => ({ id: c.id, m: c.m, p: c.p ?? {} }));
        const frame = await this.session.encryptClientFrame(Buffer.from(JSON.stringify(body), 'utf8'));
        const res = await fetch(`${this.baseHost}/v3/rpc`, {
            method: 'POST',
            headers: { 'content-type': 'application/octet-stream' },
            body: frame,
            signal: AbortSignal.timeout(30000),
        });
        if (res.status === 401 || res.status === 403) {
            const text = (await res.text()).trim();
            if (attempt === 0 && text.includes('SESSION_REQUIRED')) {
                this.session.markNeedsTicketResume();
                return this.callBatchInternal(calls, withToken, 1);
            }
            if (attempt <= 1 && (text.includes('SESSION_REQUIRED') || text.includes('REPLAY_DETECTED'))) {
                this.session.clearSession();
                return this.callBatchInternal(calls, withToken, 2);
            }
            return this.failAll(calls, text || 'SESSION_REQUIRED');
        }
        if (res.status === 429) {
            const text = (await res.text()).trim();
            return this.failAll(calls, text.startsWith('FLOOD_WAIT_') ? text : 'FLOOD_WAIT_3');
        }
        if (!res.ok)
            return this.failAll(calls, `HTTP_${res.status}`);
        const raw = Buffer.from(await res.arrayBuffer());
        const json = JSON.parse(this.session.decryptServerFrame(raw).toString('utf8'));
        return (json.results ?? []).map((it) => ({
            id: it.id ?? 0,
            ok: !!it.ok,
            r: it.r ?? {},
            err: it.err ?? '',
        }));
    }
    failAll(calls, err) {
        return calls.map((c) => ({ id: c.id, ok: false, r: {}, err }));
    }
    async call(method, params = {}, withToken = true) {
        const id = this.nextId++;
        const [item] = await this.callBatch([{ id, m: method, p: params }], withToken);
        if (!item)
            throw new RpcError('NETWORK_ERROR');
        if (!item.ok)
            throw new RpcError(item.err || 'UNKNOWN');
        return item.r;
    }
    async tryBatch(calls, withToken = true) {
        return this.callBatch(calls.map((c, i) => ({ id: i + 1, m: c.m, p: c.p ?? {} })), withToken);
    }
}
