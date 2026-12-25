/**
 * Vzdálená aktualizace backendu (git pull --ff-only + restart služby).
 *
 * Bezpečnostní omezení (záměrná, neměnit bez rozmyslu):
 * - Žádný parametr od volajícího: cesta repa se odvozuje z umístění
 *   backendu, větev je pevně `main`, příkazy běží přes execFile s pevnými
 *   argumenty (žádný shell, žádná interpolace vstupu).
 * - Aktualizace se odmítne při lokálních změnách (špinavý pracovní strom),
 *   nic se nepřepisuje ani nestashuje.
 * - Pull je jen fast-forward; divergovaná historie = chyba, ne merge.
 * - `npm install` v backendu jen když se změnil backend/package.json
 *   nebo backend/package-lock.json.
 * - Hash schváleného commitu z dry_run se ověří před pullem i po něm;
 *   při neshodě se neinstaluje ani nerestartuje (fail-closed).
 * - Restart jen systemd user služby `inzerty-backend`, naplánovaný přes
 *   systemd-run s prodlevou, aby MCP odpověď stihla odejít. Bez systemd
 *   se kód aktualizuje a vrátí se návod na ruční restart.
 */
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit } from './jobs.service.js';

export interface CommandResult { stdout: string; stderr: string; }
export type CommandRunner = (
  cmd: string,
  args: string[],
  opts: { cwd: string; timeoutMs: number },
) => Promise<CommandResult>;
export type RestartScheduler = () => Promise<{ scheduled: boolean; detail: string }>;

const SERVICE_NAME = 'inzerty-backend';
const BRANCH = 'main';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const repoRoot = path.resolve(backendDir, '..');

const defaultRunner: CommandRunner = (cmd, args, opts) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd: opts.cwd, timeout: opts.timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const e = err as Error & { stdout?: string; stderr?: string };
        e.stdout = String(stdout ?? '');
        e.stderr = String(stderr ?? '');
        reject(e);
      } else {
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      }
    });
  });

const defaultScheduler: RestartScheduler = async () => {
  // Ověř, že systemd user služba existuje; jinak návod na ruční restart.
  try {
    await defaultRunner('systemctl', ['--user', 'show', SERVICE_NAME, '-p', 'LoadState'], { cwd: repoRoot, timeoutMs: 10_000 });
  } catch {
    return {
      scheduled: false,
      detail: `Systemd user služba ${SERVICE_NAME} není dostupná. Kód je aktualizovaný, backend restartuj ručně (systemctl --user restart ${SERVICE_NAME}, nebo startovací skript).`,
    };
  }
  try {
    // systemd-run vytvoří nezávislý transient timer, přežije restart backendu.
    await defaultRunner(
      'systemd-run',
      ['--user', '--on-active=3s', '--unit', `${SERVICE_NAME}-update-restart`, 'systemctl', '--user', 'restart', SERVICE_NAME],
      { cwd: repoRoot, timeoutMs: 10_000 },
    );
    return { scheduled: true, detail: `Restart služby ${SERVICE_NAME} naplánován za 3 s přes systemd-run.` };
  } catch {
    // Záloha: odpojený proces, který restart zavolá po prodlevě.
    try {
      const child = spawn(
        'sh',
        ['-c', `sleep 3; systemctl --user restart ${SERVICE_NAME}`],
        { detached: true, stdio: 'ignore', cwd: repoRoot },
      );
      child.unref();
      return { scheduled: true, detail: `Restart služby ${SERVICE_NAME} naplánován za 3 s odpojeným procesem.` };
    } catch {
      return {
        scheduled: false,
        detail: `Restart se nepodařilo naplánovat. Kód je aktualizovaný, backend restartuj ručně: systemctl --user restart ${SERVICE_NAME}.`,
      };
    }
  }
};

