import { NoiseSession } from './session.ts';

export interface RpcCall {
  id: number;
  m: string;
  p: Record<string, unknown>;
}

export interface RpcItemResult {
  id: number;
  ok: boolean;
  r: Record<string, unknown>;
  err: string;
}

export function translateErrorCode(code: string | undefined): string {
  if (!code) return '请求失败';
  if (code.startsWith('FLOOD_WAIT_')) return `操作过于频繁，请 ${code.slice(11)} 秒后再试`;
  const map: Record<string, string> = {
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
  readonly code: string;
  constructor(code: string) {
    super(`${code}: ${translateErrorCode(code)}`);
    this.code = code;
    this.name = 'RpcError';
  }
}

export interface RpcTunnel {
  isActive(baseHost: string): boolean;
  execute(calls: RpcCall[], token: string): Promise<Record<string, unknown> | null>;
}

const MAX_TUNNEL_BYTES = 262144;
const TUNNEL_PREFER_MS = 60000;

export class RpcClient {
  readonly session: NoiseSession;
  token = '';
  readonly baseHost: string;
  private nextId = 1;
  tunnel: RpcTunnel | null = null;
  private preferWsUntilMs = 0;

  constructor(session: NoiseSession) {
    this.session = session;
    this.baseHost = session.baseHost;
  }

  private canTunnel(body: Record<string, unknown>): boolean {
    return this.tunnel !== null
      && JSON.stringify(body).length <= MAX_TUNNEL_BYTES
      && this.tunnel.isActive(this.baseHost);
  }

  private parseResults(json: Record<string, unknown>): RpcItemResult[] {
    const results = (json.results ?? []) as RpcItemResult[];
    return results.map((it) => ({
      id: it.id ?? 0,
      ok: !!it.ok,
      r: it.r ?? {},
      err: it.err ?? '',
    }));
  }

  async callBatch(calls: RpcCall[], withToken: boolean): Promise<RpcItemResult[]> {
    const body: Record<string, unknown> = { calls: calls.map((c) => ({ id: c.id, m: c.m, p: c.p ?? {} })) };
    if (this.canTunnel(body) && Date.now() < this.preferWsUntilMs) {
      const payload = await this.tunnel!.execute(calls, withToken ? this.token : '');
      if (payload) return this.parseResults(payload);
      this.preferWsUntilMs = 0;
    }
    try {
      const results = await this.callBatchInternal(calls, withToken, 0);
      this.preferWsUntilMs = 0;
      return results;
    } catch (err) {
      const body: Record<string, unknown> = { calls: calls.map((c) => ({ id: c.id, m: c.m, p: c.p ?? {} })) };
      if (this.canTunnel(body)) {
        const payload = await this.tunnel!.execute(calls, withToken ? this.token : '');
        if (payload) {
          this.preferWsUntilMs = Date.now() + TUNNEL_PREFER_MS;
          return this.parseResults(payload);
        }
      }
      throw err;
    }
  }

  private async callBatchInternal(calls: RpcCall[], withToken: boolean, attempt: number): Promise<RpcItemResult[]> {
    const body: Record<string, unknown> = {};
    if (withToken && this.token) body.token = this.token;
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
    if (!res.ok) return this.failAll(calls, `HTTP_${res.status}`);

    const raw = Buffer.from(await res.arrayBuffer());
    const json = JSON.parse(this.session.decryptServerFrame(raw).toString('utf8')) as { results?: RpcItemResult[] };
    return (json.results ?? []).map((it) => ({
      id: it.id ?? 0,
      ok: !!it.ok,
      r: it.r ?? {},
      err: it.err ?? '',
    }));
  }

  private failAll(calls: RpcCall[], err: string): RpcItemResult[] {
    return calls.map((c) => ({ id: c.id, ok: false, r: {}, err }));
  }

  async call<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, withToken = true): Promise<T> {
    const id = this.nextId++;
    const [item] = await this.callBatch([{ id, m: method, p: params }], withToken);
    if (!item) throw new RpcError('NETWORK_ERROR');
    if (!item.ok) throw new RpcError(item.err || 'UNKNOWN');
    return item.r as T;
  }

  async tryBatch(calls: Array<{ m: string; p?: Record<string, unknown> }>, withToken = true): Promise<RpcItemResult[]> {
    return this.callBatch(
      calls.map((c, i) => ({ id: i + 1, m: c.m, p: c.p ?? {} })),
      withToken,
    );
  }
}
