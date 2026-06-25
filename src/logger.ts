/* Tiny ANSI logger — no dependencies. Honors NO_COLOR. */

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;

const wrap = (code: number) => (s: string) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);

export const c = {
  dim: wrap(2),
  red: wrap(31),
  green: wrap(32),
  yellow: wrap(33),
  blue: wrap(34),
  cyan: wrap(36),
  bold: wrap(1),
};

export const log = {
  info: (msg: string) => console.log(msg),
  step: (msg: string) => console.log(c.cyan('› ') + msg),
  warn: (msg: string) => console.warn(c.yellow('! ') + msg),
  error: (msg: string) => console.error(c.red('✗ ') + msg),
  ok: (msg: string) => console.log(c.green('✓ ') + msg),
};
