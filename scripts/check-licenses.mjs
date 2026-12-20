#!/usr/bin/env node
// 扫描已安装依赖的许可证字段，拒绝 GPL/AGPL/LGPL/SSPL/UNLICENSED/NOASSERTION 等不兼容或待人工复核许可。
// 复制进仓库的组件（如 shadcn/ui 风格组件）请同步维护 docs/licenses.md 中的来源清单。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const store = path.join(root, 'node_modules', '.pnpm');

const DISALLOWED = /(^|\b)(A?GPL|LGPL|SSPL|UNLICENSED|NOASSERTION|UNKNOWN)(\b|-)/i;

function normalizeLicense(pkg) {
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license && typeof pkg.license === 'object' && pkg.license.type) return pkg.license.type;
  if (Array.isArray(pkg.licenses) && pkg.licenses.length > 0) {
    return pkg.licenses.map((item) => item.type ?? 'UNKNOWN').join(' OR ');
  }
  return 'UNKNOWN';
}

if (!fs.existsSync(store)) {
  console.error('未找到 node_modules/.pnpm，请先运行 pnpm install。');
  process.exit(1);
}

const packages = new Map();
for (const dir of fs.readdirSync(store)) {
  const nodeModules = path.join(store, dir, 'node_modules');
  if (!fs.existsSync(nodeModules)) continue;
  for (const entry of fs.readdirSync(nodeModules)) {
    const candidates = entry.startsWith('@')
      ? fs
          .readdirSync(path.join(nodeModules, entry), { withFileTypes: true })
          .filter((child) => child.isDirectory())
          .map((child) => path.join(nodeModules, entry, child.name))
      : [path.join(nodeModules, entry)];
    for (const candidate of candidates) {
      const pkgPath = path.join(candidate, 'package.json');
      if (!fs.existsSync(pkgPath)) continue;
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (!pkg.name || !pkg.version) continue;
        packages.set(`${pkg.name}@${pkg.version}`, normalizeLicense(pkg));
      } catch {
        // 忽略无法解析的 package.json
      }
    }
  }
}

const byLicense = new Map();
const blocked = [];
for (const [id, license] of packages) {
  byLicense.set(license, (byLicense.get(license) ?? 0) + 1);
  if (DISALLOWED.test(license)) blocked.push({ id, license });
}

console.log(`已检查 ${packages.size} 个已安装包：`);
for (const [license, count] of [...byLicense.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(count).padStart(4)}  ${license}`);
}

if (blocked.length > 0) {
  console.error('\n发现需要人工复核或不兼容的许可证：');
  for (const item of blocked) console.error(`  - ${item.id}: ${item.license}`);
  process.exit(1);
}

console.log('\n许可证检查通过：未发现 GPL/AGPL/LGPL/SSPL/UNLICENSED/NOASSERTION 依赖。');
