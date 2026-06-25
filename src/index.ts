#!/usr/bin/env node
import { loadConfig } from './config.js';
import { loadDotEnv } from './env.js';
import { log } from './logger.js';
import { runSync } from './sync.js';
import type { Direction } from './types.js';

const USAGE = `label-sync — sync Linear issue labels with GitLab group labels

Usage:
  label-sync [options]

Options:
  -c, --config <path>     Path to YAML config (default: ./label-sync.config.yaml)
      --env-file <path>   Path to a .env file to load (default: ./.env if present)
      --direction <dir>   Override direction: linear-to-gitlab | gitlab-to-linear | bidirectional
      --dry-run           Plan only; make no changes (default unless --apply)
      --apply             Apply changes (overrides config dryRun)
      --delete-orphans    Mirror deletions (one-way modes only)
      --no-delete         Disable deletions even if config enables them
  -h, --help              Show this help

Environment (read from process env, or a .env file if present):
  LINEAR_API_KEY          Linear personal API key  (required)
  GITLAB_TOKEN            GitLab token with 'api' scope (required)
`;

interface Cli {
  config: string;
  envFile: string;
  direction?: Direction;
  dryRun?: boolean;
  deleteOrphans?: boolean;
}

function parseArgs(argv: string[]): Cli {
  const cli: Cli = { config: 'label-sync.config.yaml', envFile: '.env' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '-h':
      case '--help':
        process.stdout.write(USAGE);
        process.exit(0);
        break;
      case '-c':
      case '--config':
        cli.config = argv[++i] ?? cli.config;
        break;
      case '--env-file':
        cli.envFile = argv[++i] ?? cli.envFile;
        break;
      case '--direction':
        cli.direction = argv[++i] as Direction;
        break;
      case '--dry-run':
        cli.dryRun = true;
        break;
      case '--apply':
        cli.dryRun = false;
        break;
      case '--delete-orphans':
        cli.deleteOrphans = true;
        break;
      case '--no-delete':
        cli.deleteOrphans = false;
        break;
      default:
        log.error(`Unknown argument: ${arg}\n`);
        process.stdout.write(USAGE);
        process.exit(2);
    }
  }
  return cli;
}

async function main(): Promise<void> {
  const cli = parseArgs(process.argv.slice(2));

  loadDotEnv(cli.envFile);

  const linearApiKey = process.env.LINEAR_API_KEY;
  const gitlabToken = process.env.GITLAB_TOKEN;
  if (!linearApiKey) throw new Error('LINEAR_API_KEY is not set');
  if (!gitlabToken) throw new Error('GITLAB_TOKEN is not set');

  const cfg = loadConfig(cli.config);
  if (cli.direction) cfg.direction = cli.direction;
  if (cli.dryRun !== undefined) cfg.dryRun = cli.dryRun;
  if (cli.deleteOrphans !== undefined) cfg.deleteOrphans = cli.deleteOrphans;

  const code = await runSync(cfg, linearApiKey, gitlabToken);
  process.exit(code);
}

main().catch((err: unknown) => {
  log.error((err as Error).message);
  process.exit(1);
});
