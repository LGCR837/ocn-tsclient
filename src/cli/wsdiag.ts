import { OcNextClient } from '../client.ts';
import { requireCredentials } from './cred.ts';

const mode = process.argv[2] ?? 'dual';
const HOLD_MS = Number(process.env.HOLD_MS ?? 20000);

interface Probe {
  name: string;
  client: OcNextClient;
  ws: WebSocket;
  openedAt: number;
  helloSentAt: number;
  gotHelloOk: boolean;
  events: string[];
}

const probes: Probe[] = [];

async function open(name: string, opts: { token?: string; pts?: number } = {}): Promise<Probe> {
  const client = await OcNextClient.create({ statePath: '.ocnext-state.json' });
  if (!client.token) {
    const { user, pass } = requireCredentials();
    await client.login(user, pass);
  }
  await client.session.ensureSession();

  const ws = new WebSocket(client.baseUrl.replace(/^http/, 'ws') + '/v3/ws');
  ws.binaryType = 'arraybuffer';
  const p: Probe = { name, client, ws, openedAt: 0, helloSentAt: 0, gotHelloOk: false, events: [] };

  ws.addEventListener('open', () => {
    p.openedAt = Date.now();
    p.helloSentAt = Date.now();
    void (async () => {
      const frame = await client.session.encryptClientFrame(
        Buffer.from(
          JSON.stringify({
            type: 'hello',
            token: opts.token ?? client.token,
            pts: opts.pts ?? client.pts,
            foreground: true,
          }),
          'utf8',
        ),
      );
      ws.send(frame);
      p.events.push(`hello sent (pts=${opts.pts ?? client.pts})`);
    })();
  });
  ws.addEventListener('message', (ev: MessageEvent) => {
    void (async () => {
      try {
        const plain = client.session.decryptServerFrame(Buffer.from(ev.data as ArrayBuffer));
        const json = JSON.parse(plain.toString('utf8'));
        if (json.type === 'hello_ok') p.gotHelloOk = true;
        p.events.push(`msg ${JSON.stringify(json).slice(0, 120)}`);
      } catch (e) {
        p.events.push(`decrypt fail: ${(e as Error).message}`);
      }
    })();
  });
  ws.addEventListener('close', (ev: { code: number; reason: string }) => {
    p.events.push(`close code=${ev.code} reason=${ev.reason || '-'} after=${Date.now() - p.openedAt}ms`);
  });
  ws.addEventListener('error', () => p.events.push('error event'));
  probes.push(p);
  return p;
}

function report() {
  for (const p of probes) {
    const alive = p.ws.readyState === WebSocket.OPEN ? 'OPEN' : `state=${p.ws.readyState}`;
    console.log(`\n[${p.name}] ${alive} hello_ok=${p.gotHelloOk}`);
    for (const e of p.events) console.log('   ', e);
  }
}

if (mode === 'dual') {
  console.log('同一账号连续建立两条连接，间隔 2s');
  await open('A-first');
  await new Promise((r) => setTimeout(r, 2000));
  await open('B-second');
} else if (mode === 'badtoken') {
  await open('bad-token', { token: 'x'.repeat(40) });
} else if (mode === 'stalpts') {
  await open('stale-pts', { pts: 0 });
} else if (mode === 'single') {
  await open('single');
} else {
  console.error('用法: wsdiag.ts <single|dual|badtoken|stalpts>');
  process.exit(1);
}

setTimeout(() => {
  report();
  for (const p of probes) p.ws.close();
  process.exit(0);
}, HOLD_MS);
