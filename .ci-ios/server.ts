import { readFile, mkdir, copyFile, access } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { startReceiver } from '../src/receiver.ts';

const directory = '/tmp/ios-impact-clips';
await mkdir(directory, {recursive:true});
const receiver = await startReceiver({
  directory, port: 3030, host:'127.0.0.1',
  token: randomBytes(24).toString('hex'),
  tls: {cert: await readFile('/tmp/ios-impact-ca/server.pem'), key: await readFile('/tmp/ios-impact-ca/server-key.pem')},
  onPairRequest() { console.log('APP_PAIR_REQUEST'); setTimeout(() => { receiver.confirmPairing(true); console.log('APP_PAIR_APPROVED'); }, 400); },
});
for (;;) {
  try { await access('/tmp/ios-impact-publish'); break; } catch { await new Promise(res => setTimeout(res, 300)); }
}
const filename = 'impact-test-colors.mp4';
await copyFile('/tmp/ios-impact-colors.mp4', directory+'/'+filename);
receiver.publish(filename); console.log('TEST_CLIP_PUBLISHED');
