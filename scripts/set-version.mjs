import fs from 'node:fs';
import path from 'node:path';

const pkgPath = path.join(process.cwd(), 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const rawInput = (process.argv[2] ?? '').trim().replace(/^v/i, '');

if (!rawInput) {
  console.log(pkg.version);
  process.exit(0);
}

const semverPattern = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
if (!semverPattern.test(rawInput)) {
  console.error(`Invalid semantic version "${rawInput}". Expected format like 1.0.1`);
  process.exit(1);
}

pkg.version = rawInput;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
console.log(rawInput);
