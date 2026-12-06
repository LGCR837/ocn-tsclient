import { open, seal } from "../crypto/aead.js";
import { ClientHandshake, noiseNonce } from "../crypto/noise.js";
export const FRAME_VERSION = 1;
export const HEADER_SIZE = 26;
export const PKT_DATA = 0;
export const PKT_HANDSHAKE_INIT = 1;
export const PKT_HANDSHAKE_RESP = 2;
export const PKT_TICKET_RESUME = 3;
const MASK48 = 0xffffffffffffn;
const MASK64 = 0xffffffffffffffffn;
export function initialSendCounter() {
    return ((BigInt(Date.now()) * 1000n) & MASK48) << 16n;
}
function encodeHeader(type, keyId, sid, counter) {
    const h = Buffer.alloc(HEADER_SIZE);
    h[0] = FRAME_VERSION;
    h[1] = ((type & 3) << 6) | (keyId & 0x3f);
    sid.copy(h, 2, 0, Math.min(16, sid.length));
    h.writeBigUInt64BE(BigInt.asUintN(64, counter), 18);
    return h;
}
function frameTypeOf(frame) {
    return (frame[1] & 0xff) >> 6;
}
export class NoiseSession {
    constructor(baseHost) {
        this.boundHost = '';
        this.keyId = 0;
        this.serverPub = null;
        this.sessionId = null;
        this.ticket = null;
        this.c2sKey = null;
        this.s2cKey = null;
        this.expiresAt = 0;
        this.sendCounter = initialSendCounter();
        this.needTicketResume = false;
        this.handshaking = null;
        this.baseHost = baseHost.replace(/\/+$/, '');
    }
    get sessionHex() {
        return this.sessionId ? this.sessionId.toString('hex') : '';
    }
    get counter() {
        return this.sendCounter;
    }
    get expires() {
        return this.expiresAt;
    }
    hasValidSession() {
        return (this.boundHost === this.baseHost &&
            this.sessionId !== null &&
            this.c2sKey !== null &&
            this.s2cKey !== null &&
            Date.now() < this.expiresAt - 60000);
    }
    async ensureSession() {
        if (this.hasValidSession())
            return;
        if (!this.handshaking) {
            this.handshaking = this.doEnsure().finally(() => {
                this.handshaking = null;
            });
        }
        return this.handshaking;
    }
    async doEnsure() {
        if (this.hasValidSession())
            return;
        if (this.boundHost !== this.baseHost) {
            this.boundHost = this.baseHost;
            this.keyId = 0;
            this.serverPub = null;
            this.sessionId = null;
            this.ticket = null;
            this.c2sKey = null;
            this.s2cKey = null;
            this.expiresAt = 0;
        }
        if (!this.serverPub || this.keyId <= 0) {
            await this.fetchServerKeys();
            if (!this.serverPub || this.keyId <= 0)
                throw new Error('无法获取服务器公钥');
        }
        await this.doHandshake(this.serverPub, this.keyId);
    }
    clearSession() {
        this.sessionId = null;
        this.ticket = null;
        this.c2sKey = null;
        this.s2cKey = null;
        this.expiresAt = 0;
        this.needTicketResume = false;
    }
    markNeedsTicketResume() {
        if (this.ticket && this.ticket.length > 0)
            this.needTicketResume = true;
    }
    async fetchServerKeys() {
        const res = await fetch(`${this.baseHost}/v3/keys`, {
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok)
            throw new Error(`获取公钥失败 HTTP ${res.status}`);
        const body = (await res.json());
        this.applyServerKeys(this.baseHost, body.keys ?? []);
    }
    applyServerKeys(host, keys) {
        for (const k of keys) {
            if (!k || !k.public_hex || k.public_hex.length !== 64 || !(k.key_id > 0))
                continue;
            if (k.active || this.serverPub === null) {
                this.boundHost = host;
                this.keyId = k.key_id;
                this.serverPub = Buffer.from(k.public_hex, 'hex');
                if (k.active)
                    break;
            }
        }
    }
    async doHandshake(serverPub, keyId) {
        const hs = new ClientHandshake(serverPub);
        const msg1 = hs.writeMessage1(Buffer.from(JSON.stringify({ client: 'ocnext-android' }), 'utf8'));
        const frame = Buffer.concat([encodeHeader(PKT_HANDSHAKE_INIT, keyId, Buffer.alloc(16), 0n), msg1]);
        const res = await fetch(`${this.baseHost}/v3/rpc`, {
            method: 'POST',
            headers: { 'content-type': 'application/octet-stream' },
            body: frame,
            signal: AbortSignal.timeout(15000),
        });
        const buf = Buffer.from(await res.arrayBuffer());
        if (!res.ok)
            throw new Error(`握手 HTTP ${res.status}: ${buf.toString('utf8').slice(0, 120)}`);
        if (buf.length < 74)
            throw new Error('Noise 握手响应格式无效');
        if (buf[0] !== FRAME_VERSION || frameTypeOf(buf) !== PKT_HANDSHAKE_RESP)
            throw new Error('Noise 握手帧类型异常');
        const sid = Buffer.from(buf.subarray(2, 18));
        const result = hs.readMessage2(buf.subarray(HEADER_SIZE));
        const info = JSON.parse(result.payload.toString('utf8'));
        this.boundHost = this.baseHost;
        this.keyId = keyId;
        this.serverPub = serverPub;
        this.sessionId = sid;
        this.ticket = Buffer.from(info.ticket, 'base64');
        this.c2sKey = result.c2sKey;
        this.s2cKey = result.s2cKey;
        this.expiresAt = info.expires_at ?? Date.now() + 7 * 86400000;
        this.sendCounter = initialSendCounter();
        this.needTicketResume = false;
    }
    async encryptClientFrame(plain) {
        await this.ensureSession();
        if (!this.sessionId || !this.c2sKey)
            throw new Error('no active noise session');
        const counter = this.sendCounter + 1n;
        this.sendCounter = counter;
        const resume = this.needTicketResume && this.ticket !== null && this.ticket.length > 0;
        this.needTicketResume = false;
        if (resume) {
            const header = encodeHeader(PKT_TICKET_RESUME, this.keyId, this.sessionId, counter);
            const head = Buffer.alloc(28);
            header.copy(head, 0);
            head.writeUInt16BE(this.ticket.length, 26);
            const aad = Buffer.concat([head, this.ticket]);
            return Buffer.concat([aad, seal(this.c2sKey, noiseNonce(counter), plain, aad)]);
        }
        const header = encodeHeader(PKT_DATA, this.keyId, this.sessionId, counter);
        return Buffer.concat([header, seal(this.c2sKey, noiseNonce(counter), plain, header)]);
    }
    decryptServerFrame(frame) {
        if (frame.length < 42)
            throw new Error('server frame too short');
        if (frame[0] !== FRAME_VERSION || frameTypeOf(frame) !== PKT_DATA)
            throw new Error('unexpected server frame header');
        const sid = frame.subarray(2, 18);
        if (!this.sessionId || !this.s2cKey || !sid.equals(this.sessionId))
            throw new Error('session id mismatch');
        const header = frame.subarray(0, HEADER_SIZE);
        const counter = header.readBigUInt64BE(18);
        return open(this.s2cKey, noiseNonce(counter), frame.subarray(HEADER_SIZE), header);
    }
    exportState() {
        if (!this.sessionId || !this.c2sKey || !this.s2cKey)
            return null;
        return {
            host: this.boundHost,
            keyId: this.keyId,
            serverPub: this.serverPub?.toString('hex') ?? '',
            sessionId: this.sessionId.toString('hex'),
            ticket: this.ticket?.toString('base64') ?? '',
            c2sKey: this.c2sKey.toString('base64'),
            s2cKey: this.s2cKey.toString('base64'),
            expiresAt: this.expiresAt,
            sendCounter: this.sendCounter.toString(),
        };
    }
    restoreState(state) {
        if (state.host !== this.baseHost)
            return false;
        if (state.expiresAt - Date.now() < 60000)
            return false;
        this.boundHost = state.host;
        this.keyId = state.keyId;
        this.serverPub = Buffer.from(state.serverPub, 'hex');
        this.sessionId = Buffer.from(state.sessionId, 'hex');
        this.ticket = Buffer.from(state.ticket, 'base64');
        this.c2sKey = Buffer.from(state.c2sKey, 'base64');
        this.s2cKey = Buffer.from(state.s2cKey, 'base64');
        this.expiresAt = state.expiresAt;
        this.sendCounter = initialSendCounter();
        this.needTicketResume = this.ticket.length > 0;
        return this.hasValidSession();
    }
}
