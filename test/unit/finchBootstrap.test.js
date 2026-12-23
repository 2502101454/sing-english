import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
const script = fileURLToPath(new URL('../../setup-finch.sh', import.meta.url));

async function fixture(t, overrides = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sing-finch-bootstrap-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const binaries = path.join(root, 'bin with spaces');
  await mkdir(binaries);
  await copyFile(script, path.join(root, 'setup-finch.sh'));
  const log = path.join(root, 'finch-calls.txt');
  const state = path.join(root, 'vm-state.txt');
  const env = {
    ...process.env,
    PATH: `${binaries}${path.delimiter}${process.env.PATH}`,
    SING_ENGLISH_FINCH_COMMAND: path.join(binaries, 'finch'),
    SING_ENGLISH_FINCH_WAIT_SECONDS: '1',
    FAKE_FINCH_CALLS: log,
    FAKE_FINCH_STATE: state,
    FAKE_FINCH_INITIAL_STATE: 'Running',
    ...overrides,
  };
  async function program(name, text) {
    const target = path.join(binaries, name);
    await writeFile(target, text);
    await chmod(target, 0o755);
  }
  await program('uname', '#!/bin/bash\nif [[ "$1" == -s ]]; then printf "%s\\n" "${FAKE_FINCH_OS:-Darwin}"; else printf "%s\\n" "${FAKE_FINCH_CPU:-arm64}"; fi\n');
  await program('sysctl', '#!/bin/bash\nprintf "%s\\n" "${FAKE_FINCH_APPLE_ARM:-1}"\n');
  await program('sleep', '#!/bin/bash\nexit 0\n');
  await program('finch', `#!/bin/bash
printf '%s\\n' "$*" >> "$FAKE_FINCH_CALLS"
case "$*" in
  --version) printf 'finch version v1.19.0\\n';;
  "vm status") if [[ -f "$FAKE_FINCH_STATE" ]]; then cat "$FAKE_FINCH_STATE"; else printf '%s\\n' "$FAKE_FINCH_INITIAL_STATE"; fi;;
  "vm init"|"vm start") [[ "\${FAKE_FINCH_VM_FAIL:-0}" != 1 ]] || exit 1; printf 'Running\\n' > "$FAKE_FINCH_STATE";;
  info) [[ "\${FAKE_FINCH_INFO_FAIL:-0}" != 1 ]] || exit 1;;
  "compose version") [[ "\${FAKE_FINCH_COMPOSE_FAIL:-0}" != 1 ]] || exit 1;;
  *) printf 'Unexpected Finch operation\\n' >&2; exit 1;;
esac
`);
  await program('brew', '#!/bin/bash\nprintf "brew should not run\\n" >> "$FAKE_FINCH_CALLS"\nexit 1\n');
  await writeFile(path.join(root, 'sing-english-finch.sh'), `#!/bin/bash
printf '%s\\n' "$@" > "$(dirname "\${BASH_SOURCE[0]}")/delegated-args.txt"
printf '%s\\n' "$SING_ENGLISH_FINCH_COMMAND" > "$(dirname "\${BASH_SOURCE[0]}")/delegated-client.txt"
`);
  const run = async (...args) => {
    try { return { code: 0, ...await execute('/bin/bash', [path.join(root, 'setup-finch.sh'), ...args], { env, timeout: 15000 }) }; }
    catch (error) { return { code: error.code, stdout: error.stdout, stderr: error.stderr }; }
  };
  const calls = async () => {
    try { return (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  };
  return { root, binaries, env, run, calls };
}

test('Finch bootstrap reuses the existing client and running VM without touching configuration or data', async t => {
  const env = await fixture(t);
  await writeFile(path.join(env.root, '.env'), 'OPENAI_API_KEY=fixture-only\n');
  await mkdir(path.join(env.root, 'data'));
  await writeFile(path.join(env.root, 'data', 'keep.txt'), 'Keep this data');
  const result = await env.run();
  assert.equal(result.code, 0, result.stderr);
  const calls = await env.calls();
  assert.ok(calls.includes('vm status'));
  assert.ok(!calls.includes('vm init') && !calls.includes('vm start'));
  assert.equal(await readFile(path.join(env.root, '.env'), 'utf8'), 'OPENAI_API_KEY=fixture-only\n');
  assert.equal(await readFile(path.join(env.root, 'data', 'keep.txt'), 'utf8'), 'Keep this data');
  assert.equal(await readFile(path.join(env.root, 'delegated-args.txt'), 'utf8'), 'setup\n');
  assert.equal((await readFile(path.join(env.root, 'delegated-client.txt'), 'utf8')).trim(), env.env.SING_ENGLISH_FINCH_COMMAND);
});

test('Finch bootstrap explicitly initializes missing VMs and starts stopped VMs', async t => {
  for (const [status, expected] of [['Nonexistent', 'vm init'], ['Stopped', 'vm start']]) {
    const env = await fixture(t, { FAKE_FINCH_INITIAL_STATE: status });
    const result = await env.run();
    assert.equal(result.code, 0, result.stderr);
    const calls = await env.calls();
    assert.ok(calls.includes(expected));
    assert.ok(calls.indexOf(expected) < calls.indexOf('info'));
    assert.ok(!calls.some(call => call.includes('remove') || call.includes('stop') || call.includes('settings')));
  }
});

test('Finch check mode never runs commands that auto-initialize a missing or stopped VM', async t => {
  for (const status of ['Nonexistent', 'Stopped']) {
    const env = await fixture(t, { FAKE_FINCH_INITIAL_STATE: status });
    const result = await env.run('--check');
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /no VM was initialized by this check/u);
    assert.deepEqual(await env.calls(), ['--version', 'vm status']);
    await assert.rejects(readFile(path.join(env.root, 'delegated-args.txt')), { code: 'ENOENT' });
  }
  const running = await fixture(t);
  assert.equal((await running.run('--check')).code, 0);
  assert.ok(!(await running.calls()).some(call => call === 'vm init' || call === 'vm start'));
  await assert.rejects(readFile(path.join(running.root, 'delegated-args.txt')), { code: 'ENOENT' });
});

test('Finch bootstrap passes explicit rebuild and rejects conflicting options without runtime changes', async t => {
  const env = await fixture(t);
  const result = await env.run('--rebuild');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await readFile(path.join(env.root, 'delegated-args.txt'), 'utf8'), 'setup\n--rebuild\n');
  const invalid = await fixture(t);
  assert.notEqual((await invalid.run('--check', '--rebuild')).code, 0);
  assert.deepEqual(await invalid.calls(), []);
});

