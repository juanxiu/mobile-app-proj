import { spawn } from 'node:child_process';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReceiverTls } from '../src/receiver-tls.ts';

// Give Expo only the public host/port that the Mac's certificate covers.
const tlsDirectory = process.env.IMPACT_TLS_DIR ?? join(homedir(), '.config/mobile-app-proj/tls');
const { addresses } = await loadReceiverTls(tlsDirectory, process.env.IMPACT_HOST ?? '0.0.0.0');
const host = addresses.find(address => isIP(address) === 4 && !address.startsWith('127.')) ?? addresses[0];
const port = process.env.IMPACT_PORT ?? '3000';
const mobile = fileURLToPath(new URL('../mobile/', import.meta.url));
const cli = join(mobile, 'node_modules/expo/bin/cli');
const child = spawn(process.execPath, [cli, 'start', '--go', '--lan'], {
  cwd: mobile, stdio: 'inherit', env: {
    ...process.env,
    EXPO_PUBLIC_RECEIVER_HOST: isIP(host) === 6 ? '[' + host + ']' : host,
    EXPO_PUBLIC_RECEIVER_PORT: port,
  },
});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal === 'SIGINT' ? 0 : 1); });
