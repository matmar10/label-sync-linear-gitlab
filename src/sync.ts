import { GitLabClient, type GitLabLabel } from './gitlab.js';
import { LinearClient, type LinearLabel } from './linear.js';
import { c, log } from './logger.js';
import type { CanonicalLabel, PlannedAction, SyncConfig } from './types.js';

const DEFAULT_COLOR = '#a8a8a8';

/* ------------------------------ name matching ------------------------------ */

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

function makeFilter(cfg: SyncConfig): (name: string) => boolean {
  const inc = cfg.include.map(globToRegExp);
  const exc = cfg.exclude.map(globToRegExp);
  return (name: string) => {
    if (exc.some((re) => re.test(name))) return false;
    if (inc.length > 0 && !inc.some((re) => re.test(name))) return false;
    return true;
  };
}

const normColor = (color?: string | null): string | undefined =>
  color ? (color.startsWith('#') ? color : `#${color}`).toLowerCase() : undefined;

/* ------------------------------ canonicalization ------------------------------ */

interface LinearEntry {
  canonical: CanonicalLabel;
  src: LinearLabel;
}

/** Flatten Linear labels (resolving groups into scoped names) into canonical form. */
function linearCanonical(
  labels: LinearLabel[],
  cfg: SyncConfig,
  teamId: string | undefined,
  filter: (name: string) => boolean,
): Map<string, LinearEntry> {
  const map = new Map<string, LinearEntry>();
  for (const label of labels) {
    if (label.isGroup) continue; // group labels are namespaces, not synced themselves
    // Scope: workspace-shared (team == null) always; team labels only when teamKey matches.
    const shared = label.team === null;
    const matchesTeam = teamId !== undefined && label.team?.id === teamId;
    if (!shared && !matchesTeam) continue;

    const name = label.parent ? `${label.parent.name}${cfg.scopedSeparator}${label.name}` : label.name;
    if (!filter(name)) continue;
    map.set(keyOf(name, cfg), {
      canonical: { name, color: label.color ?? undefined, description: label.description ?? undefined },
      src: label,
    });
  }
  return map;
}

interface GitLabEntry {
  canonical: CanonicalLabel;
  src: GitLabLabel;
}

function gitlabCanonical(
  labels: GitLabLabel[],
  cfg: SyncConfig,
  filter: (name: string) => boolean,
): Map<string, GitLabEntry> {
  const map = new Map<string, GitLabEntry>();
  for (const label of labels) {
    if (!filter(label.name)) continue;
    map.set(keyOf(label.name, cfg), {
      canonical: { name: label.name, color: label.color, description: label.description ?? undefined },
      src: label,
    });
  }
  return map;
}

const keyOf = (name: string, cfg: SyncConfig): string => (cfg.caseInsensitive ? name.toLowerCase() : name);

/** Returns the fields that differ between source (desired) and target (current). */
function diffFields(desired: CanonicalLabel, current: CanonicalLabel, cfg: SyncConfig): string[] {
  const diffs: string[] = [];
  if (cfg.syncColor && normColor(desired.color) && normColor(desired.color) !== normColor(current.color))
    diffs.push('color');
  if (cfg.syncDescription && (desired.description ?? '') !== (current.description ?? ''))
    diffs.push('description');
  return diffs;
}

/* ------------------------------ planning ------------------------------ */

export interface PlanInputs {
  linear: Map<string, LinearEntry>;
  gitlab: Map<string, GitLabEntry>;
  cfg: SyncConfig;
}

