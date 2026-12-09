import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const version = readFileSync(resolve(root, 'VERSION'), 'utf8').trim();
const packageJSON = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error(`VERSION is not SemVer-like: ${version}`);
}
if (packageJSON.version !== version) {
  throw new Error(`package.json version ${packageJSON.version} does not match VERSION ${version}`);
}

console.log(`CutPilot version ${version}: package.json matches VERSION`);
