import { cp } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
await cp(new URL('web/', root), new URL('dist/public/', root), { recursive: true });
await cp(new URL('src/recap/fonts/', root), new URL('dist/recap/fonts/', root), { recursive: true });