export function buildPlan({ linear, gitlab, cfg }: PlanInputs): PlannedAction[] {
  const actions: PlannedAction[] = [];

  const mirror = (
    source: Map<string, { canonical: CanonicalLabel }>,
    target: Map<string, { canonical: CanonicalLabel }>,
    targetSide: 'linear' | 'gitlab',
  ) => {
    for (const [key, { canonical }] of source) {
      const existing = target.get(key);
      if (!existing) {
        actions.push({ side: targetSide, op: 'create', name: canonical.name, reason: 'missing on target', desired: canonical });
      } else {
        const diffs = diffFields(canonical, existing.canonical, cfg);
        if (diffs.length)
          actions.push({ side: targetSide, op: 'update', name: existing.canonical.name, reason: `differs: ${diffs.join(', ')}`, desired: canonical });
      }
    }
    if (cfg.deleteOrphans) {
      for (const [key, { canonical }] of target) {
        if (!source.has(key))
          actions.push({ side: targetSide, op: 'delete', name: canonical.name, reason: 'orphan (not on source)' });
      }
    }
  };

  if (cfg.direction === 'linear-to-gitlab') {
    mirror(linear, gitlab, 'gitlab');
  } else if (cfg.direction === 'gitlab-to-linear') {
    mirror(gitlab, linear, 'linear');
  } else {
    // bidirectional, additive — never deletes.
    for (const [key, { canonical }] of linear) {
      if (!gitlab.has(key))
        actions.push({ side: 'gitlab', op: 'create', name: canonical.name, reason: 'only on Linear', desired: canonical });
    }
    for (const [key, { canonical }] of gitlab) {
      if (!linear.has(key))
        actions.push({ side: 'linear', op: 'create', name: canonical.name, reason: 'only on GitLab', desired: canonical });
    }
    for (const [key, l] of linear) {
      const g = gitlab.get(key);
      if (!g) continue;
      const diffs = diffFields(l.canonical, g.canonical, cfg);
      if (!diffs.length) continue;
      if (cfg.conflictResolution === 'prefer-linear')
        actions.push({ side: 'gitlab', op: 'update', name: g.canonical.name, reason: `conflict→Linear (${diffs.join(', ')})`, desired: l.canonical });
      else if (cfg.conflictResolution === 'prefer-gitlab')
        actions.push({ side: 'linear', op: 'update', name: l.canonical.name, reason: `conflict→GitLab (${diffs.join(', ')})`, desired: g.canonical });
    }
  }

  return actions;
}

/* ------------------------------ execution ------------------------------ */

export interface Executors {
  linearClient: LinearClient;
  gitlabClient: GitLabClient;
  linearEntries: Map<string, LinearEntry>;
  gitlabEntries: Map<string, GitLabEntry>;
  allLinearLabels: LinearLabel[];
  teamId?: string;
  cfg: SyncConfig;
}

export async function executePlan(actions: PlannedAction[], ex: Executors): Promise<void> {
  // Cache of Linear group label name(lower) -> id, for creating scoped children.
  const groupCache = new Map<string, string>();
  for (const l of ex.allLinearLabels) if (l.isGroup) groupCache.set(l.name.toLowerCase(), l.id);

  const ensureLinearGroup = async (name: string): Promise<string> => {
    const cached = groupCache.get(name.toLowerCase());
    if (cached) return cached;
    const created = await ex.linearClient.createLabel({ name, teamId: ex.teamId });
    groupCache.set(name.toLowerCase(), created.id);
    return created.id;
  };

  for (const a of actions) {
    try {
      if (a.side === 'gitlab') await execGitLab(a, ex);
      else await execLinear(a, ex, ensureLinearGroup);
      log.ok(`${a.side} ${a.op}: ${c.bold(a.name)} ${c.dim(`(${a.reason})`)}`);
    } catch (err) {
      log.error(`${a.side} ${a.op} "${a.name}" failed: ${(err as Error).message}`);
    }
  }
}

async function execGitLab(a: PlannedAction, ex: Executors): Promise<void> {
  const key = keyOf(a.name, ex.cfg);
  if (a.op === 'create') {
    await ex.gitlabClient.createLabel({
      name: a.desired!.name,
      color: normColor(a.desired!.color) ?? DEFAULT_COLOR,
      description: ex.cfg.syncDescription ? a.desired!.description : undefined,
    });
  } else if (a.op === 'update') {
    const id = ex.gitlabEntries.get(key)!.src.id;
    await ex.gitlabClient.updateLabel(id, {
      color: ex.cfg.syncColor ? normColor(a.desired!.color) : undefined,
      description: ex.cfg.syncDescription ? a.desired!.description : undefined,
    });
  } else {
    await ex.gitlabClient.deleteLabel(ex.gitlabEntries.get(key)!.src.id);
  }
}

