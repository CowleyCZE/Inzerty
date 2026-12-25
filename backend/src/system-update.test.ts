/**
 * Vzdálená aktualizace backendu (inzerty_system_update): mocky git/npm/
 * systemctl, žádné skutečné příkazy. Ověřuje dry-run preview, odmítnutí
 * při špinavém stromu a cizí větvi, ff-only selhání, npm install jen při
 * změně závislostí, plánování restartu a scope nástroje.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initDb } from './database.js';
import { closeDbConnections } from './database/connection.js';
import {
  previewSystemUpdate, runSystemUpdate, getVersionInfo,
  __setSystemUpdateDepsForTests, type CommandRunner,
} from './services/system-update.service.js';
import { writeTools, __resetRateLimitsForTests } from './mcp/write-tools.js';
import { toolsForScope } from './mcp/server.js';

const BEFORE = 'a'.repeat(40);
const AFTER = 'b'.repeat(40);

interface FakeState {
  branch: string;
  status: string;
  head: string;
  remote: string;
  changedFiles: string[];
  pullFails: boolean;
  pullHead?: string;
  calls: string[];
}

const makeRunner = (state: FakeState): CommandRunner => async (cmd, args) => {
  const key = `${cmd} ${args.join(' ')}`;
  state.calls.push(key);
  if (cmd === 'npm') return { stdout: 'ok', stderr: '' };
  if (cmd !== 'git') throw new Error(`neočekávaný příkaz ${key}`);
  const sub = args.join(' ');
  if (sub === 'rev-parse --abbrev-ref HEAD') return { stdout: `${state.branch}\n`, stderr: '' };
  if (sub === 'status --porcelain=v1') return { stdout: state.status, stderr: '' };
  if (sub === 'rev-parse HEAD') return { stdout: `${state.head}\n`, stderr: '' };
  if (sub === 'fetch --quiet origin main') return { stdout: '', stderr: '' };
  if (sub === 'rev-parse origin/main') return { stdout: `${state.remote}\n`, stderr: '' };
  if (sub === 'rev-list --count HEAD..origin/main') {
    return { stdout: state.head === state.remote ? '0\n' : '2\n', stderr: '' };
  }
  if (sub.startsWith('log --oneline')) return { stdout: 'bbbbbbb feat: novinka\naaaaaaa fix: oprava\n', stderr: '' };
  if (sub.startsWith('diff --name-only')) return { stdout: state.changedFiles.join('\n'), stderr: '' };
  if (sub === 'pull --ff-only origin main') {
    if (state.pullFails) {
      const e = new Error('pull failed') as Error & { stderr?: string };
      e.stderr = 'fatal: Not possible to fast-forward, aborting.';
      throw e;
    }
    state.head = state.pullHead ?? state.remote;
    return { stdout: 'Updating', stderr: '' };
  }
  throw new Error(`neočekávaný git příkaz ${key}`);
};

const baseState = (over: Partial<FakeState> = {}): FakeState => ({
  branch: 'main', status: '', head: BEFORE, remote: AFTER,
  changedFiles: ['backend/src/index.ts'], pullFails: false, calls: [], ...over,
});

describe('inzerty_system_update', () => {
  beforeAll(async () => {
    process.env.SQLITE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inzerty-update-')), 'test.db');
    await initDb();
  }, 60000);

  afterAll(async () => {
    __setSystemUpdateDepsForTests(null);
    await closeDbConnections();
  });

  afterEach(() => {
    __setSystemUpdateDepsForTests(null);
    __resetRateLimitsForTests();
  });

  it('nástroj je X: write scope ho vidí, read ne', () => {
    const tool = writeTools.find((t) => t.name === 'inzerty_system_update');
    expect(tool?.risk).toBe('X');
    expect(toolsForScope('write').map((t) => t.name)).toContain('inzerty_system_update');
    expect(toolsForScope('read').map((t) => t.name)).not.toContain('inzerty_system_update');
  });

  it('dry-run preview: commity, restart, bez npm při nezměněných závislostech', async () => {
    const state = baseState();
    __setSystemUpdateDepsForTests(makeRunner(state));
    const preview = await previewSystemUpdate();
    expect(preview.currentCommit).toBe(BEFORE);
    expect(preview.availableCommit).toBe(AFTER);
    expect(preview.newCommitsCount).toBe(2);
    expect(preview.newCommits).toHaveLength(2);
    expect(preview.backendDepsChanged).toBe(false);
    expect(preview.restartNeeded).toBe(true);
    expect(state.calls.some((c) => c.startsWith('git pull'))).toBe(false);
  });

  it('špinavý strom a cizí větev aktualizaci odmítnou', async () => {
    __setSystemUpdateDepsForTests(makeRunner(baseState({ status: ' M backend/src/index.ts\n' })));
    await expect(previewSystemUpdate()).rejects.toThrow(/lokální změny/);
    await expect(runSystemUpdate()).rejects.toThrow(/lokální změny/);
    __setSystemUpdateDepsForTests(makeRunner(baseState({ branch: 'feature' })));
    await expect(runSystemUpdate()).rejects.toThrow(/větvi/);
  });

  it('provedení: ff-only pull, restart naplánován, npm jen při změně závislostí', async () => {
    const state = baseState();
    let restarts = 0;
    __setSystemUpdateDepsForTests(makeRunner(state), async () => {
      restarts += 1;
      return { scheduled: true, detail: 'naplánováno' };
    });
    const result = await runSystemUpdate();
    expect(result).toMatchObject({
      beforeCommit: BEFORE, afterCommit: AFTER, updated: true,
      npmInstallRan: false, restartScheduled: true,
    });
    expect(restarts).toBe(1);
    expect(state.calls.some((c) => c.startsWith('npm'))).toBe(false);

    const state2 = baseState({ changedFiles: ['backend/package-lock.json'] });
    __setSystemUpdateDepsForTests(makeRunner(state2), async () => ({ scheduled: true, detail: 'ok' }));
    const result2 = await runSystemUpdate();
    expect(result2.npmInstallRan).toBe(true);
    expect(state2.calls.filter((c) => c.startsWith('npm install'))).toHaveLength(1);
  });

  it('aktuální verze: žádný restart ani npm', async () => {
    const state = baseState({ remote: BEFORE });
    let restarts = 0;
    __setSystemUpdateDepsForTests(makeRunner(state), async () => {
      restarts += 1;
      return { scheduled: true, detail: 'x' };
    });
    const result = await runSystemUpdate();
    expect(result.updated).toBe(false);
    expect(result.restartScheduled).toBe(false);
    expect(restarts).toBe(0);
  });

  it('ff-only selhání: jasná chyba, žádný restart', async () => {
    const state = baseState({ pullFails: true });
    let restarts = 0;
    __setSystemUpdateDepsForTests(makeRunner(state), async () => {
      restarts += 1;
      return { scheduled: true, detail: 'x' };
    });
    await expect(runSystemUpdate()).rejects.toThrow(/fast-forward|ff-only/);
    expect(restarts).toBe(0);
  });

  it('dvoufázově přes nástroj: dry_run token, confirm provede, token je jednorázový', async () => {
    const state = baseState();
    __setSystemUpdateDepsForTests(makeRunner(state), async () => ({ scheduled: true, detail: 'ok' }));
    const tool = writeTools.find((t) => t.name === 'inzerty_system_update')!;
    const dry = await tool.handler({}, { scope: 'write' }) as any;
    expect(dry.dryRun).toBe(true);
    expect(dry.newCommitsCount).toBe(2);
    expect(dry.confirm_token).toBeTruthy();
    expect(state.calls.some((c) => c.startsWith('git pull'))).toBe(false);
    await expect(tool.handler({ confirm_token: dry.confirm_token }, { scope: 'write' }))
      .rejects.toThrow(/Parametry se liší/);
    const done = await tool.handler(
      { confirm_token: dry.confirm_token, expectedCommit: dry.availableCommit }, { scope: 'write' },
    ) as any;
    expect(done.updated).toBe(true);
    expect(done.afterCommit).toBe(AFTER);
    await expect(tool.handler(
      { confirm_token: dry.confirm_token, expectedCommit: dry.availableCommit }, { scope: 'write' },
    )).rejects.toThrow(/už byl použit/);
    await expect(tool.handler({ confirm_token: 'neplatny' }, { scope: 'write' }))
      .rejects.toThrow(/Neplatný/);
  });

  it('neplatný hash commitu: preview i provedení odmítnou před pullem', async () => {
    const state = baseState({ remote: 'neplatny-hash' });
    __setSystemUpdateDepsForTests(makeRunner(state));
    await expect(previewSystemUpdate()).rejects.toThrow(/Neplatný hash commitu/);
    expect(state.calls.some((c) => c.startsWith('git pull'))).toBe(false);

    const state2 = baseState();
    __setSystemUpdateDepsForTests(makeRunner(state2));
    await expect(runSystemUpdate('xyz')).rejects.toThrow(/Neplatný hash commitu/);
    expect(state2.calls).toEqual([]);
  });

  it('neshoda hashe před pullem: nic se nestahuje ani nerestartuje', async () => {
    const state = baseState();
    let restarts = 0;
    __setSystemUpdateDepsForTests(makeRunner(state), async () => {
      restarts += 1;
      return { scheduled: true, detail: 'x' };
    });
    await expect(runSystemUpdate('c'.repeat(40))).rejects.toThrow(/Hash commitu se neshoduje/);
    expect(state.calls.some((c) => c.startsWith('git pull'))).toBe(false);
    expect(restarts).toBe(0);
  });

  it('neshoda hashe po pullu: bez npm installu a restartu', async () => {
    const state = baseState({
      pullHead: 'd'.repeat(40),
      changedFiles: ['backend/package-lock.json'],
    });
    let restarts = 0;
    __setSystemUpdateDepsForTests(makeRunner(state), async () => {
      restarts += 1;
      return { scheduled: true, detail: 'x' };
    });
    await expect(runSystemUpdate(AFTER)).rejects.toThrow(/po stažení se neshoduje/);
    expect(state.calls.some((c) => c.startsWith('npm'))).toBe(false);
    expect(restarts).toBe(0);
  });

  it('verze pro health: commit a větev z gitu', async () => {
    __setSystemUpdateDepsForTests(makeRunner(baseState()));
    const version = await getVersionInfo();
    expect(version.commit).toBe(BEFORE);
    expect(version.shortCommit).toBe(BEFORE.slice(0, 7));
    expect(version.branch).toBe('main');
  });
});
