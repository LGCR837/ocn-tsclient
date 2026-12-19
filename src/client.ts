import fs from 'node:fs';
import { fetchBootstrap, pickBestUpdate, type BootstrapResult, type UpdateInfo } from './api/bootstrap.ts';
import { M, WRITE_METHODS } from './api/methods.ts';
import { RpcClient, RpcError, type RpcItemResult } from './api/rpc.ts';
import { NoiseSession, type SessionState } from './api/session.ts';
import { WsTransport, type WsOptions } from './api/ws.ts';
import { MediaUploader } from './api/media.ts';
import { MediaResolver } from './models/media-ref.ts';
import { parseDialogs, parseHistory, type ChatMessage, type DialogItem } from './models/message.ts';
import { buildIdentity, IdentityIndex, matchesIdentity, userTargetParam, type UserIdentity } from './models/identity.ts';

export interface ClientOptions {
  bootstrapUrl?: string;
  baseUrl?: string;
  appVersion?: string;
  model?: string;
  osVersion?: string;
  allowWrite?: boolean;
  statePath?: string;
}

export interface LoginResult {
  token: string;
  refreshToken: string;
  pts: number;
  user: Record<string, unknown>;
}

interface PersistedState {
  token?: string;
  refreshToken?: string;
  pts?: number;
  userId?: number;
  user?: Record<string, unknown>;
  session?: SessionState;
}

export class OcNextClient {
  readonly bootstrap: BootstrapResult;
  readonly baseUrl: string;
  readonly session: NoiseSession;
  readonly rpc: RpcClient;
  readonly media: MediaResolver;
  readonly uploader: MediaUploader;
  token = '';
  refreshToken = '';
  pts = 0;
  userId = 0;
  user: Record<string, unknown> = {};
  identity: UserIdentity = buildIdentity(null);
  readonly identities = new IdentityIndex();
  private readonly opts: ClientOptions;
  private wsTransport: WsTransport | null = null;

  private constructor(bootstrap: BootstrapResult, baseUrl: string, opts: ClientOptions) {
    this.bootstrap = bootstrap;
    this.baseUrl = baseUrl;
    this.opts = opts;
    this.session = new NoiseSession(baseUrl);
    this.rpc = new RpcClient(this.session);
    this.media = new MediaResolver(this.rpc);
    this.uploader = new MediaUploader(this.rpc);
  }

  static async create(opts: ClientOptions = {}): Promise<OcNextClient> {
    let bootstrap: BootstrapResult;
    if (opts.baseUrl) {
      bootstrap = {
        schemaVersion: 0,
        updatedAt: 0,
        baseUrl: opts.baseUrl,
        backupUrls: [],
        serverKeys: [],
        announcement: null,
        stableUpdate: null,
        devUpdate: null,
      };
    } else {
      bootstrap = await fetchBootstrap(opts.bootstrapUrl);
    }
    const baseUrl = (bootstrap.baseUrl || 'http://oc.mcl0.dpdns.org').replace(/\/+$/, '');
    const client = new OcNextClient(bootstrap, baseUrl, opts);
    if (bootstrap.serverKeys.length > 0) client.session.applyServerKeys(baseUrl, bootstrap.serverKeys as never);
    client.loadState();
    return client;
  }

  get allowWrite(): boolean {
    return this.opts.allowWrite === true;
  }

  bestUpdate(devEnabled: boolean): UpdateInfo | null {
    return pickBestUpdate(this.bootstrap.stableUpdate, this.bootstrap.devUpdate, devEnabled);
  }

  async handshake(): Promise<void> {
    await this.session.ensureSession();
  }

  async login(username: string, password: string): Promise<LoginResult> {
    await this.handshake();
    const res = await this.rpc.call<Record<string, any>>(
      M.authLogin,
      {
        username,
        password,
        model: this.opts.model ?? 'ocnext-js',
        os_version: this.opts.osVersion ?? 'Node ' + process.versions.node,
        client_version: this.opts.appVersion ?? '1.0.16-dev',
      },
      false,
    );
    const token = String(res.token ?? res.access_token ?? '');
    if (!token) throw new Error('登录响应缺少 token');
    this.token = token;
    this.rpc.token = token;
    this.refreshToken = String(res.refresh_token ?? '');
    this.pts = Number(res.pts ?? 0);
    const user = (res.user ?? res) as Record<string, unknown>;
    this.user = user;
    this.userId = Number(user.user_id ?? user.id ?? 0);
    this.identity = buildIdentity(user);
    this.identities.upsert(user);
    this.saveState();
    return { token, refreshToken: this.refreshToken, pts: this.pts, user };
  }

  async batch(calls: Array<{ m: string; p?: Record<string, unknown> }>): Promise<RpcItemResult[]> {
    return this.rpc.tryBatch(calls, true);
  }