let runnerOverride: CommandRunner | null = null;
let schedulerOverride: RestartScheduler | null = null;
/** Jen pro testy: mock git/npm/systemctl, žádné skutečné příkazy. */
export const __setSystemUpdateDepsForTests = (
  runner: CommandRunner | null,
  scheduler: RestartScheduler | null = null,
): void => {
  runnerOverride = runner;
  schedulerOverride = scheduler;
  versionCache = null;
};
const runner = (): CommandRunner => runnerOverride ?? defaultRunner;
const scheduler = (): RestartScheduler => schedulerOverride ?? defaultScheduler;

const git = async (args: string[], timeoutMs = 60_000): Promise<string> => {
  const { stdout } = await runner()('git', args, { cwd: repoRoot, timeoutMs });
  return stdout.trim();
};

export interface VersionInfo { commit: string | null; shortCommit: string | null; branch: string | null; }
let versionCache: Promise<VersionInfo> | null = null;
/** Commit běžícího kódu (pro health); null, když git není dostupný. */
export const getVersionInfo = (): Promise<VersionInfo> => {
  if (!versionCache) {
    versionCache = (async () => {
      try {
        const commit = await git(['rev-parse', 'HEAD'], 10_000);
        const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD'], 10_000).catch(() => null);
        return { commit, shortCommit: commit.slice(0, 7), branch };
      } catch {
        return { commit: null, shortCommit: null, branch: null };
      }
    })();
  }
  return versionCache;
};

const assertCleanMain = async (): Promise<{ commit: string }> => {
  const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch !== BRANCH) {
    throw new Error(`Aktualizace odmítnuta: repo je na větvi „${branch}“, ne „${BRANCH}“. Přepni větev ručně na notebooku.`);
  }
  const status = await git(['status', '--porcelain=v1']);
  if (status) {
    const files = status.split('\n').slice(0, 20).join('\n');
    throw new Error(
      'Aktualizace odmítnuta: pracovní strom má lokální změny, nic nepřepisuju. ' +
      `Vyřeš je ručně na notebooku (commit/stash/smazání) a zkus to znovu.\n${files}`,
    );
  }
  return { commit: await git(['rev-parse', 'HEAD']) };
};

/** Ověří tvar hashe commitu (SHA-1 40 hex, případně SHA-256 64 hex). */
export const assertCommitHash = (hash: string, label: string): string => {
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(hash)) {
    throw new Error(`Neplatný hash commitu (${label}): očekávám 40 hex znaků z dry_run aktualizace.`);
  }
  return hash;
};

const changedBackendDeps = (files: string[]): boolean =>
  files.some((f) => f === 'backend/package.json' || f === 'backend/package-lock.json');

export interface UpdatePreview {
  currentCommit: string;
  availableCommit: string;
  newCommitsCount: number;
  newCommits: string[];
  backendDepsChanged: boolean;
  restartNeeded: boolean;
  upToDate: boolean;
}

/** Dry-run: fetch + porovnání commitů, nic se nemění v pracovním stromu. */
export const previewSystemUpdate = async (): Promise<UpdatePreview> => {
  const { commit } = await assertCleanMain();
  try {
    await git(['fetch', '--quiet', 'origin', BRANCH], 120_000);
  } catch (err) {
    throw new Error(`Nepodařilo se stáhnout informace z GitHubu (git fetch): ${err instanceof Error ? err.message : String(err)}`);
  }
  assertCommitHash(commit, 'aktuální commit');
  const availableCommit = assertCommitHash(await git(['rev-parse', `origin/${BRANCH}`]), 'dostupný commit');
  const count = Number(await git(['rev-list', '--count', `HEAD..origin/${BRANCH}`])) || 0;
  const log = count > 0
    ? (await git(['log', '--oneline', '--max-count=20', `HEAD..origin/${BRANCH}`])).split('\n').filter(Boolean)
    : [];
  const files = count > 0
    ? (await git(['diff', '--name-only', `HEAD..origin/${BRANCH}`])).split('\n').filter(Boolean)
    : [];
  return {
    currentCommit: commit,
    availableCommit,
    newCommitsCount: count,
    newCommits: log,
    backendDepsChanged: changedBackendDeps(files),
    restartNeeded: count > 0,
    upToDate: count === 0,
  };
};

