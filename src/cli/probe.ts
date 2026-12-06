import { OcNextClient } from '../client.ts';
import { requireCredentials } from './cred.ts';

const stage = process.argv[2] ?? 'handshake';
const STATE = process.env.OC_STATE ?? '.ocnext-state.json';

function brief(v: unknown, max = 600): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > max ? s.slice(0, max) + `…(+${s.length - max})` : s;
}

const client = await OcNextClient.create({ baseUrl: process.env.OC_BASE, statePath: STATE });
console.log('[config] base =', client.baseUrl);
const best = client.bestUpdate(true);
if (best) console.log('[config] dev_update =', best.versionName, best.versionCode);

if (!client.session.hasValidSession()) {
  await client.handshake();
  client.saveState();
  console.log('[noise] handshake done');
}
console.log('[noise] session =', client.session.sessionHex);
console.log('[noise] expires =', new Date(client.session.expires).toISOString());
console.log('[noise] next counter =', client.session.counter.toString());

if (stage === 'handshake') process.exit(0);

if (!client.token) {
  const { user, pass } = requireCredentials();
  await client.login(user, pass);
  console.log('[auth] login done');
}
console.log('[auth] token =', client.token.slice(0, 24) + '…');
console.log('[auth] pts =', client.pts);
console.log('[auth] user =', brief(client.user));

if (stage === 'login') process.exit(0);

const results = await client.batch([
  { m: 'users.me' },
  { m: 'sync.getState' },
  { m: 'dialogs.get', p: { since_ms: 0, limit: 20 } },
  { m: 'friends.list' },
  { m: 'titles.catalog' },
]);
for (const r of results) {
  console.log(`[rpc] id=${r.id} ok=${r.ok} err=${r.err || '-'} -> ${brief(r.r)}`);
}

if (stage === 'read') process.exit(0);

if (stage === 'ws') {
  const transport = await client.connectWs({
    onEvent: (ev) => console.log('[ws]', brief(ev, 400)),
    onOpen: () => console.log('[ws] open', client.baseUrl.replace(/^http/, 'ws') + '/v3/ws'),
    onClose: (code, reason) => console.log('[ws] close', code, reason),
    onError: (e) => console.log('[ws] error', e.message),
    autoReconnect: false,
  });
  await new Promise((r) => setTimeout(r, 8000));
  client.closeWs();
  process.exit(0);
}

process.exit(0);
