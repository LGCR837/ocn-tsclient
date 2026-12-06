import fs from 'node:fs';
import { OcNextClient } from '../client.ts';
import { extractQuote, formatBody, parseForwardBundle } from '../models/text.ts';
import { forwardItemSummary } from '../models/text.ts';
import { requireCredentials } from './cred.ts';

const doUpload = process.argv.includes('--upload');
const c = await OcNextClient.create({ statePath: '.ocnext-state.json' });
if (!c.token) {
  const { user, pass } = requireCredentials();
  await c.login(user, pass);
}

const dialogs = await c.conversationList(0, 20);
console.log('[dialogs]', dialogs.length);
for (const d of dialogs) {
  console.log(`  chat=${d.chatId} ${d.chatType} title=${d.title} unread=${d.unread} top=${d.topSeq} avatar=${d.avatarUrl}`);
}

for (const d of dialogs) {
  const list = await c.messages(d.chatId, 0, 10, d.chatType);
  console.log(`\n[history] chat=${d.chatId} (${d.chatType}) ${list.length} 条`);
  for (const m of list) {
    const flag = m.recalled ? 'RECALL' : m.msgType;
    const body = formatBody(m.msgType, m.body).replace(/\n/g, ' / ').slice(0, 70);
    console.log(`  #${m.seq} ${m.fromName || m.fromUid} [${flag}] ${body}`);
    if (m.mediaUrl) console.log(`      media=${m.mediaUrl}${m.thumbUrl ? ` thumb=${m.thumbUrl}` : ''}`);
    if (m.durationMs) console.log(`      duration=${m.durationMs}ms`);
    const bundle = parseForwardBundle(m.body);
    if (bundle) {
      console.log(`      forward title=${bundle.title} items=${bundle.items.length}`);
      for (const it of bundle.items.slice(0, 3)) console.log(`        - ${forwardItemSummary(it)}`);
    }
    const q = extractQuote(m.body);
    if (q) console.log(`      quote=${q.fromName}: ${q.text.slice(0, 40)}`);
  }
}

const firstMedia = dialogs.find((d) => d.avatarMediaId > 0);
if (firstMedia) {
  const ref = `ocmedia://pub/${firstMedia.avatarMediaId}/orig`;
  const urls = await c.media.resolve(ref);
  console.log(`\n[media] ${ref}`);
  for (const u of urls) console.log('  ->', u.slice(0, 110));
}

if (doUpload) {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const r = await c.uploader.uploadBytes(png, {
    filename: 'ocnext-js-probe.png',
    mime: 'image/png',
    width: 1,
    height: 1,
    onProgress: (p) => process.stdout.write(`  upload ${p}%\r`),
  });
  console.log('\n[upload]', JSON.stringify(r));
  fs.writeFileSync('.last-upload.json', JSON.stringify(r, null, 2));
}
