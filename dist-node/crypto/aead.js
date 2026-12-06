import crypto from 'node:crypto';
const TAG = 16;
const PUB_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const PRIV_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
export function seal(key, nonce, plain, aad) {
    const c = crypto.createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: TAG });
    c.setAAD(aad, { plaintextLength: plain.length });
    return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
}
export function open(key, nonce, sealed, aad) {
    if (sealed.length < TAG)
        throw new Error('aead: ciphertext too short');
    const ct = sealed.subarray(0, sealed.length - TAG);
    const d = crypto.createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: TAG });
    d.setAAD(aad, { plaintextLength: ct.length });
    d.setAuthTag(sealed.subarray(sealed.length - TAG));
    return Buffer.concat([d.update(ct), d.final()]);
}
export function sha256(data) {
    return crypto.createHash('sha256').update(data).digest();
}
export function hmacSha256(key, data) {
    return crypto.createHmac('sha256', key).update(data).digest();
}
export function hkdf2(ck, ikm) {
    const temp = hmacSha256(ck, ikm);
    const one = hmacSha256(temp, Buffer.from([1]));
    const two = hmacSha256(temp, Buffer.concat([one, Buffer.from([2])]));
    return [one, two];
}
export function x25519Generate() {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519');
    const priv = privateKey.export({ format: 'der', type: 'pkcs8' });
    const pub = publicKey.export({ format: 'der', type: 'spki' });
    return { priv: Buffer.from(priv.subarray(priv.length - 32)), pub: Buffer.from(pub.subarray(pub.length - 32)) };
}
export function x25519(privRaw, peerPubRaw) {
    const priv = crypto.createPrivateKey({ key: Buffer.concat([PRIV_PREFIX, privRaw]), format: 'der', type: 'pkcs8' });
    const pub = crypto.createPublicKey({ key: Buffer.concat([PUB_PREFIX, peerPubRaw]), format: 'der', type: 'spki' });
    return crypto.diffieHellman({ privateKey: priv, publicKey: pub });
}
