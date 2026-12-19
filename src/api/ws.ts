import { NoiseSession } from './session.ts';

export type WsEvent = Record<string, unknown> & { type: string };

export interface WsOptions {
  token: () => string;
  pts: () => number;
  foreground?: boolean;
  onEvent?: (ev: WsEvent) => void;
  onOpen?: () => void;
  onReady?: (ev: WsEvent) => void;
  onClose?: (code: number, reason: string) => void;
  onError?: (err: Error) => void;
  pingIntervalMs?: number;
  autoReconnect?: boolean;
  helloTimeoutMs?: number;
  maxTries?: number;
  cooldownMs?: number;
  jitterMs?: number;
}

const BASE_MS = 1000;
const MAX_MS = 30000;
const MAX_SHIFT = 5;

export type WsState = 'idle' | 'connecting' | 'ready' | 'retrying' | 'closed';

export class WsTransport {
  private readonly session: NoiseSession;
  private readonly opts: WsOptions;
  private ws: WebSocket | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private reopenTimer: NodeJS.Timeout | null = null;
  private helloTimer: NodeJS.Timeout | null = null;

  private desired = false;
  private connected = false;
  private connecting = false;
  private generation = 0;
  private attemptNo = 0;
  private helloFailStreak = 0;
  private lastError = '';
  private readyWaiter: { gen: number; resolve: () => void; reject: (e: Error) => void } | null = null;
  private rpcSeq = 0;
  private readonly pendingRpcs = new Map<string, { resolve: (v: Record<string, unknown> | null) => void; timer: NodeJS.Timeout }>();

  constructor(session: NoiseSession, opts: WsOptions) {
    this.session = session;
    this.opts = opts;
  }

  get url(): string {
    return this.session.baseHost.replace(/^http/, 'ws') + '/v3/ws';
  }

  get state(): WsState {
    if (this.connected) return 'ready';
    if (this.connecting) return 'connecting';
    if (this.reopenTimer) return 'retrying';
    return this.desired ? 'retrying' : 'idle';
  }

  get lastErrorText(): string {
    return this.lastError;
  }

  async connect(): Promise<void> {
    this.desired = true;
    if (this.connected || this.connecting) return;
    const gen = ++this.generation;
    const promise = new Promise<void>((resolve, reject) => {
      this.readyWaiter = { gen, resolve, reject };
    });
    void this.attempt(gen);
    return promise;
  }

