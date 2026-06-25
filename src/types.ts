/** Which side is the source of truth, or whether the sync is additive both ways. */
export type Direction = 'linear-to-gitlab' | 'gitlab-to-linear' | 'bidirectional';

/** How to resolve a label that exists on both sides with differing color/description. */
export type ConflictResolution = 'prefer-linear' | 'prefer-gitlab' | 'skip';

export interface SyncConfig {
  /** Source-of-truth direction. */
  direction: Direction;

  gitlab: {
    /** API base, e.g. https://gitlab.com */
    baseUrl: string;
    /** Group full path or numeric id, e.g. "palla-financial". */
    group: string;
    /** Include labels inherited from ancestor groups when reading (default false so we only manage this group's own labels). */
    includeAncestorGroups: boolean;
  };

  linear: {
    /**
     * Optional Linear team key (e.g. "ENG"). When set, syncs that team's labels
     * plus workspace-shared labels. When omitted, syncs workspace-shared labels only.
     */
    teamKey?: string;
  };

  /** Separator used to flatten Linear label groups into GitLab scoped labels. Default "::". */
  scopedSeparator: string;

  /** Match label names case-insensitively when deciding create vs update. Default true. */
  caseInsensitive: boolean;

  /** Sync the label color. Default true. */
  syncColor: boolean;
  /** Sync the label description. Default true. */
  syncDescription: boolean;

  /**
   * In one-way modes only: delete labels on the target that do not exist on the
   * source (true mirror). Ignored in bidirectional mode. Default false (safe).
   */
  deleteOrphans: boolean;

  /** Bidirectional mode only: how to resolve color/description conflicts. Default "prefer-linear". */
  conflictResolution: ConflictResolution;

  /** Only sync labels whose mapped name matches one of these patterns (supports `*`). Empty = all. */
  include: string[];
  /** Never sync labels whose mapped name matches one of these patterns (supports `*`). */
  exclude: string[];

  /** Plan only; make no changes. Overridable by --dry-run / --apply on the CLI. */
  dryRun: boolean;
}

/** A label normalized to a common shape so the two systems can be diffed. */
export interface CanonicalLabel {
  /** Display name. For scoped/grouped labels this is "Parent<sep>Child". */
  name: string;
  color?: string;
  description?: string;
}

export type Side = 'linear' | 'gitlab';
export type Op = 'create' | 'update' | 'delete';

export interface PlannedAction {
  side: Side;
  op: Op;
  /** Mapped label name the action targets. */
  name: string;
  /** Human-readable reason, shown in the plan output. */
  reason: string;
  /** Desired canonical state (for create/update). */
  desired?: CanonicalLabel;
}
