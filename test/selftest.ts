import { hkdf2, open, seal, sha256, x25519, x25519Generate } from '../src/crypto/aead.ts';
import { ClientHandshake, PROTOCOL_NAME, noiseNonce } from '../src/crypto/noise.ts';
import {
  buildIdentity, isNumericUid, isSameUser, isUidCode, matchesIdentity, userTargetParam, IdentityIndex,
} from '../src/models/identity.ts';
import { parseHistory } from '../src/models/message.ts';
import { M, WRITE_METHODS } from '../src/api/methods.ts';
import { RpcClient } from '../src/api/rpc.ts';
import { NoiseSession } from '../src/api/session.ts';

const HASH = 32;

class ServerHandshake {
  private h: Buffer;
  private ck: Buffer;
  private key: Buffer | null = null;
  private nonce = 0n;
  readonly sPriv: Buffer;
  readonly sPub: Buffer;

  constructor(sPriv: Buffer, sPub: Buffer, prologue: Buffer) {
    this.sPriv = sPriv;
    this.sPub = sPub;
    const name = Buffer.from(PROTOCOL_NAME, 'utf8');
    this.h = name.length > HASH ? sha256(name) : Buffer.concat([name, Buffer.alloc(HASH - name.length)]);
    this.ck = Buffer.from(this.h);
    this.mixHash(prologue);
    this.mixHash(sPub);
  }

  readMessage1(msg: Buffer): { payload: Buffer; ePub: Buffer } {
    const ePub = msg.subarray(0, 32);
    this.mixHash(ePub);
    this.mixKey(x25519(this.sPriv, ePub));
    return { payload: this.decryptAndHash(msg.subarray(32)), ePub: Buffer.from(ePub) };
  }

  writeMessage2(ePub: Buffer, payload: Buffer): Buffer {
    const re = x25519Generate();
    this.mixHash(re.pub);
    this.mixKey(x25519(re.priv, ePub));
    return Buffer.concat([re.pub, this.encryptAndHash(payload)]);
  }

  split(): [Buffer, Buffer] {
    return hkdf2(this.ck, Buffer.alloc(0));
  }

  private mixHash(d: Buffer): void {
    this.h = sha256(Buffer.concat([this.h, d]));
  }
  private mixKey(dh: Buffer): void {
    const [ck, key] = hkdf2(this.ck, dh);
    this.ck = ck;
    this.key = key;
    this.nonce = 0n;
  }
  private encryptAndHash(p: Buffer): Buffer {
    const out = seal(this.key!, noiseNonce(this.nonce), p, this.h);
    this.nonce += 1n;
    this.mixHash(out);
    return out;
  }
  private decryptAndHash(s: Buffer): Buffer {
    const out = open(this.key!, noiseNonce(this.nonce), s, this.h);
    this.nonce += 1n;
    this.mixHash(s);
    return out;
  }
}

const prologue = Buffer.from('ocnext-v3', 'utf8');
const server = x25519Generate();
const sh = new ServerHandshake(server.priv, server.pub, prologue);
const ch = new ClientHandshake(server.pub, prologue);

const payload = Buffer.from(JSON.stringify({ client: 'ocnext-android' }), 'utf8');
const msg1 = ch.writeMessage1(payload);
const { payload: gotPayload, ePub } = sh.readMessage1(msg1);
if (!gotPayload.equals(payload)) throw new Error('msg1 payload mismatch');

const ticketPayload = Buffer.from(JSON.stringify({ ticket: Buffer.alloc(130, 7).toString('base64'), expires_at: 1 }), 'utf8');
const msg2 = sh.writeMessage2(ePub, ticketPayload);
const res = ch.readMessage2(msg2);
if (!res.payload.equals(ticketPayload)) throw new Error('msg2 payload mismatch');

const [sc2s, ss2c] = sh.split();
if (!sc2s.equals(res.c2sKey)) throw new Error('c2s key mismatch');
if (!ss2c.equals(res.s2cKey)) throw new Error('s2c key mismatch');

const sid = Buffer.alloc(16, 9);
const header = Buffer.alloc(26);
header[0] = 1;
header[1] = 0;
sid.copy(header, 2);
const counter = 123456789n;
header.writeBigUInt64BE(counter, 18);
const ct = seal(res.c2sKey, noiseNonce(counter), Buffer.from('{"calls":[]}'), header);
const back = open(sc2s, noiseNonce(counter), ct, header);
if (back.toString('utf8') !== '{"calls":[]}') throw new Error('data frame roundtrip mismatch');
if (noiseNonce(1n).toString('hex') !== '000000000100000000000000') throw new Error('noiseNonce must be little-endian LE64 at offset 4');

