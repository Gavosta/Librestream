import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();

function parseSemver(ver: string): [number, number, number] {
  const clean = ver.trim().replace(/^v/i, '').split('-')[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10));
  return [
    Number.isFinite(parts[0]) ? parts[0] : 1,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0,
  ];
}

function compareSemver(a: string, b: string): number {
  const [aMaj, aMin, aPat] = parseSemver(a);
  const [bMaj, bMin, bPat] = parseSemver(b);
  if (aMaj !== bMaj) return aMaj > bMaj ? 1 : -1;
  if (aMin !== bMin) return aMin > bMin ? 1 : -1;
  if (aPat !== bPat) return aPat > bPat ? 1 : -1;
  return 0;
}

function bumpSemver(base: string, mode: 'major' | 'minor' | 'patch'): string {
  const [maj, min, pat] = parseSemver(base);
  if (mode === 'major') return `${maj + 1}.0.0`;
  if (mode === 'minor') return `${maj}.${min + 1}.0`;
  return `${maj}.${min}.${pat + 1}`;
}

const args = process.argv.slice(2);
let setVersion = '';
let minVersion = '';
let bumpMode: 'major' | 'minor' | 'patch' = 'patch';

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--set' && args[i + 1]) {
    setVersion = args[++i].trim().replace(/^v/i, '');
  } else if (arg === '--min-version' && args[i + 1]) {
    minVersion = args[++i].trim().replace(/^v/i, '');
  } else if (arg === '--major') {
    bumpMode = 'major';
  } else if (arg === '--minor') {
    bumpMode = 'minor';
  } else if (arg === '--patch') {
    bumpMode = 'patch';
  }
}

const pkgPath = path.resolve(ROOT_DIR, 'package.json');
const pkgRaw = fs.readFileSync(pkgPath, 'utf8');
const pkg = JSON.parse(pkgRaw) as { version?: string };
const currentPkgVersion = (pkg.version || '1.1.0').trim();

let nextVersion: string;
if (setVersion) {
  if (!/^\d+\.\d+\.\d+$/.test(setVersion)) {
    console.error(`Invalid semver for --set: ${setVersion}`);
    process.exit(1);
  }
  nextVersion = setVersion;
} else {
  const highest =
    minVersion && /^\d+\.\d+\.\d+$/.test(minVersion) && compareSemver(minVersion, currentPkgVersion) > 0
      ? minVersion
      : currentPkgVersion;
  nextVersion = bumpSemver(highest, bumpMode);
}

// 1. Update package.json
const updatedPkgRaw = pkgRaw.replace(
  /("version"\s*:\s*")\d+\.\d+\.\d+(")/,
  `$1${nextVersion}$2`
);
fs.writeFileSync(pkgPath, updatedPkgRaw, 'utf8');

// 2. Update server/packages.ts
const packagesPath = path.resolve(ROOT_DIR, 'server', 'packages.ts');
if (fs.existsSync(packagesPath)) {
  const raw = fs.readFileSync(packagesPath, 'utf8');
  const updated = raw.replace(
    /(export const RELEASE_VERSION = ')\d+\.\d+\.\d+(';)/,
    `$1${nextVersion}$2`
  );
  fs.writeFileSync(packagesPath, updated, 'utf8');
}

// 3. Update UI fallback version strings
const uiFallbackFiles = [
  {
    file: path.resolve(ROOT_DIR, 'src', 'components', 'DownloadsView.tsx'),
    pattern: /(useState\(')\d+\.\d+\.\d+('\))/g,
  },
  {
    file: path.resolve(ROOT_DIR, 'src', 'components', 'TvReceiverScreen.tsx'),
    pattern: /(updateStatus\?\.currentVersion \|\| ')\d+\.\d+\.\d+(')/g,
  },
  {
    file: path.resolve(ROOT_DIR, 'src', 'components', 'UpdateModal.tsx'),
    pattern: /(currentVersion \|\| ')\d+\.\d+\.\d+(')/g,
  },
  {
    file: path.resolve(ROOT_DIR, 'src', 'App.tsx'),
    pattern: /(updateStatus\?\.currentVersion \|\| ')\d+\.\d+\.\d+(')/g,
  },
];

for (const entry of uiFallbackFiles) {
  if (!fs.existsSync(entry.file)) continue;
  const raw = fs.readFileSync(entry.file, 'utf8');
  const updated = raw.replace(entry.pattern, `$1${nextVersion}$2`);
  if (updated !== raw) {
    fs.writeFileSync(entry.file, updated, 'utf8');
  }
}

process.stdout.write(`${nextVersion}\n`);
