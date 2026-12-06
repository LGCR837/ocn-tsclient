import { hkdf2, open, seal, sha256, x25519, x25519Generate } from "./aead.js";
export const PROTOCOL_NAME = 'Noise_NK_25519_ChaChaPoly_SHA256';
export const DEFAULT_PROLOGUE = Buffer.from('ocnext-v3', 'utf8');
const HASH_LEN = 32;
export function noiseNonce(counter) {
    const n = Buffer.alloc(12);
    n.writeBigUInt64LE(BigInt.asUintN(64, counter), 4);
    return n;
}
export class ClientHandshake {
    constructor(serverPub, prologue = DEFAULT_PROLOGUE) {
        this.key = null;
        this.nonce = 0n;
        this.ePriv = null;
        if (serverPub.length !== 32)
            throw new Error('serverStaticPub must be 32 bytes');
        this.serverPub = Buffer.from(serverPub);
        const name = Buffer.from(PROTOCOL_NAME, 'utf8');
        this.h = name.length > HASH_LEN ? sha256(name) : Buffer.concat([name, Buffer.alloc(HASH_LEN - name.length)]);
        this.ck = Buffer.from(this.h);
        this.mixHash(prologue);
        this.mixHash(this.serverPub);
    }
    writeMessage1(payload) {
        const kp = x25519Generate();
        this.ePriv = kp.priv;
        this.mixHash(kp.pub);
        this.mixKey(x25519(kp.priv, this.serverPub));
        return Buffer.concat([kp.pub, this.encryptAndHash(payload)]);
    }
    readMessage2(msg) {
        if (msg.length < 48)
            throw new Error('invalid Noise NK message 2');
        if (!this.ePriv)
            throw new Error('writeMessage1 must run first');
        const re = msg.subarray(0, 32);
        this.mixHash(re);
        this.mixKey(x25519(this.ePriv, re));
        const payload = this.decryptAndHash(msg.subarray(32));
        const [c2sKey, s2cKey] = hkdf2(this.ck, Buffer.alloc(0));
        return { payload, c2sKey, s2cKey, handshakeHash: Buffer.from(this.h) };
    }
    mixHash(data) {
        this.h = sha256(Buffer.concat([this.h, data]));
    }
    mixKey(dh) {
        const [ck, key] = hkdf2(this.ck, dh);
        this.ck = ck;
        this.key = key;
        this.nonce = 0n;
    }
    encryptAndHash(plain) {
        let out;
        if (this.key === null)
            out = Buffer.from(plain);
        else {
            out = seal(this.key, noiseNonce(this.nonce), plain, this.h);
            this.nonce += 1n;
        }
        this.mixHash(out);
        return out;
    }
    decryptAndHash(sealed) {
        let out;
        if (this.key === null)
            out = Buffer.from(sealed);
        else {
            out = open(this.key, noiseNonce(this.nonce), sealed, this.h);
            this.nonce += 1n;
        }
        this.mixHash(sealed);
        return out;
    }
}
