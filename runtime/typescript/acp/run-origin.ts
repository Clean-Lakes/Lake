import { realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ExternalRun } from './types';

function isPathComponent(value: string) {
  return !!value && value !== '.' && value !== '..' && !/[\\/\0]/.test(value);
}

export function readCodexRunIndex(home: string, data: string, projectId: string, runs: ExternalRun[], includeRollout = false) {
  const verified = new Map<string, {cwd:string; rolloutPath?:string}>();
  const candidates = runs.filter(run => run.projectId === projectId && run.agent === 'codex' &&
    run.externalSessionId && isPathComponent(run.externalSessionId) && isPathComponent(run.contextId));
  if (!candidates.length || !isPathComponent(projectId)) return verified;

  let db: DatabaseSync | undefined;
  try {
    const file = join(realpathSync(home), 'external-agents', 'profiles', projectId, 'codex', 'state', 'state_5.sqlite');
    if (realpathSync(file) !== file) return verified;
    db = new DatabaseSync(file, { readOnly: true });
    const lookup = db.prepare(`SELECT ${includeRollout ? 'rollout_path' : '1'} FROM threads WHERE id = ? AND originator = 'lake' AND cwd = ?`);
    for (const run of candidates) {
      const cwd = resolve(data, 'external-agents', 'runs', run.contextId);
      const row = lookup.get(run.externalSessionId!, cwd);
      if (row) verified.set(run.id, {cwd, rolloutPath:typeof row.rollout_path==='string' ? row.rollout_path : undefined});
    }
  } catch {
    // The CLI index may be absent, unreadable, or from a different schema.
  } finally {
    db?.close();
  }
  return verified;
}

/** Older runs lack runtimeKind. The pinned CLI indexes the originating client and cwd by thread ID. */
export function resolveCodexRunOrigins(home: string, data: string, projectId: string, runs: ExternalRun[]): ExternalRun[] {
  const verified=readCodexRunIndex(home,data,projectId,runs.filter(run=>!run.runtimeKind));
  if(!verified.size)return runs;
  return runs.map(run => verified.has(run.id) ? { ...run, runtimeKind: 'codex-app-server' } : run);
}
