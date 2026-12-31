import { randomBytes } from 'node:crypto';
import { extname } from 'node:path';

/** The same path with a few random characters in front of its ending: a name nobody was ever told. */
export function freshName(path: string): string {
  const end = extname(path);
  return `${path.slice(0, path.length - end.length)}-${randomBytes(5).toString('hex')}${end}`;
}
