import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

const files = [
  'index.html',
  'app.js',
  'message-format.js',
  'message-images.js',
  'discord-links.js',
  'style.css',
  'favicon.svg',
];

export const createWebAssets = (directory: string, extraFiles: string[] = []) => {
  const sources = new Map([...files, ...extraFiles].map(file => [basename(file), resolve(directory, file)]));
  const load = async () => {
    const contents = new Map(
      await Promise.all(
        Array.from(sources, async ([file, source]) => [file, await readFile(source)] as const)
      )
    );
    const hash = createHash('sha256');
    for (const [file, content] of contents) hash.update(file).update(content);
    const version = hash.digest('hex').slice(0, 16);
    for (const [page, content] of contents) {
      if (!page.endsWith('.html')) continue;
      const html = content
        .toString('utf8')
        .replace(
          /((?:src|href)=["'])\/([^"'/]+)(["'])/g,
          (match, prefix: string, file: string, quote: string) =>
            !file.endsWith('.html') && contents.has(file)
              ? `${prefix}/assets/${version}/${file}${quote}`
              : match
        );
      contents.set(page, Buffer.from(html));
    }
    return { contents, version };
  };
  let pending: ReturnType<typeof load> | undefined;
  return async (path: string) => {
    const versioned = path.match(/^\/assets\/([a-f0-9]{16})\/([^/]+)$/);
    const file = ['/', '/search', '/settings'].includes(path)
      ? 'index.html'
      : (versioned?.[2] ?? path.slice(1));
    if (!sources.has(file)) return null;
    pending ??= load().catch(error => {
      pending = undefined;
      throw error;
    });
    const bundle = await pending;
    if (versioned && versioned[1] !== bundle.version) return null;
    const type = file.endsWith('.js')
      ? 'text/javascript'
      : file.endsWith('.css')
        ? 'text/css'
        : file.endsWith('.svg')
          ? 'image/svg+xml'
          : file.endsWith('.woff2') ? 'font/woff2' : file.endsWith('.txt') ? 'text/plain' : 'text/html';
    return {
      content: bundle.contents.get(file)!,
      type,
      version: bundle.version,
    };
  };
};
