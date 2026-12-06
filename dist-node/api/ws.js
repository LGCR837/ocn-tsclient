const BASE_MS = 1000;
const MAX_MS = 30000;
const MAX_SHIFT = 5;
export class WsTransport {
    constructor(session, opts) {
        this.ws = null;
        this.pingTimer = null;
        this.reopenTimer = null;
        this.helloTimer = null;
        this.desired = false;
        this.connected = false;
        this.connecting = false;
        this.generation = 0;
        this.attemptNo = 0;
        this.helloFailStreak = 0;
        this.lastError = '';
        this.readyWaiter = null;
        this.session = session;
        this.opts = opts;
    }
    get url() {
        return this.session.baseHost.replace(/^http/, 'ws') + '/v3/ws';
    }
    get state() {
        if (this.connected)
            return 'ready';
        if (this.connecting)
            return 'connecting';
        if (this.reopenTimer)
            return 'retrying';
        return this.desired ? 'retrying' : 'idle';
    }
    get lastErrorText() {
        return this.lastError;
    }
    async connect() {
        this.desired = true;
        if (this.connected || this.connecting)
            return;
        const gen = ++this.generation;
        const promise = new Promise((resolve, reject) => {
            this.readyWaiter = { gen, resolve, reject };
        });
        void this.attempt(gen);
        return promise;
    }
    async attempt(gen) {
        if (gen !== this.generation)
            return;
        this.connecting = true;
        try {
            await this.session.ensureSession();
        }
        catch (err) {
            this.failConnect(gen, err);
            return;
        }
        if (gen !== this.generation)
            return;
        if (!this.opts.token()) {
            this.failConnect(gen, new Error('NO_TOKEN: 未登录，拒绝建立 WS'));
            return;
        }
        const ws = new WebSocket(this.url);
        ws.binaryType = 'arraybuffer';
        this.ws = ws;
        ws.addEventListener('open', () => {
            if (this.ws !== ws)
                return;
            this.opts.onOpen?.();
            void this.sendJson({
                type: 'hello',
                token: this.opts.token(),
                pts: this.opts.pts(),
                foreground: this.opts.foreground ?? true,
            })
                .then(() => this.startHelloTimer(ws))
                .catch((err) => this.failConnect(gen, err));
        });
        ws.addEventListener('message', (ev) => {
            if (this.ws !== ws)
                return;
            void this.onMessage(gen, ev);
        });
        ws.addEventListener('close', (ev) => {
            if (this.ws !== ws)
                return;
            this.stopTimers();
            const wasReady = this.connected;
            if (!wasReady) {
                this.helloFailStreak += 1;
                if (this.helloFailStreak >= 2) {
                    this.session.clearSession();
                    this.helloFailStreak = 0;
                }
                else {
                    this.session.markNeedsTicketResume();
                }
            }
            this.opts.onClose?.(ev.code, ev.reason);
            this.failConnect(gen, new Error(`CLOSE_${ev.code}${wasReady ? '' : ' 未收到 hello_ok'}`));
        });
        ws.addEventListener('error', () => {
            if (this.ws !== ws)
                return;
            this.session.markNeedsTicketResume();
            this.opts.onError?.(new Error('ws error'));
        });
    }
    async onMessage(gen, ev) {
        try {
            const data = ev.data;
            if (typeof data === 'string') {
                this.opts.onEvent?.({ type: 'text', raw: data });
                return;
            }
            const plain = this.session.decryptServerFrame(Buffer.from(data));
            const parsed = JSON.parse(plain.toString('utf8'));
            if (parsed.type === 'hello_ok') {
                if (gen !== this.generation)
                    return;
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
                if (code === 'UNAUTHORIZED')
                    this.opts.onError?.(new Error('UNAUTHORIZED'));
            }
            this.opts.onEvent?.(parsed);
        }
        catch (err) {
            this.opts.onError?.(err);
        }
    }
    startHelloTimer(ws) {
        this.clearHelloTimer();
        const ms = this.opts.helloTimeoutMs ?? 5000;
        if (ms <= 0)
            return;
        this.helloTimer = setTimeout(() => {
            if (this.ws !== ws || this.connected)
                return;
            this.lastError = 'HELLO_TIMEOUT';
            this.session.markNeedsTicketResume();
            try {
                ws.close();
            }
            catch {
                // ignore
            }
        }, ms);
        this.helloTimer.unref?.();
    }
    clearHelloTimer() {
        if (this.helloTimer)
            clearTimeout(this.helloTimer);
        this.helloTimer = null;
    }
    startPing() {
        this.stopPing();
        const every = this.opts.pingIntervalMs ?? 45000;
        this.pingTimer = setInterval(() => {
            void this.sendJson({ type: 'ping' }).catch(() => undefined);
        }, every);
        this.pingTimer.unref?.();
    }
    stopPing() {
        if (this.pingTimer)
            clearInterval(this.pingTimer);
        this.pingTimer = null;
    }
    stopTimers() {
        this.stopPing();
        this.clearHelloTimer();
    }
    resolveReady(gen) {
        const w = this.readyWaiter;
        if (w && w.gen === gen) {
            this.readyWaiter = null;
            w.resolve();
        }
    }
    failConnect(gen, err) {
        if (gen !== this.generation)
            return;
        if (!this.lastError)
            this.lastError = err.message;
        this.connecting = false;
        this.connected = false;
        this.ws = null;
        this.stopTimers();
        const w = this.readyWaiter;
        if (w && w.gen === gen) {
            this.readyWaiter = null;
            w.reject(err);
        }
        if (this.desired && this.opts.autoReconnect !== false)
            this.scheduleReopen();
    }
    scheduleReopen() {
        if (this.reopenTimer)
            return;
        const maxTries = this.opts.maxTries ?? 0;
        let delay;
        if (maxTries > 0 && this.attemptNo >= maxTries) {
            delay = this.opts.cooldownMs ?? 300000;
            this.attemptNo = 0;
        }
        else {
            delay = Math.min(BASE_MS * 2 ** Math.min(this.attemptNo, MAX_SHIFT), MAX_MS);
            this.attemptNo += 1;
        }
        const jitter = Math.floor(Math.random() * (this.opts.jitterMs ?? 250));
        this.reopenTimer = setTimeout(() => {
            this.reopenTimer = null;
            if (!this.desired)
                return;
            void this.attempt(++this.generation);
        }, delay + jitter);
        this.reopenTimer.unref?.();
    }
    async sendJson(payload) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN)
            return;
        const frame = await this.session.encryptClientFrame(Buffer.from(JSON.stringify(payload), 'utf8'));
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN)
            return;
        this.ws.send(frame);
    }
    async typing(chatId) {
        return this.sendJson({ type: 'typing', chat_id: chatId });
    }
    async setForeground(foreground) {
        return this.sendJson({ type: 'state', foreground });
    }
    close() {
        this.desired = false;
        this.generation += 1;
        this.stopTimers();
        if (this.reopenTimer)
            clearTimeout(this.reopenTimer);
        this.reopenTimer = null;
        this.connected = false;
        this.connecting = false;
        const ws = this.ws;
        this.ws = null;
        try {
            ws?.close();
        }
        catch {
            // ignore
        }
    }
}