  private async attempt(gen: number): Promise<void> {
    if (gen !== this.generation) return;
    this.connecting = true;
    try {
      await this.session.ensureSession();
    } catch (err) {
      this.failConnect(gen, err as Error);
      return;
    }
    if (gen !== this.generation) return;
    if (!this.opts.token()) {
      this.failConnect(gen, new Error('NO_TOKEN: 未登录，拒绝建立 WS'));
      return;
    }

    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.opts.onOpen?.();
      void this.sendJson({
        type: 'hello',
        token: this.opts.token(),
        pts: this.opts.pts(),
        foreground: this.opts.foreground ?? true,
      })
        .then(() => this.startHelloTimer(ws))
        .catch((err) => this.failConnect(gen, err as Error));
    });

    ws.addEventListener('message', (ev: MessageEvent) => {
      if (this.ws !== ws) return;
      void this.onMessage(gen, ev);
    });

    ws.addEventListener('close', (ev: { code: number; reason: string }) => {
      if (this.ws !== ws) return;
      this.stopTimers();
      const wasReady = this.connected;
      if (!wasReady) {
        this.helloFailStreak += 1;
        if (this.helloFailStreak >= 2) {
          this.session.clearSession();
          this.helloFailStreak = 0;
        } else {
          this.session.markNeedsTicketResume();
        }
      }
      this.opts.onClose?.(ev.code, ev.reason);
      this.failConnect(gen, new Error(`CLOSE_${ev.code}${wasReady ? '' : ' 未收到 hello_ok'}`));
    });

    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      this.session.markNeedsTicketResume();
      this.opts.onError?.(new Error('ws error'));
    });
  }

  private async onMessage(gen: number, ev: MessageEvent): Promise<void> {
    try {
      const data = ev.data;
      if (typeof data === 'string') {
        this.opts.onEvent?.({ type: 'text', raw: data });
        return;
      }
      const plain = this.session.decryptServerFrame(Buffer.from(data as ArrayBuffer));
      const parsed = JSON.parse(plain.toString('utf8')) as WsEvent;

      if (parsed.type === 'rpc_resp') {
        const reqId = String(parsed.req_id ?? '');
        const waiter = this.pendingRpcs.get(reqId);
        if (waiter) {
          this.pendingRpcs.delete(reqId);
          clearTimeout(waiter.timer);
          const payload = parsed.payload;
          waiter.resolve(payload && typeof payload === 'object' ? payload as Record<string, unknown> : {});
        }
        return;
      }
      if (parsed.type === 'hello_ok') {
        if (gen !== this.generation) return;
        this.clearHelloTimer();
        this.connecting = false;
        this.connected = true;
        this.attemptNo = 0;
        this.helloFailStreak = 0;
        this.lastError = '';
        this.startPing();
        this.resolveReady(gen);
        this.opts.onReady?.(parsed);
      }
      if (parsed.type === 'error') {
        const code = String(parsed.err ?? '');
        this.lastError = code;
        if (code === 'UNAUTHORIZED') this.opts.onError?.(new Error('UNAUTHORIZED'));
      }
      this.opts.onEvent?.(parsed);
    } catch (err) {
      this.opts.onError?.(err as Error);
    }
  }

  private startHelloTimer(ws: WebSocket): void {
    this.clearHelloTimer();
    const ms = this.opts.helloTimeoutMs ?? 5000;
    if (ms <= 0) return;
    this.helloTimer = setTimeout(() => {
      if (this.ws !== ws || this.connected) return;
      this.lastError = 'HELLO_TIMEOUT';
      this.session.markNeedsTicketResume();
      try {
        ws.close();
      } catch {
        // ignore
      }
    }, ms);
    this.helloTimer.unref?.();
  }

  private clearHelloTimer(): void {
    if (this.helloTimer) clearTimeout(this.helloTimer);
    this.helloTimer = null;
  }

  private startPing(): void {
    this.stopPing();
    const every = this.opts.pingIntervalMs ?? 45000;
    this.pingTimer = setInterval(() => {
      void this.sendJson({ type: 'ping' }).catch(() => undefined);
    }, every);
    this.pingTimer.unref?.();
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private stopTimers(): void {
    this.stopPing();
    this.clearHelloTimer();
  }

  private resolveReady(gen: number): void {
    const w = this.readyWaiter;
    if (w && w.gen === gen) {
      this.readyWaiter = null;
      w.resolve();
    }
  }

  private failConnect(gen: number, err: Error): void {
    if (gen !== this.generation) return;
    if (!this.lastError) this.lastError = err.message;
    this.connecting = false;
    this.connected = false;
    this.ws = null;
    this.stopTimers();
    this.failPendingRpcs();

    const w = this.readyWaiter;
    if (w && w.gen === gen) {
      this.readyWaiter = null;
      w.reject(err);
    }

    if (this.desired && this.opts.autoReconnect !== false) this.scheduleReopen();
  }

  private scheduleReopen(): void {
    if (this.reopenTimer) return;
    const maxTries = this.opts.maxTries ?? 0;
    let delay: number;

    if (maxTries > 0 && this.attemptNo >= maxTries) {
      delay = this.opts.cooldownMs ?? 300000;
      this.attemptNo = 0;
    } else {
      delay = Math.min(BASE_MS * 2 ** Math.min(this.attemptNo, MAX_SHIFT), MAX_MS);
      this.attemptNo += 1;
    }
    const jitter = Math.floor(Math.random() * (this.opts.jitterMs ?? 250));
    this.reopenTimer = setTimeout(() => {
      this.reopenTimer = null;
      if (!this.desired) return;
      void this.attempt(++this.generation);
    }, delay + jitter);
    this.reopenTimer.unref?.();
  }

  async sendJson(payload: Record<string, unknown>): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const frame = await this.session.encryptClientFrame(Buffer.from(JSON.stringify(payload), 'utf8'));
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(frame);
  }

  get isReady(): boolean {
    return this.connected;
  }

  async rpcOverWs(
    calls: Array<{ id: number; m: string; p: Record<string, unknown> }>,
    token: string,
    timeoutMs = 30000,
  ): Promise<Record<string, unknown> | null> {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return null;
    if (!calls.length) return null;
    const reqId = `r${++this.rpcSeq}`;
    const payload: Record<string, unknown> = { type: 'rpc', req_id: reqId, calls };
    if (token) payload.token = token;
    return new Promise<Record<string, unknown> | null>((resolve) => {
      const ms = Math.max(3000, Math.min(30000, timeoutMs));
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(reqId);
        resolve(null);
      }, ms);
      timer.unref?.();
      this.pendingRpcs.set(reqId, { resolve, timer });
      void this.sendJson(payload).catch(() => {
        const waiter = this.pendingRpcs.get(reqId);
        if (waiter) {
          this.pendingRpcs.delete(reqId);
          clearTimeout(waiter.timer);
          waiter.resolve(null);
        }
      });
    });
  }

  private failPendingRpcs(): void {
    for (const [id, waiter] of this.pendingRpcs) {
      clearTimeout(waiter.timer);
      waiter.resolve(null);
      this.pendingRpcs.delete(id);
    }
  }

  async typing(chatId: number): Promise<void> {
    return this.sendJson({ type: 'typing', chat_id: chatId });
  }

  async setForeground(foreground: boolean): Promise<void> {
    return this.sendJson({ type: 'state', foreground });
  }

  close(): void {
    this.desired = false;
    this.generation += 1;
    this.stopTimers();
    this.failPendingRpcs();
    if (this.reopenTimer) clearTimeout(this.reopenTimer);
    this.reopenTimer = null;
    this.connected = false;
    this.connecting = false;
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close();
    } catch {
      // ignore
    }
  }
}
