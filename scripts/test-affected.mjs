// Gate unit tests, affected only; Prior-art: vitest --changed sees only the module graph -> this wrapper runs the full suite when config, lockfile, hooks, assets, specs or dist changed.
import { execFileSync, spawnSync } from 'node:child_process';

const base = process.env['TEST_BASE'] ?? 'origin/main';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).split('\n').filter(Boolean);
const changed = [...git('diff', '--name-only', base), ...git('ls-files', '--others', '--exclude-standard')];
const graphOnly = (f) => /^(src|web)\/.*\.(ts|tsx|css)$/.test(f) || /^test\/unit\/.*\.ts$/.test(f);
const full = changed.some((f) => !graphOnly(f)) || changed.length === 0;
const args = full ? ['run'] : ['run', '--changed', base, '--passWithNoTests'];
console.log(
  `vitest ${args.join(' ')}${full ? ` (full: ${changed.find((f) => !graphOnly(f)) ?? 'no diff to base'})` : ''}`,
);
process.exit(spawnSync('npx', ['vitest', ...args], { stdio: 'inherit', shell: true }).status ?? 1);
