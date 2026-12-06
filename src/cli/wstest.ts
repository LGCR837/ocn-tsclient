import { WsTransport } from '../api/ws.ts';
import { OcNextClient } from '../client.ts';
import { requireCredentials } from './cred.ts';

const mode = process.argv[2] ?? 'backoff';
const HOLD_MS = Number(process.env.HOLD_MS ?? 18000);

const client = await OcNextClient.create({ statePath: '.ocnext-state.json' });
if (!client.token) {
  const { user, pass } = requireCredentials();
  await client.login(user, pass);
}
await client.session.ensureSession();

let badToken = true;
const t0 = Date.now();
let attempts = 0;
const closes: number[] = [];

const transport = new WsTransport(client.session, {
  token: () => (badToken ? 'x'.repeat(40) : client.token),
  pts: () => client.pts,
  autoReconnect: true,
  jitterMs: 0,
  helloTimeoutMs: 3000,
  onOpen: () => {
    attempts += 1;
    console.log(`t=${Date.now() - t0}ms attempt#${attempts} open sid=${client.session.sessionHex.slice(0, 8)}`);
  },
  onReady: (ev) => console.log(`t=${Date.now() - t0}ms ready pts=${ev.pts} state=${transport.state}`),
  onClose: (code, reason) => {
    closes.push(Date.now() - t0);
    console.log(`t=${Date.now() - t0}ms close code=${code} reason=${reason || '-'} state=${transport.state} lastError=${transport.lastErrorText}`);
  },
  onError: (e) => console.log(`t=${Date.now() - t0}ms error ${e.message}`),
});

transport.connect().catch((e) => console.log(`t=${Date.now() - t0}ms connect rejected: ${e.message}`));

if (mode === 'recover') {
  setTimeout(() => {
    badToken = false;
    console.log(`t=${Date.now() - t0}ms token 恢复，等待下一轮重连`);
  }, 8000);
}

setTimeout(() => {
  console.log('\n[summary] attempts=' + attempts + ' closes=' + JSON.stringify(closes));
  const gaps = closes.map((v, i) => (i === 0 ? v : v - closes[i - 1]));
  console.log('[summary] 间隔=' + JSON.stringify(gaps));
  transport.close();
  process.exit(0);
}, HOLD_MS);
