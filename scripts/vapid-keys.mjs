#!/usr/bin/env node
// 生成 Web Push VAPID 密钥对（P-256 / prime256v1），输出可直接写入 .env 的环境变量。
// 用法：pnpm vapid:generate
import { createECDH } from 'node:crypto';

const ecdh = createECDH('prime256v1');
ecdh.generateKeys();

const publicKey = ecdh.getPublicKey(null, 'uncompressed').toString('base64url');
const privateKey = ecdh.getPrivateKey().toString('base64url');

console.log('# 将以下两行写入 .env（不要提交到 Git）');
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log('VAPID_SUBJECT=mailto:you@example.com');
