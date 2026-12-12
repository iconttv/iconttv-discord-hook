import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { createWebServer } from '../../../src/web/app';
import { signRecapToken } from '../../../src/recap/token';
import { createRecapWeb } from '../../../src/recap/web';
import { noStorage } from './services';
import { execute, data } from '../../../src/service/commands/guildRecap';

const secret = 'guild-recap-isolated-signing-key';
const origin = 'https://guild.example';
const never = async () => assert.fail('unexpected access');

test('/recap-guild allows ordinary members and rejects DM use', async () => {
  assert.equal(data.name, 'recap-guild');
  assert.equal(data.toJSON().default_member_permissions, undefined);
  const replies: unknown[] = [];
  await execute({ guildId: null, reply: async (v: unknown) => replies.push(v), deferReply: never } as unknown as ChatInputCommandInteraction);
  assert.deepEqual(replies, [{ content: '서버에서만 실행할 수 있습니다.', flags: MessageFlags.Ephemeral }]);
});

test('guild and member tokens are isolated, including publish and expired links', async t => {
  const expires = Date.now() + 60000;
  const member = signRecapToken('111','222',2025,expires,secret);
  const guild = signRecapToken('111','222',2025,expires,secret,'guild-recap');
  const expired = signRecapToken('111','222',2025,Date.now()-1000,secret,'guild-recap');
  let reads = 0;
  const app = createWebServer({origin, assets:resolve('web'), findSession:never, search:never, getSettings:never, saveSettings:never, onError:assert.fail,
    recap: createRecapWeb(secret, {
      ...noStorage,
      readGuildRecap: async identity => {
        reads++; assert.deepEqual(identity,{guildId:'111',memberId:'222',year:2025}); return null;
      },
    }),
  });
  app.listen(0,'127.0.0.1'); await once(app,'listening');
  t.after(async () => { const closed = once(app, 'close'); app.closeAllConnections(); app.close(); await closed; });
  const addr=app.address(); assert.ok(addr && typeof addr !== 'string'); const base=`http://127.0.0.1:${addr.port}`;
  for(const [path,token,method,site,status] of [
    ['/api/guild-recap',member,'GET',origin,401], ['/api/guild-recap',expired,'GET',origin,401], ['/api/recap/me',guild,'GET',origin,401],
    ['/api/guild-recap/share',member,'POST',origin,401], ['/api/guild-recap/share',guild,'POST','https://thirdparty.example',403],
    ['/api/guild-recap?guildId=333',guild,'GET',origin,400], ['/api/guild-recap',guild,'GET',origin,404],
  ] as const){ const res=await fetch(base+path,{method,headers:{Authorization:`Bearer ${token}`,Origin:site}}); assert.equal(res.status,status); assert.equal(res.headers.get('cache-control'),'no-store'); }
  assert.equal(reads,1);
  const page=await fetch(base+'/guild-recap/'); assert.equal(page.status,200); const policy=page.headers.get('content-security-policy')!;
  assert.match(policy,/img-src 'self' https:\/\/cdn\.discordapp\.com;/); assert.match(policy,/script-src 'self';/);
});
