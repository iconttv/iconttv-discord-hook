import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { promisify } from 'node:util';
import mongoose from 'mongoose';

const exec = promisify(execFile);
const uri = process.env.RECAP_TEST_MONGO_URI;
const root = path.resolve(__dirname, '../..');

test('both recap commands reject the removed image option before Mongo or provider access', async () => {
  const work = await mkdtemp(path.join(tmpdir(), 'recap-options-'));
  const env = { ...process.env, NODE_ENV: 'dev', MONGODB_HOST: '', MONGODB_PORT: '', MONGODB_DATABASE: '',
    LLM_OPENAI_BASEURL: '', LLM_OPENAI_API_KEY: '', LLM_OPENAI_MODELS: '' };
  try {
    for (const scope of ['Guild', 'Member']) {
      for (const args of [['--image'], ['--ai', '--image']]) {
        await assert.rejects(exec(process.execPath,
          ['--import', path.join(root, 'node_modules/tsx/dist/loader.mjs'), path.join(root, `src/scripts/recap/${scope.toLowerCase()}.ts`), '--year', '2025', ...args],
          { cwd: work, env, timeout: 15000 }), (error: { stdout: string; stderr: string; code: number }) => {
          assert.equal(error.code, 1);
          assert.match(error.stderr, /unknown option '--image'/);
          assert.doesNotMatch(error.stdout + error.stderr, /사전 점검|MongoDB 연결 중|MONGODB_HOST, MONGODB_PORT/);
          return true;
        });
      }
    }
    await assert.rejects(stat(path.join(work, 'output')), { code: 'ENOENT' });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('both recap commands gate Mongo on text preflight, pin the model, and skip providers for stats', { skip: !uri }, async () => {
  const dbName = `recap_test_${randomUUID()}`;
  const work = await mkdtemp(path.join(tmpdir(), 'recap-preflight-'));
  const mongo = await new mongoose.mongo.MongoClient(uri!).connect();
  const db = mongo.db(dbName);
  const calls: { endpoint: string | undefined; model: string; body: string }[] = [];
  let failure = false;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({ endpoint: req.url, model: JSON.parse(body).model, body });
    res.setHeader('content-type', 'application/json');
    const result = { persona: { description: '책을 읽는 사람이에요.' }, type: 'sparse', comment: '조용한 한 해였어요.' };
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: failure ? '{}' : JSON.stringify(result) } }] }));
  });
  try {
    const ready = Promise.withResolvers<void>();
    server.once('error', ready.reject);
    server.listen(0, '127.0.0.1', ready.resolve);
    await ready.promise;
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const base = `http://127.0.0.1:${addr.port}/v1`;
    const env = { ...process.env, MONGODB_HOST: new URL(uri!).hostname, MONGODB_PORT: new URL(uri!).port,
      MONGODB_DATABASE: dbName, MONGODB_USERNAME: '', MONGODB_PASSWORD: '', NODE_ENV: 'dev',
      LLM_OPENAI_BASEURL: base, LLM_OPENAI_API_KEY: 'local', LLM_OPENAI_MODELS: 'text-a,text-b',
      IMAGE_OPENAI_BASEURL: base, IMAGE_OPENAI_API_KEY: '', IMAGE_OPENAI_MODELS: '' };
    const run = (scope: string, ...args: string[]) => exec(process.execPath,
      ['--import', path.join(root, 'node_modules/tsx/dist/loader.mjs'), path.join(root, `src/scripts/recap/${scope.toLowerCase()}.ts`), '--year', '2025', ...args], { cwd: work, env, timeout: 15000 });
    await db.collection('discordMessages').insertOne({ guildId: 'g', channelId: 'c', senderId: 'm', messageId: '1', createdAt: new Date('2025-03-01'), message: 'PRIVATE_ARCHIVE_TEXT' });
    const invalidScopes = [{ guildId: '' }, { guildId: ' \t' }, { guildId: null }, {}];
    const createdAt = new Date('2025-03-01');
    await db.collection('discordMessages').insertMany(invalidScopes.map((scope, i) => ({
      ...scope, channelId: 'c', senderId: 'unscoped', messageId: `invalid-${i}`, createdAt,
    })));
    await db.collection('voiceStates').insertMany(invalidScopes.map(scope => ({
      ...scope, channelId: 'v', memberId: 'unscoped', streamType: 'streaming', isStreaming: false,
      streamingStartAt: createdAt, streamingEndAt: new Date(createdAt.getTime() + 60000),
    })));
    for (const scope of ['Guild', 'Member']) {
      const output = db.collection(`discordRecap${scope}`);
      calls.length = 0;
      const { stdout } = await run(scope, '--ai');
      assert.match(stdout, /사전 점검 통과: LLM[^\n]*\n[^\n]*MongoDB 연결 중/);
      assert.match(stdout, /대상 길드 1개\n/);
      assert.match(stdout, /길드 1\/1 집계 시작 \(ID g\)/);
      assert.deepEqual(calls.map(c => c.endpoint), ['/v1/chat/completions', '/v1/chat/completions']);
      assert.equal(calls[0].model, calls[1].model);
      assert.ok(!calls[0].body.includes('PRIVATE_ARCHIVE_TEXT'));
      const record = await output.findOne({ yyyy: 2025 });
      assert.equal(record?.analysis.model, calls[0].model);
      assert.deepEqual(record?.analysis.persona, { description: '책을 읽는 사람이에요.' });
      assert.ok(record && !Object.hasOwn(record, 'personaImage'));
      assert.equal(await output.countDocuments(), 1);
      await assert.rejects(stat(path.join(work, 'output/2025')), { code: 'ENOENT' });

      failure = true;
      calls.length = 0;
      let inputFile = '';
      await assert.rejects(run(scope, '--ai'), (error: { stdout: string; stderr: string; code: number }) => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, /사전 점검 실패/);
        const info = JSON.parse(error.stderr.split('Recap AI failure: ')[1].trim());
        inputFile = info.input_file;
        assert.ok(inputFile.startsWith('output/failed-requests/'));
        assert.doesNotMatch(error.stdout, /MongoDB 연결 중|임시 컬렉션 잠금/);
        return true;
      });
      const diagnostic = await readFile(path.join(work, inputFile), 'utf8');
      assert.equal((await stat(path.join(work, inputFile))).mode & 0o777, 0o600);
      const saved = JSON.parse(diagnostic);
      assert.equal(saved.input.model, calls[0].model);
      assert.deepEqual(saved.input.messages, JSON.parse(calls[0].body).messages);
      assert.doesNotMatch(diagnostic, /PRIVATE_ARCHIVE_TEXT|Authorization: Bearer|data:image\/webp;base64/);
      assert.deepEqual(calls.map(c => c.endpoint), ['/v1/chat/completions']);
      assert.deepEqual((await output.findOne({ yyyy: 2025 }))?.generatedAt, record?.generatedAt);

      failure = false;
      calls.length = 0;
      await run(scope);
      assert.equal(calls.length, 0);
      const stats = await output.findOne({ yyyy: 2025 });
      assert.equal(stats?.analysis, null);
      assert.equal(stats?.messages.total, 1);
      assert.ok(stats && !Object.hasOwn(stats, 'personaImage'));
      await assert.rejects(stat(path.join(work, 'output/2025')), { code: 'ENOENT' });
    }
  } finally {
    server.close();
    await rm(work, { recursive: true, force: true });
    try { await db.dropDatabase(); } finally { await mongo.close(); }
  }
});
