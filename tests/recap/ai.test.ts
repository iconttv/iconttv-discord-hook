import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

// The provider is real SDK HTTP against localhost; subprocess isolation prevents
// dotenv, client singletons, and credentials from leaking between test files.
test('member and guild structured analysis validates output and computes topic shares locally', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'recap-ai-'));
  const requests: { model: string; response_format: { type: string; json_schema: { name: string; strict: boolean; schema: { required: string[]; properties: { persona: { additionalProperties: boolean; required: string[] } } } } }; messages: { content: string }[] }[] = [];
  const persona = {
    description: '게임의 퍼즐과 열쇠 조합을 차근차근 비교하며 해결 방법을 찾는 사람이에요.',
  };
  const guildPersona = {
    description: '게임 이야기를 함께 나누며 서로의 관심사에 귀 기울이는 공동체예요.',
  };
  const activity = { type: 'live_presence', comment: '카메라 참여 기록이 남은 한 해였어요. 기록된 대화는 적었어요.', persona };
  const invalidPersonas = [
    undefined, null, [], {}, { ...persona, extra: '불필요한 정보' },
    { ...persona, name: '불필요한 이름' }, { ...persona, description: '' },
    { ...persona, description: null }, { ...persona, description: 123 },
    { ...persona, description: '가'.repeat(241) },
    { ...persona, description: '하나\n둘\n셋' },
    { ...persona, description: 'only English' },
    { ...persona, description: '이름 https://private.invalid' },
    { ...persona, description: '참여자 <@123456789012345678>' },
    { ...persona, description: '참여자\t성향' },
    { ...persona, description: ' 성향' },
    { ...persona, visualPrompt: '불필요한 이미지 지시' },
  ];
  const labels = (count: number) => ({ labels: Array.from({ length: count }, (_, index) => ({ index, label: '게임' })) });
  const privateReply = 'NEVER_LOG_RESPONSE_CONTENT';
  const diagnosticCases = [
    { reason: 'non-stop finish reason', finish: 'length', message: { content: privateReply } },
    { reason: 'non-stop finish reason', finish: 'content_filter', message: { content: privateReply } },
    { reason: 'refusal', finish: 'stop', message: { content: privateReply, refusal: privateReply } },
    { reason: 'empty content', finish: 'stop', message: { content: '  ' } },
    { reason: 'no choices', finish: null, noChoices: true },
    { reason: 'missing message', finish: 'stop' },
    { reason: 'not valid JSON', finish: 'stop', message: { content: privateReply } },
    { reason: 'invalid activity shape', finish: 'stop', message: { content: JSON.stringify({ secret: privateReply }) } },
    { reason: 'outside the allowed taxonomy', finish: 'stop', message: { content: JSON.stringify({ ...activity, type: privateReply }) } },
    { reason: 'invalid Korean persona description', finish: 'stop', message: { content: JSON.stringify({ ...activity, persona: { ...persona, description: privateReply } }) } },
    { reason: '503', providerError: true, status: 503, finish: null },
    { reason: '400', providerError: true, status: 400, finish: null },
  ];
  const replies: unknown[] = [
    labels(2), activity,
    labels(8), labels(8), labels(1), { type: 'live_chronicle', comment: '화면 공유 기록이 두드러진 한 해였어요.', persona: guildPersona },
    { type: 'reactive_community', comment: '조용한 활동이에요.', persona },
    { labels: [] },
    { labels: [{ index: 0, label: '게임' }, { index: 0, label: '게임' }] },
    { type: 'sparse', comment: 'one line without Korean', persona },
    { type: 'sparse', comment: '하나\n둘\n셋', persona },
    '{bad json',
    { error: 'provider unavailable' },
    { type: 'sparse', comment: '기록이 적어 조심스럽게 돌아보는 한 해예요.', persona },
    ...invalidPersonas.flatMap(value => [
      { ...activity, persona: value },
      { type: 'live_chronicle', comment: '함께 남긴 한 해의 기록이에요.', persona: value },
    ]),
    ...diagnosticCases.map(diagnostic => ({ diagnostic })),
  ];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    requests.push(JSON.parse(body));
    let reply = replies.shift();
    if (reply === undefined) {
      const incoming = requests[requests.length - 1];
      const name = incoming.response_format.json_schema.name;
      const input = JSON.parse(incoming.messages[1].content);
      reply = name === 'recap_activity' ? activity : {
        labels: input.clusters.map((cluster: { excerpts?: { text: string }[]; partialLabels?: string[] }, index: number) => ({
          index,
          label: name === 'recap_topic_synthesis'
            ? cluster.partialLabels?.includes('오류부분') ? 'invalid English label' : '퍼즐'
            : cluster.excerpts?.some(excerpt => excerpt.text === '오류 표본') ? '오류부분' : '부분',
        })),
      };
    }
    response.setHeader('content-type', 'application/json');
    response.setHeader('x-request-id', 'req-recap-diagnostic');
    if (reply && typeof reply === 'object' && 'diagnostic' in reply) {
      const diagnostic = reply.diagnostic as typeof diagnosticCases[number];
      if (diagnostic.providerError) {
        response.writeHead(diagnostic.status ?? 503).end(JSON.stringify({ error: { message: privateReply, type: 'invalid_request_error', code: diagnostic.status === 400 ? 'invalid_json_schema' : 'unavailable' } }));
      } else {
        response.end(JSON.stringify({
          id: 'completion-recap-diagnostic', object: 'chat.completion', created: 0, model: 'test-model',
          choices: diagnostic.noChoices ? [] : [{ index: 0, finish_reason: diagnostic.finish, message: diagnostic.message }],
          usage: { prompt_tokens: 120, completion_tokens: 2048, total_tokens: 2168, completion_tokens_details: { reasoning_tokens: 2000 } },
        }));
      }
      return;
    }
    if (reply && typeof reply === 'object' && 'error' in reply) {
      response.writeHead(503).end(JSON.stringify(reply));
      return;
    }
    response.end(JSON.stringify({
      id: 'fake', object: 'chat.completion', created: 0, model: 'test-model',
      choices: [{ index: 0, finish_reason: 'stop', message: {
        role: 'assistant', content: typeof reply === 'string' ? reply : JSON.stringify(reply),
      } }],
    }));
  });
  const listening = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', listening.resolve);
  await listening.promise;
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const root = path.resolve(__dirname, '../..');
  const env = { ...process.env, NODE_ENV: 'dev' };
  for (const key of Object.keys(env)) {
    if (/OPENAI|OPENROUTER|NODE_OPTIONS/.test(key)) delete env[key];
  }
  const source = `
    const assert = require('node:assert/strict');
    const { config } = require(${JSON.stringify(path.join(root, 'src/config.ts'))});
    (async () => {
      // Importing the module must not require a configured provider.
      const ai = require(${JSON.stringify(path.join(root, 'src/scripts/recap/ai.ts'))});
      const { guildActivityTypes, memberActivityTypes } = require(${JSON.stringify(path.join(root, 'src/recap/model.ts'))});
      config.LLM_OPENAI_BASEURL = ${JSON.stringify(`http://127.0.0.1:${address.port}/v1`)};
      config.LLM_OPENAI_API_KEY = 'isolated-test-key';
      config.LLM_OPENAI_MODELS = 'test-model';
      const failureAt = (stage, reason) => error => {
        const details = JSON.parse(error.message.slice('Recap AI failure: '.length));
        assert.equal(details.stage, stage);
        assert.equal(details.model, 'test-model');
        assert.equal(details.provider, '127.0.0.1');
        assert.equal(details.request_id, 'req-recap-diagnostic');
        assert.equal(details.completion_id, 'fake');
        assert.equal(details.finish_reason, 'stop');
        assert.equal(details.choice_count, 1);
        assert.equal(details.refusal, false);
        assert.match(details.reason, reason);
        assert.doesNotMatch(error.message, /PRIVATE_|별똥별|오류 표본|isolated-test-key/);
        return true;
      };
      const metrics = {
        messageCount: 100, activeDays: 2, longestStreakDays: 1, attachmentCount: 0,
        reactionsReceived: 0, screenShareSessions: 0, screenShareDurationMs: 0,
        externalLinkMessages: 3, fileUploadMessages: 2, photoUploadMessages: 1,
        cameraSessions: 2, cameraDurationMs: 1000, nightMessageShare: null,
        favoriteChannelShare: null, secretName: 'NEVER_SEND_PRIVATE',
        userId: 'PRIVATE_USER_ID', guildId: 'PRIVATE_GUILD_ID',
        displayName: 'PRIVATE_DISPLAY_NAME', rawText: 'PRIVATE_RAW_TEXT',
        distinctiveWords: ['PRIVATE_DISTINCTIVE_WORD'], avatar: 'PRIVATE_AVATAR',
      };
      const cluster = (count, excerpts, model = 'embedding-a', dimension = 3) => ({count, channelId:'PRIVATE_CHANNEL_ID',messageId:'PRIVATE_MESSAGE_ID_'+count,excerpts: excerpts.map(value => typeof value === 'string' ? {text:value,before:[],after:[]} : value), model, dimension});
      const clusters = [cluster(2, [{text:'별똥별 길드전에서 보라색 열쇠를 모았다', before:['이전 열쇠를 찾았다'], after:['다음 퍼즐도 풀었다'], senderId:'PRIVATE_SENDER_ID', channelId:'PRIVATE_CHANNEL_ID', messageId:'PRIVATE_MESSAGE_ID', at:1234567890, vector:[12345], metadata:'PRIVATE_METADATA'}]), cluster(3, ['길드전 열쇠 조합을 바꿔봤다']), cluster(5, [])];
      const member = await ai.generateMemberAnalysis(metrics, clusters, ['퍼즐', 'speedrun']);
      assert.equal(member.type, 'live_presence');
      assert.equal(member.model, 'test-model');
      assert.deepEqual(member.topics, [
        {label:'게임', count:5, share:50, model:'embedding-a', dimension:3,channelId:'PRIVATE_CHANNEL_ID',messageId:'PRIVATE_MESSAGE_ID_2'},
        {label:'기타', count:5, share:50, model:'embedding-a', dimension:3,channelId:'PRIVATE_CHANNEL_ID',messageId:'PRIVATE_MESSAGE_ID_5'},
      ]);
      assert.deepEqual(member.persona, ${JSON.stringify(persona)});
      const guildMetrics = {...metrics, activeAuthors: 7, peakConcurrentStreams: 2, peakDayAuthors: 5, peakDayMessages: 40};
      const guild = await ai.generateGuildAnalysis(guildMetrics,
        Array.from({length:17}, (_,i) => cluster(1,['게임'], i === 16 ? 'embedding-b' : 'embedding-a')));
      assert.equal(guild.type, 'live_chronicle');
      assert.equal(guild.topics.length, 2);
      assert.equal(guild.topics[0].count, 16);
      assert.equal(guild.topics[0].share, 16 / 17 * 100);
      assert.deepEqual(guild.persona, ${JSON.stringify(guildPersona)});
      assert.equal(guild.topics[1].count, 1);
      await assert.rejects(ai.generateMemberAnalysis(metrics, []), /outside.*taxonomy/);
      await assert.rejects(ai.generateMemberAnalysis(metrics, [cluster(1,['게임'])]), failureAt('recap_topics', /missing cluster label/));
      await assert.rejects(ai.generateMemberAnalysis(metrics, [cluster(1,['게임']), cluster(1,['컴퓨터'])]), failureAt('recap_topics', /duplicate cluster label/));
      await assert.rejects(ai.generateMemberAnalysis(metrics, []), /invalid Korean comment/);
      await assert.rejects(ai.generateGuildAnalysis(guildMetrics, []), /invalid Korean comment/);
      await assert.rejects(ai.generateMemberAnalysis(metrics, []), /not valid JSON/);
      await assert.rejects(ai.generateMemberAnalysis(metrics, []), /503/);
      const empty = await ai.generateMemberAnalysis(metrics, []);
      assert.deepEqual(empty.topics, []);
      assert.deepEqual(empty.persona, ${JSON.stringify(persona)});
      for (const excluded of ['reactive_community','focused_community','balanced_community','camera_only','camera_gathering','screen_sharing_hub']) {
        assert.equal(Object.hasOwn(guildActivityTypes, excluded), false);
      }
      assert.equal(Object.hasOwn(memberActivityTypes, 'camera_only'), false);
      assert.equal(Object.hasOwn(memberActivityTypes, 'screen_sharer'), false);
      for (let i = 0; i < ${invalidPersonas.length}; i++) {
        await assert.rejects(ai.generateMemberAnalysis(metrics, []), /persona|activity shape/);
        await assert.rejects(ai.generateGuildAnalysis(guildMetrics, []), /persona|activity shape/);
      }
      const diagnosticCases = ${JSON.stringify(diagnosticCases)};
      for (const diagnostic of diagnosticCases) {
        await assert.rejects(ai.generateMemberAnalysis(metrics, [], ['NEVER_LOG_INPUT_CONTENT']), error => {
          assert.doesNotMatch(error.message, /NEVER_LOG|isolated-test-key/);
          const details = JSON.parse(error.message.slice('Recap AI failure: '.length));
          const fs = require('node:fs');
          const saved = fs.readFileSync(details.input_file, 'utf8');
          const request = JSON.parse(saved).input;
          assert.ok(JSON.parse(request.messages[1].content).distinctiveWords.includes('NEVER_LOG_INPUT_CONTENT'));
          assert.equal(request.response_format.json_schema.name, 'recap_activity');
          const artifact = JSON.parse(saved);
          if (diagnostic.message) assert.deepEqual(artifact.response, diagnostic.message);
          if (diagnostic.providerError) assert.match(artifact.provider_message, /NEVER_LOG_RESPONSE_CONTENT/);
          assert.doesNotMatch(saved, /isolated-test-key/);
          assert.equal(details.stage, 'recap_activity');
          assert.equal(details.model, 'test-model');
          assert.equal(details.provider, '127.0.0.1');
          assert.equal(details.max_completion_tokens, 4096);
          assert.ok(details.input_chars > 0);
          assert.ok(details.system_chars > 0);
          assert.ok(details.reason.includes(diagnostic.reason), details.reason);
          assert.equal(details.request_id, 'req-recap-diagnostic');
          if (diagnostic.providerError) {
            assert.equal(details.status, diagnostic.status);
          } else {
            assert.equal(details.completion_id, 'completion-recap-diagnostic');
            assert.equal(details.choice_count, diagnostic.noChoices ? 0 : 1);
            assert.equal(details.finish_reason, diagnostic.finish);
            assert.equal(details.refusal, Boolean(diagnostic.message?.refusal));
            assert.equal(details.prompt_tokens, 120);
            assert.equal(details.completion_tokens, 2048);
            assert.equal(details.total_tokens, 2168);
            assert.equal(details.reasoning_tokens, 2000);
          }
          return true;
        });
      }
      assert.equal(Object.hasOwn(guildActivityTypes, 'photo_album'), true);
      assert.equal(Object.hasOwn(guildActivityTypes, 'resource_library'), true);
      assert.equal(Object.hasOwn(guildActivityTypes, 'gathering_day'), true);
      assert.equal(Object.hasOwn(guildActivityTypes, 'varied_year'), true);
      await assert.rejects(ai.generateMemberAnalysis({...metrics,nightMessageShare:2}, []), /invalid aggregate/);
      await assert.rejects(ai.generateMemberAnalysis(metrics, [cluster(1,['https://private.invalid'])]), /invalid topic excerpt/);
      await assert.rejects(ai.generateMemberAnalysis(metrics, [cluster(1,[{text:'게임',before:['https://private.invalid'],after:[]}])]), /invalid topic excerpt/);
      const neighbor = (side, index) => side + index + ' 맥락 ' + '가'.repeat(290);
      const overflow = await ai.generateMemberAnalysis(metrics, [
        cluster(7, Array.from({length:12}, (_, anchor) => ({
          text:'다중 표본 ' + anchor, before:Array.from({length:10}, (_,i) => neighbor('앞' + anchor + '-',i)), after:[],
        }))),
        cluster(3, [{text:'단일 대형 표본', before:Array.from({length:100}, (_,i) => neighbor('이전',i)), after:Array.from({length:100}, (_,i) => neighbor('이후',i))}]),
        cluster(2, []),
      ]);
      assert.deepEqual(overflow.topics, [
        {label:'퍼즐',count:10,share:10 / 12 * 100,model:'embedding-a',dimension:3,channelId:'PRIVATE_CHANNEL_ID',messageId:'PRIVATE_MESSAGE_ID_7'},
        {label:'기타',count:2,share:2 / 12 * 100,model:'embedding-a',dimension:3,channelId:'PRIVATE_CHANNEL_ID',messageId:'PRIVATE_MESSAGE_ID_2'},
      ]);
      await assert.rejects(ai.generateMemberAnalysis(metrics, [cluster(1, [{
        text:'오류 표본', before:Array.from({length:100}, (_,i) => neighbor('오류',i)), after:[],
      }])]), failureAt('recap_topic_synthesis', /invalid Korean topic label/));
      await assert.rejects(ai.generateMemberAnalysis(metrics, [], ['가'.repeat(16_000)]), /user payload exceeds budget/);
      const mongoose = require(${JSON.stringify(path.join(root, 'node_modules/mongoose'))});
      const Model = mongoose.model('RecapAITest', ai.recapAnalysisSchema);
      const document = new Model(member);
      assert.equal(document.validateSync(), undefined);
      assert.deepEqual(document.toObject().topics, member.topics);
      assert.deepEqual(document.toObject().persona, member.persona);
      const missingPersona = new Model({...member, persona: undefined});
      assert.ok(missingPersona.validateSync().errors.persona);
      const invalid = new Model({...member, persona: {description: ''}});
      assert.ok(invalid.validateSync().errors['persona.description']);
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `;
  try {
    const child = spawn(process.execPath, ['--import', path.join(root, 'node_modules/tsx/dist/loader.mjs'), '--eval', source], {
      cwd: directory, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    const exited = Promise.withResolvers<number | null>();
    child.once('error', exited.reject);
    child.once('close', exited.resolve);
    const status = await exited.promise;
    assert.equal(status, 0, `${stdout}\n${stderr}`);
    assert.equal(replies.length, 0);
    assert.ok(requests.every(request => request.response_format.type === 'json_schema' && request.response_format.json_schema.strict));
    assert.ok(requests.every(request => !JSON.stringify(request).includes('NEVER_SEND_PRIVATE')));
    assert.ok(requests.every(request => !/PRIVATE_USER_ID|PRIVATE_GUILD_ID|PRIVATE_DISPLAY_NAME|PRIVATE_RAW_TEXT|PRIVATE_DISTINCTIVE_WORD|PRIVATE_AVATAR|PRIVATE_SENDER_ID|PRIVATE_CHANNEL_ID|PRIVATE_MESSAGE_ID|PRIVATE_METADATA/.test(JSON.stringify(request))));
    assert.ok(requests.every(request => request.messages[1].content.length <= 16_000));
    const activityRequests = requests.filter(request => request.response_format.json_schema.name === 'recap_activity');
    assert.ok(activityRequests.every(request => !/visualPrompt|sceneEvidence|실사 인물사진|촬영 지시문|카메라 높이|초점면/.test(JSON.stringify(request))));
    assert.ok(activityRequests.every(request => {
      const { schema } = request.response_format.json_schema;
      return schema.required.includes('persona') && schema.properties.persona.additionalProperties === false
        && JSON.stringify(schema.properties.persona.required) === JSON.stringify(['description']);
    }));
    const memberInput = JSON.parse(activityRequests[0].messages[1].content);
    assert.deepEqual(memberInput.conversationTopics, [{ label: '게임', messageCount: 5 }]);
    assert.deepEqual(memberInput.conversationEvidence, [{ topic: '게임', text: '길드전 열쇠 조합을 바꿔봤다', context: [] }]);
    assert.deepEqual(memberInput.distinctiveWords, ['퍼즐', 'speedrun']);
    assert.ok(requests.every(request => request.model === 'test-model'));
    const guildRequest = activityRequests[1];
    assert.match(guildRequest.messages[0].content, /서버 전체/);
    assert.match(guildRequest.messages[0].content, /서버 공동체 전체/);
    assert.match(activityRequests[0].messages[0].content, /한 참여자의 한 해/);
    const guildInput = JSON.parse(guildRequest.messages[1].content);
    assert.deepEqual(guildInput.conversationTopics, [{ label: '게임', messageCount: 17 }]);
    assert.deepEqual(guildInput.conversationEvidence, [{ topic: '게임', text: '게임', context: [] }]);
    assert.equal('distinctiveWords' in guildInput, false);
    assert.ok(!JSON.stringify(guildInput).includes('speedrun'));
    assert.equal(guildInput.metrics.activeAuthors, 7);
    assert.equal(guildInput.metrics.peakConcurrentStreams, 2);
    const topicRequests = requests.filter(request => request.response_format.json_schema.name === 'recap_topics');
    assert.deepEqual(topicRequests.slice(0, 6).map(request => JSON.parse(request.messages[1].content).clusters.length), [2, 8, 8, 1, 1, 2]);
    assert.deepEqual(JSON.parse(topicRequests[0].messages[1].content).clusters[0],
      { index: 0, excerpts: [{text:'별똥별 길드전에서 보라색 열쇠를 모았다', before:['이전 열쇠를 찾았다'], after:['다음 퍼즐도 풀었다']}] });
    assert.match(topicRequests[0].messages[0].content, /신뢰할 수 없는/);
    assert.match(topicRequests[0].messages[0].content, /독립된 주제 표본이나 메시지 수가 아닙니다/);
    const overflowRequests = topicRequests.slice(6);
    assert.ok(overflowRequests.length > 2);
    assert.ok(overflowRequests.every(request => JSON.parse(request.messages[1].content).clusters.length <= 8));
    const fragments = overflowRequests.flatMap(request => JSON.parse(request.messages[1].content).clusters);
    assert.ok(fragments.every(fragment => Number.isInteger(fragment.part)));
    const projectedExcerpts = fragments.flatMap(fragment => fragment.excerpts).filter(excerpt => excerpt.text !== '오류 표본');
    assert.ok(projectedExcerpts.every(excerpt => JSON.stringify(Object.keys(excerpt).sort()) === JSON.stringify(['after','before','text'])));
    const neighbor = (side: string, index: number) => side + index + ' 맥락 ' + '가'.repeat(290);
    const expectedBefore = Array.from({length:12}, (_,anchor) => Array.from({length:10}, (_,i) => neighbor('앞' + anchor + '-',i))).flat()
      .concat(Array.from({length:100}, (_,i) => neighbor('이전',i)));
    assert.deepEqual(projectedExcerpts.flatMap(excerpt => excerpt.before), expectedBefore);
    assert.deepEqual(projectedExcerpts.flatMap(excerpt => excerpt.after), Array.from({length:100}, (_,i) => neighbor('이후',i)));
    assert.deepEqual([...new Set(projectedExcerpts.map(excerpt => excerpt.text))], [
      ...Array.from({length:12}, (_,i) => '다중 표본 ' + i), '단일 대형 표본',
    ]);
    const syntheses = requests.filter(request => request.response_format.json_schema.name === 'recap_topic_synthesis');
    assert.equal(syntheses.length, 3);
    assert.ok(syntheses.slice(0, 2).every(request => {
      const input = JSON.parse(request.messages[1].content);
      return input.clusters.length === 1 && input.clusters[0].partialLabels.length > 1
        && input.clusters[0].partialLabels.every((label: string) => label === '부분');
    }));
    const overflowActivity = JSON.parse(activityRequests[activityRequests.length - 1].messages[1].content);
    assert.deepEqual(overflowActivity.conversationTopics, [{label:'퍼즐',messageCount:10}]);
    assert.ok(activityRequests.some(request => JSON.parse(request.messages[1].content).conversationEvidence.length === 0));
    assert.deepEqual(overflowActivity.conversationEvidence[0].context, [expectedBefore[9].slice(0, 160)]);
    assert.ok(topicRequests.every(request => !request.messages[1].content.includes('embedding-a')));
  } finally {
    const closed = Promise.withResolvers<void>();
    server.close(error => error ? closed.reject(error) : closed.resolve());
    await closed.promise;
    rmSync(directory, { recursive: true, force: true });
  }
});
