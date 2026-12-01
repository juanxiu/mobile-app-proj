import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';

export async function loadReceiverTls(directory: string, host: string) {
  const [cert, key] = await Promise.all(
    ['server.pem', 'server-key.pem'].map(name => readFile(join(directory, name))),
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      throw new Error(`HTTPS 인증서 파일을 찾을 수 없습니다. README의 인증서 준비 절차를 확인하세요: ${error.path}`);
    }
    throw error;
  });
  const certificate = new X509Certificate(cert);
  const now = Date.now();
  if (now < certificate.validFromDate.getTime() || now >= certificate.validToDate.getTime()) {
    throw new Error('서버 인증서의 유효 기간을 확인하고 다시 발급하세요.');
  }
  const candidates = host === '0.0.0.0' || host === '::'
    ? [hostname(), ...Object.values(networkInterfaces()).flatMap(devices =>
      (devices ?? []).filter(device => device.family === 'IPv4' && !device.internal).map(device => device.address))]
    : [host];
  const addresses = [...new Set(candidates)].filter(address => isIP(address)
    ? certificate.checkIP(address)
    : certificate.checkHost(address, { subject: 'never' }));
  if (!addresses.length) {
    throw new Error('서버 인증서가 접속 주소와 일치하지 않습니다. 현재 Wi-Fi IP 또는 맥 호스트명으로 다시 발급하세요.');
  }
  return { cert, key, addresses };
}