  async invoke<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (WRITE_METHODS.has(method) && !this.allowWrite) {
      throw new RpcError(`WRITE_DISABLED:${method}`);
    }
    return this.rpc.call<T>(method, params, true);
  }

  async me(): Promise<Record<string, unknown>> {
    return this.invoke(M.usersMe);
  }

  async profile(userId: number): Promise<Record<string, unknown>> {
    return this.invoke(M.usersProfile, { user_id: userId });
  }

  async profileByIdentifier(uidOrCode: unknown): Promise<Record<string, unknown>> {
    return this.invoke(M.usersProfile, userTargetParam(uidOrCode));
  }

  isMe(key: unknown): boolean {
    return matchesIdentity(this.identity, key);
  }

  async dialogs(sinceMs = 0, limit = 100): Promise<Record<string, unknown>> {
    return this.invoke(M.dialogsGet, { since_ms: sinceMs, limit });
  }

  async friends(): Promise<Record<string, unknown>> {
    return this.invoke(M.friendsList);
  }

  async friendRequests(): Promise<Record<string, unknown>> {
    return this.invoke(M.friendsRequests);
  }

  async syncState(): Promise<Record<string, unknown>> {
    return this.invoke(M.syncGetState);
  }

  async syncDifference(pts: number, limit = 100): Promise<Record<string, unknown>> {
    return this.invoke(M.syncGetDifference, { pts, limit });
  }

  async conversationList(sinceMs = 0, limit = 100): Promise<DialogItem[]> {
    return parseDialogs(await this.dialogs(sinceMs, limit));
  }

  async messages(chatId: number, anchorSeq = 0, limit = 30, chatType = 'direct', dir: 'before' | 'after' = 'before'): Promise<ChatMessage[]> {
    const raw = await this.history(chatId, anchorSeq, limit, dir);
    this.identities.upsertMany((raw as { users?: Array<Record<string, unknown>> }).users);
    return parseHistory(raw as never, chatType, String(chatId), this.identity.uid || String(this.userId), this.identity.ncuid);
  }

  async chatInfo(chatId: number): Promise<Record<string, unknown>> {
    return this.invoke(M.chatsGetInfo, { chat_id: chatId });
  }

  async history(chatId: number, anchorSeq = 0, limit = 30, dir: 'before' | 'after' = 'before'): Promise<Record<string, unknown>> {
    return this.invoke(M.messagesGetHistory, {
      chat_id: chatId,
      dir,
      limit: limit > 0 ? limit : 30,
      ...(anchorSeq > 0 ? { anchor_seq: anchorSeq } : {}),
    });
  }

  async titles(): Promise<Record<string, unknown>> {
    return this.invoke(M.titlesCatalog);
  }

  async connectWs(opts: Partial<WsOptions> = {}): Promise<WsTransport> {
    this.wsTransport?.close();
    const userReady = opts.onReady;
    const transport = new WsTransport(this.session, {
      ...opts,
      token: () => this.token,
      pts: () => this.pts,
      foreground: opts.foreground ?? true,
      onReady: (ev) => {
        const pts = Number(ev.pts ?? 0);
        if (pts > 0) this.pts = pts;
        userReady?.(ev);
      },
    });
    this.wsTransport = transport;
    this.rpc.tunnel = {
      isActive: (baseHost) => transport.isReady && (!baseHost || baseHost.toLowerCase() === this.session.baseHost.toLowerCase()),
      execute: (calls, token) => transport.rpcOverWs(calls, token),
    };
    await transport.connect();
    return transport;
  }

  closeWs(): void {
    this.wsTransport?.close();
    this.wsTransport = null;
    this.rpc.tunnel = null;
  }

  private loadState(): void {
    if (!this.opts.statePath || !fs.existsSync(this.opts.statePath)) return;
    try {
      const state = JSON.parse(fs.readFileSync(this.opts.statePath, 'utf8')) as PersistedState;
      if (state.session) this.session.restoreState(state.session);
      this.token = state.token ?? '';
      this.refreshToken = state.refreshToken ?? '';
      this.pts = state.pts ?? 0;
      this.userId = state.userId ?? 0;
      this.user = state.user ?? {};
      this.identity = buildIdentity(this.user);
      if (!this.identity.uid && this.userId > 0) this.identity.uid = String(this.userId);
      this.identities.upsert(this.user);
      this.rpc.token = this.token;
    } catch {
      // 状态文件损坏按无会话处理
    }
  }

  saveState(): void {
    if (!this.opts.statePath) return;
    const state: PersistedState = {
      token: this.token,
      refreshToken: this.refreshToken,
      pts: this.pts,
      userId: this.userId,
      user: this.user,
      session: this.session.exportState() ?? undefined,
    };
    fs.writeFileSync(this.opts.statePath, JSON.stringify(state, null, 2));
  }
}
