import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import type { ConflictResolution, Direction, SyncConfig } from './types.js';

const DIRECTIONS: Direction[] = ['linear-to-gitlab', 'gitlab-to-linear', 'bidirectional'];
const CONFLICTS: ConflictResolution[] = ['prefer-linear', 'prefer-gitlab', 'skip'];

const DEFAULTS: Omit<SyncConfig, 'gitlab'> & { gitlab: Partial<SyncConfig['gitlab']> } = {
  direction: 'linear-to-gitlab',
  gitlab: { baseUrl: 'https://gitlab.com', includeAncestorGroups: false },
  linear: {},
  scopedSeparator: '::',
  caseInsensitive: true,
  syncColor: true,
  syncDescription: true,
  deleteOrphans: false,
  conflictResolution: 'prefer-linear',
  include: [],
  exclude: [],
  dryRun: false,
};

function fail(msg: string): never {
  throw new Error(`Invalid config: ${msg}`);
}

/** Load YAML config, apply defaults, and validate required fields. */
export function loadConfig(path: string): SyncConfig {
  let raw: unknown;
  try {
    raw = parseYaml(readFileSync(path, 'utf8'));
  } catch (err) {
    fail(`could not read/parse ${path}: ${(err as Error).message}`);
  }
  if (typeof raw !== 'object' || raw === null) fail('top-level value must be a mapping');
  const r = raw as Record<string, any>;

  const cfg: SyncConfig = {
    direction: r.direction ?? DEFAULTS.direction,
    gitlab: {
      baseUrl: (r.gitlab?.baseUrl ?? DEFAULTS.gitlab.baseUrl!).replace(/\/+$/, ''),
      group: r.gitlab?.group,
      includeAncestorGroups: r.gitlab?.includeAncestorGroups ?? DEFAULTS.gitlab.includeAncestorGroups!,
    },
    linear: { teamKey: r.linear?.teamKey },
    scopedSeparator: r.scopedSeparator ?? DEFAULTS.scopedSeparator,
    caseInsensitive: r.caseInsensitive ?? DEFAULTS.caseInsensitive,
    syncColor: r.syncColor ?? DEFAULTS.syncColor,
    syncDescription: r.syncDescription ?? DEFAULTS.syncDescription,
    deleteOrphans: r.deleteOrphans ?? DEFAULTS.deleteOrphans,
    conflictResolution: r.conflictResolution ?? DEFAULTS.conflictResolution,
    include: r.include ?? DEFAULTS.include,
    exclude: r.exclude ?? DEFAULTS.exclude,
    dryRun: r.dryRun ?? DEFAULTS.dryRun,
  };

  if (!DIRECTIONS.includes(cfg.direction)) fail(`direction must be one of ${DIRECTIONS.join(', ')}`);
  if (!CONFLICTS.includes(cfg.conflictResolution))
    fail(`conflictResolution must be one of ${CONFLICTS.join(', ')}`);
  if (!cfg.gitlab.group) fail('gitlab.group is required (group full path or numeric id)');
  if (!cfg.scopedSeparator) fail('scopedSeparator must be non-empty');
  if (!Array.isArray(cfg.include) || !Array.isArray(cfg.exclude))
    fail('include/exclude must be lists');

  return cfg;
}