const me = buildIdentity({ user_id: 1001, uid_code: 'USR-A1B2C3', username: 'alice', nickname: '小爱' });
if (me.uid !== '1001' || me.ncuid !== 'USR-A1B2C3' || me.displayName !== '小爱') throw new Error('buildIdentity mismatch');
if (!isNumericUid('1001') || isNumericUid('0') || isNumericUid('USR-A1B2C3')) throw new Error('isNumericUid mismatch');
if (!isUidCode('USR-A1B2C3') || isUidCode('1001')) throw new Error('isUidCode mismatch');
if (!isSameUser(me, buildIdentity({ user_id: 1001 }))) throw new Error('isSameUser by uid failed');
if (!isSameUser(me, buildIdentity({ uid_code: 'USR-A1B2C3' }))) throw new Error('isSameUser by ncuid failed');
if (isSameUser(me, buildIdentity({ user_id: 9999 }))) throw new Error('isSameUser false positive');
if (!matchesIdentity(me, 'USR-A1B2C3') || !matchesIdentity(me, '1001')) throw new Error('matchesIdentity failed');
if (JSON.stringify(userTargetParam('1002')) !== '{"user_id":"1002"}') throw new Error('userTargetParam numeric failed');
if (JSON.stringify(userTargetParam('USR-XXYYZZ')) !== '{"uid_code":"USR-XXYYZZ"}') throw new Error('userTargetParam code failed');

const idx = new IdentityIndex();
idx.upsert({ user_id: 1001, uid_code: 'USR-A1B2C3' });
idx.upsert({ user_id: 1002, uid_code: 'USR-B2C3D4' });
if (idx.resolveUid('USR-B2C3D4') !== '1002') throw new Error('IdentityIndex reverse lookup failed');
if (idx.get('1002')?.ncuid !== 'USR-B2C3D4') throw new Error('IdentityIndex get by uid failed');
if (!idx.isMe('USR-A1B2C3', me)) throw new Error('IdentityIndex isMe failed');

const hist = parseHistory({
  messages: [
    { chat_id: 5, seq: 1, sender_id: 1002, type: 1, body: 'hi' },
    { chat_id: 5, seq: 2, sender_id: 3003, type: 1, body: 'me by code' },
  ],
  users: [
    { user_id: 1002, uid_code: 'USR-B2C3D4', nickname: 'bob' },
    { user_id: 3003, uid_code: 'USR-A1B2C3', nickname: '小爱' },
  ],
}, 'direct', '5', '1001', 'USR-A1B2C3');
if (hist[0]?.isMine || !hist[1]?.isMine) throw new Error('parseHistory dual-track isMine failed');

if (Object.keys(M).length !== 123) throw new Error(`method table must be 123, got ${Object.keys(M).length}`);
if (!WRITE_METHODS.has(M.courtVote) || !WRITE_METHODS.has(M.courtCreate)) throw new Error('court write methods must be gated');
if (WRITE_METHODS.has(M.courtCases) || WRITE_METHODS.has(M.courtDetail)) throw new Error('court read methods must stay open');
if ('reportClaim' in M || 'reportRelease' in M) throw new Error('retired report methods must be gone');
if (M.usersUpdateUid !== 'users.updateUid' || !WRITE_METHODS.has(M.usersUpdateUid)) throw new Error('users.updateUid must be gated');

async function tunnelTest(): Promise<void> {
  const check = (bad: boolean, msg: string): void => { if (bad) throw new Error(msg); };
  const client = new RpcClient(new NoiseSession('http://127.0.0.1:9'));
  const counter = { n: 0 };
  client.tunnel = {
    isActive: (h) => h === 'http://127.0.0.1:9',
    execute: async (calls) => {
      counter.n += 1;
      return { results: calls.map((c) => ({ id: c.id, ok: true, r: { via: 'ws' }, err: '' })) };
    },
  };
  const calls = [{ id: 1, m: 'users.me', p: {} }];

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('HTTP_BLOCKED');
  }) as typeof fetch;
  try {
    const fallback = await client.callBatch(calls, false);
    check(!fallback[0]?.ok || fallback[0].r.via !== 'ws', 'tunnel fallback failed');
    check(counter.n !== 1, 'tunnel fallback not used');

    const prefer = await client.callBatch(calls, false);
    check(prefer[0]?.r.via !== 'ws' || counter.n !== 2, 'tunnel prefer window failed');
  } finally {
    globalThis.fetch = realFetch;
  }

  const big = [{ id: 1, m: 'users.me', p: { blob: 'x'.repeat(262145) } }];
  globalThis.fetch = (async () => {
    throw new Error('HTTP_BLOCKED');
  }) as typeof fetch;
  try {
    let rejected = false;
    try {
      await client.callBatch(big, false);
    } catch {
      rejected = true;
    }
    check(!rejected || counter.n !== 2, 'oversized batch must not tunnel');
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log('  tunnel ok');
}
await tunnelTest();

console.log('selftest ok');
console.log('  identity ok');
console.log('  methods ok');
console.log('  c2s', res.c2sKey.toString('hex'));
console.log('  s2c', res.s2cKey.toString('hex'));
console.log('  h  ', res.handshakeHash.toString('hex'));
