// Fetches the current Honeydew into .honeydew/ for the tests. HONEYDEW_DIR uses a local copy instead.
import { execFileSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TO = fileURLToPath(new URL('../.honeydew', import.meta.url));
const FROM = process.env.HONEYDEW_DIR;

rmSync(TO, { recursive: true, force: true });
if (FROM) for (const part of ['src', 'migrations']) cpSync(`${FROM}/${part}`, `${TO}/${part}`, { recursive: true });
else execFileSync('git', ['clone', '-q', '--depth', '1', 'https://github.com/alexjpaz-incubator/honeydew', TO], { stdio: 'inherit' });