export interface UpdateResult {
  beforeCommit: string;
  afterCommit: string;
  updated: boolean;
  npmInstallRan: boolean;
  restartScheduled: boolean;
  restartDetail: string;
}

/** Provedení aktualizace: ff-only pull, případně npm install, restart služby. */
export const runSystemUpdate = async (expectedCommit?: string): Promise<UpdateResult> => {
  // Formát hashe ověř jako první krok, ještě před jakýmkoli gitem.
  const expected = expectedCommit === undefined
    ? undefined
    : assertCommitHash(expectedCommit, 'schválený commit');
  const { commit: beforeCommit } = await assertCleanMain();
  assertCommitHash(beforeCommit, 'aktuální commit');
  try {
    await git(['fetch', '--quiet', 'origin', BRANCH], 120_000);
  } catch (err) {
    throw new Error(`Nepodařilo se stáhnout informace z GitHubu (git fetch): ${err instanceof Error ? err.message : String(err)}`);
  }
  const remoteCommit = assertCommitHash(
    await git(['rev-parse', `origin/${BRANCH}`]), 'dostupný commit',
  );
  if (expected && remoteCommit !== expected) {
    throw new Error(
      `Hash commitu se neshoduje: schválený ${expected.slice(0, 7)}, ` +
      `ale origin/${BRANCH} je nyní ${remoteCommit.slice(0, 7)}. ` +
      'Nic jsem nestahoval ani nerestartoval; zopakuj dry_run aktualizace.',
    );
  }
  try {
    await git(['pull', '--ff-only', 'origin', BRANCH], 180_000);
  } catch (err) {
    const detail = (err as { stderr?: string })?.stderr?.trim() || (err instanceof Error ? err.message : String(err));
    throw new Error(
      'Aktualizace selhala při git pull --ff-only (historie možná divergovala, nebo není síť). ' +
      `Nic jsem nepřepisoval; vyřeš ručně na notebooku. Detail: ${detail.slice(0, 500)}`,
    );
  }
  const afterCommit = assertCommitHash(await git(['rev-parse', 'HEAD']), 'commit po aktualizaci');
  const expectedAfter = expected ?? remoteCommit;
  if (afterCommit !== expectedAfter) {
    throw new Error(
      `Hash commitu po stažení se neshoduje: očekávaný ${expectedAfter.slice(0, 7)}, ` +
      `stažený ${afterCommit.slice(0, 7)}. Kód je stažený, ale npm install ani restart ` +
      'neproběhly; zkontroluj repo ručně na notebooku.',
    );
  }
  if (afterCommit === beforeCommit) {
    const result: UpdateResult = {
      beforeCommit, afterCommit, updated: false, npmInstallRan: false,
      restartScheduled: false, restartDetail: 'Už je aktuální verze, restart není potřeba.',
    };
    void audit('system.update', { ...result }, 'mcp');
    return result;
  }
  const files = (await git(['diff', '--name-only', `${beforeCommit}..${afterCommit}`])).split('\n').filter(Boolean);
  let npmInstallRan = false;
  if (changedBackendDeps(files)) {
    try {
      await runner()('npm', ['install', '--no-audit', '--no-fund'], { cwd: backendDir, timeoutMs: 600_000 });
      npmInstallRan = true;
    } catch (err) {
      const detail = (err as { stderr?: string })?.stderr?.trim() || (err instanceof Error ? err.message : String(err));
      throw new Error(
        `Kód je stažený (${beforeCommit.slice(0, 7)} → ${afterCommit.slice(0, 7)}), ale npm install v backendu selhal, ` +
        `backend jsem nerestartoval. Spusť na notebooku: cd backend && npm install, pak restart služby. Detail: ${detail.slice(0, 500)}`,
      );
    }
  }
  const restart = await scheduler()();
  const result: UpdateResult = {
    beforeCommit, afterCommit, updated: true, npmInstallRan,
    restartScheduled: restart.scheduled, restartDetail: restart.detail,
  };
  void audit('system.update', { ...result }, 'mcp');
  return result;
};