async function execLinear(
  a: PlannedAction,
  ex: Executors,
  ensureGroup: (name: string) => Promise<string>,
): Promise<void> {
  const key = keyOf(a.name, ex.cfg);
  if (a.op === 'create') {
    const sep = ex.cfg.scopedSeparator;
    const idx = a.desired!.name.indexOf(sep);
    if (idx > 0) {
      const parentName = a.desired!.name.slice(0, idx);
      const childName = a.desired!.name.slice(idx + sep.length);
      const parentId = await ensureGroup(parentName);
      await ex.linearClient.createLabel({
        name: childName,
        color: ex.cfg.syncColor ? normColor(a.desired!.color) : undefined,
        description: ex.cfg.syncDescription ? a.desired!.description : undefined,
        parentId,
      });
    } else {
      await ex.linearClient.createLabel({
        name: a.desired!.name,
        color: ex.cfg.syncColor ? normColor(a.desired!.color) : undefined,
        description: ex.cfg.syncDescription ? a.desired!.description : undefined,
        teamId: ex.teamId,
      });
    }
  } else if (a.op === 'update') {
    const id = ex.linearEntries.get(key)!.src.id;
    await ex.linearClient.updateLabel(id, {
      color: ex.cfg.syncColor ? normColor(a.desired!.color) : undefined,
      description: ex.cfg.syncDescription ? a.desired!.description : undefined,
    });
  } else {
    await ex.linearClient.deleteLabel(ex.linearEntries.get(key)!.src.id);
  }
}

/* ------------------------------ orchestration ------------------------------ */

export async function runSync(cfg: SyncConfig, linearApiKey: string, gitlabToken: string): Promise<number> {
  const filter = makeFilter(cfg);
  const linearClient = new LinearClient(linearApiKey);
  const gitlabClient = new GitLabClient(cfg.gitlab.baseUrl, gitlabToken, cfg.gitlab.group);

  const teamId = cfg.linear.teamKey ? await linearClient.resolveTeamId(cfg.linear.teamKey) : undefined;

  log.step('Fetching labels from Linear and GitLab…');
  const [allLinearLabels, gitlabLabels] = await Promise.all([
    linearClient.listLabels(),
    gitlabClient.listLabels(cfg.gitlab.includeAncestorGroups),
  ]);

  const linearEntries = linearCanonical(allLinearLabels, cfg, teamId, filter);
  const gitlabEntries = gitlabCanonical(gitlabLabels, cfg, filter);
  log.info(
    c.dim(`  Linear: ${linearEntries.size} label(s) in scope · GitLab: ${gitlabEntries.size} label(s) in scope`),
  );

  const actions = buildPlan({ linear: linearEntries, gitlab: gitlabEntries, cfg });

  if (actions.length === 0) {
    log.ok('Already in sync — nothing to do.');
    return 0;
  }

  log.step(`Plan (${cfg.direction}): ${actions.length} action(s)`);
  for (const a of actions) {
    const tag =
      a.op === 'create' ? c.green('create') : a.op === 'update' ? c.yellow('update') : c.red('delete');
    console.log(`  ${tag} ${a.side.padEnd(6)} ${c.bold(a.name)} ${c.dim(`— ${a.reason}`)}`);
  }

  if (cfg.dryRun) {
    log.warn('Dry run — no changes applied. Re-run with --apply to execute.');
    return 0;
  }

  log.step('Applying…');
  await executePlan(actions, {
    linearClient,
    gitlabClient,
    linearEntries,
    gitlabEntries,
    allLinearLabels,
    teamId,
    cfg,
  });
  log.ok('Done.');
  return 0;
}
