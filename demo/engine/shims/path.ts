/** Node's path, POSIX rules, as far as the panel uses it. Every path in the demo begins with `/`. */
export const sep = '/';
export const delimiter = ':';
export const isAbsolute = (p: string): boolean => p.startsWith('/');
export function normalize(p: string): string {
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..' && out.length > 0 && out.at(-1) !== '..') out.pop();
    else if (part !== '..' || !isAbsolute(p)) out.push(part);
  }
  return `${isAbsolute(p) ? '/' : ''}${out.join('/')}` || '.';
}
export const join = (...p: string[]): string => normalize(p.filter((x) => x !== '').join('/'));
export function resolve(...p: string[]): string {
  let out = '';
  for (const x of p.reverse()) {
    out = out === '' ? x : `${x}/${out}`;
    if (isAbsolute(x)) return normalize(out);
  }
  return normalize(`/${out}`);
}
export const dirname = (p: string): string => {
  const at = p.replace(/\/+$/, '').lastIndexOf('/');
  return at < 0 ? '.' : at === 0 ? '/' : p.slice(0, at);
};
export function basename(p: string, ext = ''): string {
  const b = p.replace(/\/+$/, '').split('/').at(-1) ?? '';
  return ext !== '' && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
}
export const extname = (p: string): string => /[^.](\.[^.]*)$/.exec(basename(p))?.[1] ?? '';
export function relative(from: string, to: string): string {
  const a = resolve(from).split('/').filter(Boolean);
  const b = resolve(to).split('/').filter(Boolean);
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => '..'), ...b.slice(same)].join('/');
}
const all = { sep, delimiter, isAbsolute, normalize, join, resolve, dirname, basename, extname, relative };
export const posix = all;
export default all;
