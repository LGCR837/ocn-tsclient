import fs from 'node:fs';
import { fetchBootstrap, pickBestUpdate } from "./api/bootstrap.js";
import { M, WRITE_METHODS } from "./api/methods.js";
import { RpcClient, RpcError } from "./api/rpc.js";
import { NoiseSession } from "./api/session.js";
import { WsTransport } from "./api/ws.js";
import { MediaUploader } from "./api/media.js";
import { MediaResolver } from "./models/media-ref.js";
import { parseDialogs, parseHistory } from "./models/message.js";
export class OcNextClient {
    constructor(bootstrap, baseUrl, opts) {
        this.token = '';
        this.refreshToken = '';
        this.pts = 0;
        this.userId = 0;
        this.user = {};
        this.wsTransport = null;
        this.bootstrap = bootstrap;
        this.baseUrl = baseUrl;
        this.opts = opts;
        this.session = new NoiseSession(baseUrl);
        this.rpc = new RpcClient(this.session);
        this.media = new MediaResolver(this.rpc);
        this.uploader = new MediaUploader(this.rpc);
    }
    static async create(opts = {}) {
        let bootstrap;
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
        }
        else {
            bootstrap = await fetchBootstrap(opts.bootstrapUrl);
        }
        const baseUrl = (bootstrap.baseUrl || 'http://oc.mcl0.dpdns.org').replace(/\/+$/, '');
        const client = new OcNextClient(bootstrap, baseUrl, opts);
        if (bootstrap.serverKeys.length > 0)
            client.session.applyServerKeys(baseUrl, bootstrap.serverKeys);
        client.loadState();
        return client;
    }
    get allowWrite() {
        return this.opts.allowWrite === true;
    }
    bestUpdate(devEnabled) {
        return pickBestUpdate(this.bootstrap.stableUpdate, this.bootstrap.devUpdate, devEnabled);
    }
    async handshake() {
        await this.session.ensureSession();
    }
    async login(username, password) {
        await this.handshake();
        const res = await this.rpc.call(M.authLogin, {
            username,
            password,
            model: this.opts.model ?? 'ocnext-js',
            os_version: this.opts.osVersion ?? 'Node ' + process.versions.node,
            client_version: this.opts.appVersion ?? '1.0.16-dev',
        }, false);
        const token = String(res.token ?? res.access_token ?? '');
        if (!token)
            throw new Error('登录响应缺少 token');
        this.token = token;
        this.rpc.token = token;
        this.refreshToken = String(res.refresh_token ?? '');
        this.pts = Number(res.pts ?? 0);
        const user = (res.user ?? res);
        this.user = user;
        this.userId = Number(user.user_id ?? user.id ?? 0);
        this.saveState();
        return { token, refreshToken: this.refreshToken, pts: this.pts, user };
    }
    async batch(calls) {
        return this.rpc.tryBatch(calls, true);
    }
    async invoke(method, params = {}) {
        if (WRITE_METHODS.has(method) && !this.allowWrite) {
            throw new RpcError(`WRITE_DISABLED:${method}`);
        }
        return this.rpc.call(method, params, true);
    }
    async me() {
        return this.invoke(M.usersMe);
    }
    async profile(userId) {
        return this.invoke(M.usersProfile, { user_id: userId });
    }
    async dialogs(sinceMs = 0, limit = 100) {
        return this.invoke(M.dialogsGet, { since_ms: sinceMs, limit });
    }
    async friends() {
        return this.invoke(M.friendsList);
    }
    async friendRequests() {
        return this.invoke(M.friendsRequests);
    }
    async syncState() {
        return this.invoke(M.syncGetState);
    }
    async syncDifference(pts, limit = 100) {
        return this.invoke(M.syncGetDifference, { pts, limit });
    }
    async conversationList(sinceMs = 0, limit = 100) {
        return parseDialogs(await this.dialogs(sinceMs, limit));
    }
    async messages(chatId, anchorSeq = 0, limit = 30, chatType = 'direct', dir = 'before') {
        const raw = await this.history(chatId, anchorSeq, limit, dir);
        return parseHistory(raw, chatType, String(chatId), String(this.userId));
    }
    async chatInfo(chatId) {
        return this.invoke(M.chatsGetInfo, { chat_id: chatId });
    }
    async history(chatId, anchorSeq = 0, limit = 30, dir = 'before') {
        return this.invoke(M.messagesGetHistory, {
            chat_id: chatId,
            dir,
            limit: limit > 0 ? limit : 30,
            ...(anchorSeq > 0 ? { anchor_seq: anchorSeq } : {}),
        });
    }
    async titles() {
        return this.invoke(M.titlesCatalog);
    }
    async connectWs(opts = {}) {
        this.wsTransport?.close();
        const userReady = opts.onReady;
        const transport = new WsTransport(this.session, {
            ...opts,
            token: () => this.token,
            pts: () => this.pts,
            foreground: opts.foreground ?? true,
            onReady: (ev) => {
                const pts = Number(ev.pts ?? 0);
                if (pts > 0)
                    this.pts = pts;
                userReady?.(ev);
            },
        });
        this.wsTransport = transport;
        await transport.connect();
        return transport;
    }
    closeWs() {
        this.wsTransport?.close();
        this.wsTransport = null;
    }
    loadState() {
        if (!this.opts.statePath || !fs.existsSync(this.opts.statePath))
            return;
        try {
            const state = JSON.parse(fs.readFileSync(this.opts.statePath, 'utf8'));
            if (state.session)
                this.session.restoreState(state.session);
            this.token = state.token ?? '';
            this.refreshToken = state.refreshToken ?? '';
            this.pts = state.pts ?? 0;
            this.userId = state.userId ?? 0;
            this.user = state.user ?? {};
            this.rpc.token = this.token;
        }
        catch {
            // 状态文件损坏按无会话处理
        }
    }
    saveState() {
        if (!this.opts.statePath)
            return;
        const state = {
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