test('Linux Finch setup reuses an installed native runtime and never issues VM commands', async t => {
  const env = await fixture(t, { FAKE_FINCH_OS: 'Linux', FAKE_FINCH_CPU: 'x86_64' });
  const result = await env.run();
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /linux \/ amd64/u);
  assert.ok(!(await env.calls()).some(call => call.startsWith('vm ')));
});

test('unavailable clients, unknown VM states, and missing Compose fail before initializing app data', async t => {
  for (const overrides of [
    { SING_ENGLISH_FINCH_COMMAND: '/missing/finch' },
    { FAKE_FINCH_INITIAL_STATE: 'Broken' },
    { FAKE_FINCH_COMPOSE_FAIL: '1' },
    { FAKE_FINCH_INFO_FAIL: '1' },
  ]) {
    const env = await fixture(t, overrides);
    const result = await env.run();
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /Finch setup failed/u);
    await assert.rejects(readFile(path.join(env.root, 'delegated-args.txt')), { code: 'ENOENT' });
    assert.ok(!(await env.calls()).some(call => call.includes('brew')));
  }
});

test('unsupported platforms and help never invoke a container runtime or an installer', async t => {
  const invalid = await fixture(t, { FAKE_FINCH_OS: 'MINGW64_NT' });
  assert.notEqual((await invalid.run()).code, 0);
  assert.deepEqual(await invalid.calls(), []);
  const help = await fixture(t);
  assert.equal((await help.run('--help')).code, 0);
  assert.deepEqual(await help.calls(), []);
});
