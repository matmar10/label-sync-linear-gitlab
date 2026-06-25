# label-sync

Keep **Linear issue labels** and **GitLab group labels** in sync, with configurable
direction / source-of-truth.

There is no off-the-shelf open-source tool for Linear↔GitLab label sync (only generic
automation platforms like n8n/Zapier/Unito), so this is a small, dependency-light CLI
purpose-built for our setup: Linear workspace ↔ the `palla-financial` GitLab group.

## What it does

- Reads labels from Linear (GraphQL API) and a GitLab **group** (REST API).
- Maps **Linear label groups → GitLab scoped labels**: a Linear group `Reliability Pillar`
  with child `Resilience` ↔ GitLab `Reliability Pillar::Resilience`. Top-level labels map
  1:1 by name.
- Syncs label **color** and **description** too (toggleable).
- Prints a **plan** of every create/update/delete, then applies it (or stops at `--dry-run`).

## Sync modes (`direction`)

| Mode | Behavior |
|------|----------|
| `linear-to-gitlab` *(default)* | Linear is canonical; GitLab mirrors it. |
| `gitlab-to-linear` | GitLab is canonical; Linear mirrors it. |
| `bidirectional` | Labels created on either side are created on the other. **Never deletes.** Color/description conflicts resolved by `conflictResolution`. |

`deleteOrphans` (one-way modes only) makes the target a true mirror by deleting labels the
source doesn't have. Off by default — turn it on with `--delete-orphans` once you trust the plan.

## Usage

```bash
npm install
npm run build

# Provide credentials via a .env file in this directory (auto-loaded):
#   LINEAR_API_KEY=lin_api_...   # Linear > Settings > Security & access > API
#   GITLAB_TOKEN=glpat-...       # GitLab token with `api` scope on the group
# ...or export them as real env vars (which take precedence over .env).

# Preview (no changes):
node dist/index.js --dry-run

# Apply:
node dist/index.js --apply
```

Credentials are read from the environment, falling back to a `.env` file if present
(default `./.env`, override with `--env-file <path>`). Real env vars win over `.env`,
so CI/CD variables override a committed-by-accident file. `.env` is gitignored.

Or run from source without building: `npm run dev -- --dry-run`.

### CLI options

```
-c, --config <path>     Config file (default ./label-sync.config.yaml)
    --direction <dir>   Override direction
    --dry-run           Plan only (default unless --apply)
    --apply             Apply changes
    --delete-orphans    Mirror deletions (one-way modes only)
    --no-delete         Force-disable deletions
```

CLI flags override the config file.

## Configuration

See [`label-sync.config.yaml`](./label-sync.config.yaml) — every option is documented inline.
Key fields: `direction`, `gitlab.group`, `linear.teamKey` (optional), `deleteOrphans`,
`conflictResolution`, and `include`/`exclude` name filters (support `*`).

By default only **workspace-shared** Linear labels are synced. Set `linear.teamKey` (e.g. `ENG`)
to also include a specific team's labels.

## Scheduled runs

[`.gitlab-ci.yml`](./.gitlab-ci.yml) provides a ready scheduled job:

1. Add masked CI/CD variables `LINEAR_API_KEY` and `GITLAB_TOKEN`.
2. Create a pipeline schedule (Build → Pipeline schedules).
3. It runs `--dry-run` by default; set the `APPLY=true` variable on the schedule once you've
   reviewed the planned changes.

## Notes & limits

- Group-level GitLab labels cascade to all projects in `palla-financial`; this tool does not
  manage project-level labels.
- Linear scoped names split on the **first** separator, matching GitLab's single-`::` scoped labels.
- New GitLab labels without a source color get a neutral default (`#a8a8a8`); GitLab requires a color.
- Each action is applied independently — one failure is logged and the rest continue.
