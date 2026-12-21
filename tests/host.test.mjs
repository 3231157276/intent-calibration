import test from 'node:test'
import assert from 'node:assert/strict'

import { SOURCE_KIND } from '../lib/core.js'
import {
  makeHarness,
  makeAgent,
  sampleInterp,
  acceptingAnswer,
  enterDecision,
  human,
  runtimeContext,
} from './helpers.mjs'

function replyError(code, message = code) {
  const error = new Error(message)
  error.code = code
  return error
}

function maxTokensReply(text = '{"status":"clear"') {
  return {
    __chunks: [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text },
      { type: 'block-end', index: 0, block: { type: 'text', text } },
      { type: 'finish', reason: { kind: 'max-tokens' } },
    ],
  }
}

test('ask path: interpreter -> question card -> answers -> durable calibration message', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ clarifications: 3 })],
    ask: async (request) => acceptingAnswer(request.questions),
    config: { compactMode: false },
  })
  const controller = new AbortController()
  const decision = enterDecision('帮我做一个意图校准插件，先给方案，确认后再实现。')
  const result = await harness.invoke({ decision, signal: controller.signal })

  assert.equal(harness.calls.llm.length, 1)
  const call = harness.calls.llm[0]
  assert.equal(call.provider, 'deepseek-account')
  assert.equal(call.model, 'deepseek-flash')
  assert.equal(call.sessionId, 'session-test')
  assert.equal(call.temperature, 0)
  assert.equal(call.maxTokens, 4096)
  assert.equal(call.purpose, 'intent-calibration')
  assert.equal(call.tools, undefined)
  assert.equal(call.messages.length, 1)
  assert.equal(call.messages[0].role, 'user')
  assert.match(call.messages[0].content[0].text, /<new_user_messages>\n帮我做一个意图校准插件/)
  assert.match(call.system, /intent-calibration interpreter/)
  assert.match(call.system, /When in doubt, use "ask"/)

  assert.equal(harness.calls.ask.length, 1)
  const request = harness.calls.ask[0]
  assert.equal(request.agent.id, 'session-test')
  assert.equal(request.signal, controller.signal)
  assert.equal(request.timeoutMs, undefined)
  assert.equal(request.wait, undefined)
  const items = request.questions
  assert.equal(items.length, 4)
  assert.equal(items[0].id, 'confirm')
  assert.deepEqual(items[0].options.map((option) => option.label), ['理解准确，继续', '有偏差，我要纠正'])
  assert.equal(items[1].id, 'q1')
  assert.equal(items[1].options.length, 2)
  assert.ok(!JSON.stringify(items).includes('"undefined"'))

  assert.equal(result.kind, 'enter')
  assert.equal(result.messages.length, decision.messages.length + 1)
  assert.equal(result.messages[0], decision.messages[0])
  assert.equal(result.messages[1], decision.messages[1])
  const message = result.messages.at(-1)
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, SOURCE_KIND)
  assert.equal(message.source.form, 'notice')
  assert.equal(message.source.mode, 'asked')
  assert.equal(message.source.confirmation, 'accepted')
  assert.equal(typeof message.id, 'string')
  assert.ok(message.id.length > 0)
  const text = message.content[0].text
  assert.match(text, /意图校准（用户已确认）/)
  assert.match(text, /理解准确，继续/)
  assert.match(text, /澄清 1：第 1 个问题是什么？/)
  assert.match(text, /答：选项1A/)
  assert.match(text, /答：选项3A/)
  assert.equal(result.startsRequestSeries, true)
})

test('compact mode (default on): total items equal minQuestions and the prompt asks for shorter output', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ clarifications: 2 })],
    ask: async (request) => acceptingAnswer(request.questions),
  })
  const result = await harness.invoke({ decision: enterDecision('帮我做一个插件') })
  const call = harness.calls.llm[0]
  assert.match(call.system, /COMPACT MODE is ON/)
  assert.match(call.system, /exactly 2 items/)
  assert.match(call.system, /at most 40 characters/)
  assert.match(call.system, /Provide 2-3 concise/)
  assert.doesNotMatch(call.system, /between 2 and 4 items/)
  assert.equal(harness.calls.ask.length, 1)
  const items = harness.calls.ask[0].questions
  assert.equal(items.length, 3)
  assert.deepEqual(items.map((item) => item.id), ['confirm', 'q1', 'q2'])
  assert.equal(result.messages.at(-1).source.kind, SOURCE_KIND)
  assert.match(result.messages.at(-1).content[0].text, /澄清 2：第 2 个问题是什么？/)
  assert.doesNotMatch(result.messages.at(-1).content[0].text, /澄清 3/)
})

test('compact mode takes the lower bound inside custom min–max bounds', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ clarifications: 3 })],
    ask: async (request) => acceptingAnswer(request.questions),
    config: { minQuestions: 4, maxQuestions: 5 },
  })
  await harness.invoke({ decision: enterDecision('做一个插件') })
  assert.match(harness.calls.llm[0].system, /exactly 3 items/)
  assert.equal(harness.calls.ask[0].questions.length, 4)

  const one = makeHarness({
    replies: [sampleInterp({ clarifications: 0 })],
    ask: async (request) => acceptingAnswer(request.questions),
    config: { minQuestions: 1, maxQuestions: 5 },
  })
  await one.invoke({ decision: enterDecision('做一个插件') })
  assert.equal(one.calls.ask[0].questions.length, 1)
  assert.equal(one.calls.ask[0].questions[0].id, 'confirm')
})

test('compactMode=false with a finite maxQuestions uses the full min–max question range', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ clarifications: 3 })],
    ask: async (request) => acceptingAnswer(request.questions),
    config: { compactMode: false, maxQuestions: 5 },
  })
  const result = await harness.invoke({ decision: enterDecision('帮我做一个插件') })
  assert.match(harness.calls.llm[0].system, /between 2 and 4 items/)
  assert.doesNotMatch(harness.calls.llm[0].system, /COMPACT MODE is ON/)
  assert.equal(harness.calls.ask[0].questions.length, 4)
  assert.equal(result.messages.at(-1).source.kind, SOURCE_KIND)
})

test('maxQuestions is unlimited by default: with compact mode off the card can exceed five items', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ clarifications: 8 })],
    ask: async (request) => acceptingAnswer(request.questions),
    config: { compactMode: false },
  })
  const result = await harness.invoke({ decision: enterDecision('帮我做一个插件') })
  const system = harness.calls.llm[0].system
  assert.match(system, /at least 2 items/)
  assert.match(system, /no fixed upper limit/)
  assert.doesNotMatch(system, /between 2 and 4 items/)
  assert.equal(harness.calls.ask[0].questions.length, 9)
  assert.equal(result.messages.at(-1).source.kind, SOURCE_KIND)
  assert.match(result.messages.at(-1).content[0].text, /澄清 8：第 8 个问题是什么？/)
})

test('chat mode is off by default: an ambiguous chat message still gets a card', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ messageKind: 'chat', clarifications: 2 })],
    ask: async (request) => acceptingAnswer(request.questions),
  })
  const result = await harness.invoke({ decision: enterDecision('你猜猜我为什么这么说？') })
  assert.equal(harness.calls.ask.length, 1)
  assert.equal(harness.calls.ask[0].questions.length, 3)
  assert.equal(result.messages.at(-1).source.kind, SOURCE_KIND)
})

test('chat mode on: ordinary chat skips the whole card and adds no calibration record', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ messageKind: 'chat', clarifications: 2 })],
    ask: async () => { throw new Error('ask must not be called in chat mode') },
    config: { chatMode: true },
  })
  const decision = enterDecision('你猜猜我为什么这么说？')
  const result = await harness.invoke({ decision })
  assert.equal(harness.calls.llm.length, 1)
  assert.equal(harness.calls.ask.length, 0)
  assert.equal(result, decision)
  assert.equal(result.messages.length, decision.messages.length)
})

test('chat mode on: clear chat also skips the confirmation/context record', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ messageKind: 'chat', status: 'clear' })],
    ask: async () => { throw new Error('ask must not be called in chat mode') },
    config: { chatMode: true },
  })
  const decision = enterDecision('今天天气不错，随便聊聊。')
  assert.equal(await harness.invoke({ decision }), decision)
  assert.equal(harness.calls.ask.length, 0)
})

test('chat mode on: file/project tasks still get the normal card and record', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ messageKind: 'task', clarifications: 2 })],
    ask: async (request) => acceptingAnswer(request.questions),
    config: { chatMode: true },
  })
  const result = await harness.invoke({ decision: enterDecision('帮我做一个团队周报工具，简单一点，先给方案，不要改文件。') })
  assert.equal(harness.calls.ask.length, 1)
  assert.equal(result.messages.at(-1).source.kind, SOURCE_KIND)
})

test('chat mode on: chat skip overrides autoSkipWhenClear=false and is independent of compact mode', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ messageKind: 'chat', clarifications: 2 })],
    ask: async () => { throw new Error('ask must not be called in chat mode') },
    config: { chatMode: true, autoSkipWhenClear: false, compactMode: false },
  })
  const decision = enterDecision('随便聊聊')
  assert.equal(await harness.invoke({ decision }), decision)
  assert.equal(harness.calls.ask.length, 0)
})

test('chat mode on: a clear task still records the understanding, not skipped as chat', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ messageKind: 'task', status: 'clear', clarifications: 0 })],
    ask: async () => { throw new Error('ask must not be called for a clear task') },
    config: { chatMode: true },
  })
  const decision = enterDecision('帮我看看这个函数的复杂度')
  const result = await harness.invoke({ decision })
  assert.equal(harness.calls.ask.length, 0)
  assert.equal(result.messages.length, decision.messages.length + 1)
  assert.equal(result.messages.at(-1).source.mode, 'clear')
})

test('clear path: no question card, non-blocking understanding note', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ status: 'clear' })],
    ask: async () => { throw new Error('ask must not be called for a clear request') },
  })
  const decision = enterDecision('今天天气怎么样？')
  const result = await harness.invoke({ decision })
  assert.equal(harness.calls.ask.length, 0)
  assert.equal(result.messages.length, decision.messages.length + 1)
  const message = result.messages.at(-1)
  assert.equal(message.source.mode, 'clear')
  assert.equal(message.source.confirmation, 'auto-clear')
  assert.match(message.content[0].text, /自动判定清晰，未提问/)
  assert.match(message.content[0].text, /无需提问/)
})

test('clear path with showUnderstandingWhenClear=false stays silent', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ status: 'clear' })],
    ask: async () => { throw new Error('ask must not be called') },
    config: { showUnderstandingWhenClear: false },
  })
  const decision = enterDecision('你好')
  const result = await harness.invoke({ decision })
  assert.equal(harness.calls.llm.length, 1)
  assert.equal(harness.calls.ask.length, 0)
  assert.equal(result.messages.length, decision.messages.length)
  assert.equal(result.messages.at(-1).source.kind, 'runtime-context')
})

test('autoSkipWhenClear=false forces a confirmation card even for a clear verdict', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ status: 'clear' })],
    ask: async (request) => acceptingAnswer(request.questions),
    config: { autoSkipWhenClear: false },
  })
  const decision = enterDecision('你好')
  const result = await harness.invoke({ decision })
  assert.match(harness.calls.llm[0].system, /turned off automatic skipping/)
  assert.match(harness.calls.llm[0].system, /MUST set "status" to "ask"/)
  assert.equal(harness.calls.ask.length, 1)
  assert.equal(harness.calls.ask[0].questions.length, 1)
  assert.equal(harness.calls.ask[0].questions[0].id, 'confirm')
  assert.equal(result.messages.length, decision.messages.length + 1)
  assert.equal(result.messages.at(-1).source.mode, 'asked')
  assert.equal(result.messages.at(-1).source.confirmation, 'accepted')
})

test('invalid output is retried once with correction feedback, then succeeds', async () => {
  const harness = makeHarness({
    replies: ['not json', sampleInterp({ clarifications: 2 })],
    ask: async (request) => acceptingAnswer(request.questions),
  })
  const result = await harness.invoke({ decision: enterDecision('做一个插件') })
  assert.equal(harness.calls.llm.length, 2)
  const second = harness.calls.llm[1]
  assert.match(second.messages[0].content[0].text, /# Correction/)
  assert.match(second.messages[0].content[0].text, /previous attempt failed validation/)
  assert.equal(harness.calls.ask.length, 1)
  assert.equal(result.messages.at(-1).source.kind, SOURCE_KIND)
})

test('two invalid outputs fail open: no question card, original messages kept', async () => {
  const harness = makeHarness({
    replies: ['not json', '{"status":"ask","questions":[]}'],
    ask: async () => { throw new Error('ask must not be called') },
  })
  const decision = enterDecision('做一个插件')
  const result = await harness.invoke({ decision })
  assert.equal(harness.calls.llm.length, 2)
  assert.equal(harness.calls.ask.length, 0)
  assert.equal(result, decision)
  assert.ok(harness.calls.warnings.length >= 2)
})

test('interpreter call failure is retried once; success proceeds', async () => {
  const harness = makeHarness({
    replies: [new Error('network down'), sampleInterp({ clarifications: 2 })],
    ask: async (request) => acceptingAnswer(request.questions),
  })
  const result = await harness.invoke({ decision: enterDecision('做一个插件') })
  assert.equal(harness.calls.llm.length, 2)
  assert.equal(harness.calls.ask.length, 1)
  assert.equal(result.messages.at(-1).source.kind, SOURCE_KIND)
})

test('max-tokens finish is treated as a failed interpreter attempt and retried', async () => {
  const harness = makeHarness({
    replies: [maxTokensReply(), sampleInterp({ clarifications: 2 })],
    ask: async (request) => acceptingAnswer(request.questions),
  })
  const result = await harness.invoke({ decision: enterDecision('做一个插件') })
  assert.equal(harness.calls.llm.length, 2)
  assert.equal(harness.calls.ask.length, 1)
  assert.equal(result.messages.at(-1).source.kind, SOURCE_KIND)
})

test('two interpreter failures fail open without asking', async () => {
  const harness = makeHarness({
    replies: [new Error('down'), new Error('still down')],
    ask: async () => { throw new Error('ask must not be called') },
  })
  const decision = enterDecision('做一个插件')
  const result = await harness.invoke({ decision })
  assert.equal(harness.calls.llm.length, 2)
  assert.equal(harness.calls.ask.length, 0)
  assert.equal(result, decision)
})

test('disabled master switch: no interpreter call and no card', async () => {
  const harness = makeHarness({
    replies: [],
    ask: async () => { throw new Error('ask must not be called') },
    config: { enabled: false },
  })
  const decision = enterDecision('做一个插件')
  const result = await harness.invoke({ decision })
  assert.equal(harness.calls.llm.length, 0)
  assert.equal(harness.calls.ask.length, 0)
  assert.equal(result, decision)
})

test('volatile config getters are read at call time', async () => {
  const live = { enabled: false }
  const config = {
    enabled: { get: () => live.enabled },
    showUnderstandingWhenClear: { get: () => false },
  }
  const harness = makeHarness({
    replies: [sampleInterp({ status: 'clear' })],
    ask: async () => { throw new Error('ask must not be called') },
    config,
  })
  const decision = enterDecision('你好')
  assert.equal(await harness.invoke({ decision }), decision)
  assert.equal(harness.calls.llm.length, 0)

  live.enabled = true
  const second = enterDecision('你好')
  const result = await harness.invoke({ decision: second })
  assert.equal(harness.calls.llm.length, 1)
  assert.equal(harness.calls.ask.length, 0)
  assert.equal(result.messages.length, second.messages.length)
})

test('non-human inputs are not gated', async () => {
  const goalMessage = {
    id: 'goal-1', role: 'user',
    content: [{ type: 'text', text: 'goal round prompt' }],
    source: { kind: 'goal', goalId: 'g1', revision: 1, round: 1 },
  }
  const harness = makeHarness({
    replies: [],
    ask: async () => { throw new Error('ask must not be called') },
  })
  const goalDecision = { kind: 'enter', messages: [goalMessage, runtimeContext()] }
  const result = await harness.invoke({ decision: goalDecision })
  assert.equal(harness.calls.llm.length, 0)
  assert.equal(result, goalDecision)

  const calibrationOnly = { kind: 'enter', messages: [{ id: 'c1', role: 'user', content: [{ type: 'text', text: 'old' }], source: { kind: SOURCE_KIND } }] }
  assert.equal(await harness.invoke({ decision: calibrationOnly }), calibrationOnly)
  assert.equal(harness.calls.llm.length, 0)

  const contextOnly = { kind: 'enter', messages: [runtimeContext()] }
  assert.equal(await harness.invoke({ decision: contextOnly }), contextOnly)
  assert.equal(harness.calls.llm.length, 0)
})

test('attachment-only human messages are skipped', async () => {
  const imageOnly = {
    id: 'image-1', role: 'user',
    content: [{ type: 'image', attachment: { name: 'shot.png' } }],
    source: { kind: 'user' },
  }
  const decision = { kind: 'enter', messages: [imageOnly, runtimeContext()] }
  const harness = makeHarness({
    replies: [],
    ask: async () => { throw new Error('ask must not be called') },
  })
  assert.equal(await harness.invoke({ decision }), decision)
  assert.equal(harness.calls.llm.length, 0)
})

test('subagent sessions are skipped before any model call', async () => {
  const harness = makeHarness({
    agent: makeAgent({ origin: 'subagent' }),
    replies: [],
    ask: async () => { throw new Error('ask must not be called') },
  })
  const decision = enterDecision('做一个插件')
  assert.equal(await harness.invoke({ decision }), decision)
  assert.equal(harness.calls.llm.length, 0)
  assert.equal(harness.calls.ask.length, 0)
})

test('closing the card skips calibration and passes the original messages through', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ clarifications: 2 })],
    ask: async () => { throw replyError('ASK_CANCELLED', 'the user closed the question card') },
  })
  const decision = enterDecision('做一个插件')
  const result = await harness.invoke({ decision })
  assert.equal(harness.calls.llm.length, 1)
  assert.equal(harness.calls.ask.length, 1)
  assert.equal(result, decision)
  assert.equal(result.messages.length, 2)
  assert.ok(!harness.calls.warnings.some((line) => line.includes('ask failed')))
})

test('no answerer fails open and warns only once per agent', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ clarifications: 2 }), sampleInterp({ clarifications: 2 })],
    ask: async () => { throw replyError('NO_PROVIDER', 'no user-questions answerer accepted the request') },
  })
  const first = enterDecision('第一个问题')
  const firstResult = await harness.invoke({ decision: first })
  assert.equal(firstResult, first)
  assert.equal(harness.calls.llm.length, 1)
  assert.equal(harness.calls.warnings.filter((line) => line.includes('no interactive question answerer')).length, 1)

  const second = enterDecision('第二个问题')
  const secondResult = await harness.invoke({ decision: second })
  assert.equal(secondResult, second)
  assert.equal(harness.calls.llm.length, 2)
  assert.equal(harness.calls.warnings.filter((line) => line.includes('no interactive question answerer')).length, 1)
})

test('unexpected ask errors also fail open', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ clarifications: 2 })],
    ask: async () => { throw new Error('provider exploded') },
  })
  const decision = enterDecision('做一个插件')
  const result = await harness.invoke({ decision })
  assert.equal(result, decision)
  assert.ok(harness.calls.warnings.some((line) => line.includes('userQuestions.ask failed')))
})

test('skipped questions record the stated assumptions', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ clarifications: 2 })],
    ask: async () => ({
      answers: [
        { id: 'confirm', selected: ['理解准确，继续'] },
        { id: 'q1', selected: [] },
        { id: 'q2', selected: [] },
      ],
    }),
  })
  const result = await harness.invoke({ decision: enterDecision('做一个插件') })
  const text = result.messages.at(-1).content[0].text
  assert.match(text, /未回答（采用假设：采用假设 1）/)
  assert.match(text, /未回答（采用假设：采用假设 2）/)
  assert.equal(result.messages.at(-1).source.confirmation, 'accepted')
})

test('a custom correction on the understanding check is authoritative', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ clarifications: 2 })],
    ask: async (request) => ({
      answers: [
        { id: 'confirm', selected: [], custom: '不是回复前，是发送前' },
        { id: request.questions[1].id, selected: [request.questions[1].options[0].label] },
        { id: request.questions[2].id, selected: [request.questions[2].options[0].label] },
      ],
    }),
  })
  const result = await harness.invoke({ decision: enterDecision('做一个插件') })
  const message = result.messages.at(-1)
  assert.equal(message.source.confirmation, 'corrected')
  assert.match(message.content[0].text, /意图校准（已按用户纠正）/)
  assert.match(message.content[0].text, /不是回复前，是发送前/)
  assert.match(message.content[0].text, /最高优先级/)
})

test('interpreter sees relevant prior history and excludes the current message', async () => {
  const agent = makeAgent({
    history: [
      human('上一轮：我想做一个翻译插件', 'old-human'),
      { id: 'old-assistant', role: 'assistant', content: [{ type: 'text', text: '上一轮的回答' }], source: { kind: 'model', provider: 'p', model: 'm' } },
      runtimeContext('old-runtime'),
    ],
  })
  const harness = makeHarness({
    agent,
    replies: [sampleInterp({ clarifications: 2 })],
    ask: async (request) => acceptingAnswer(request.questions),
  })
  await harness.invoke({ decision: enterDecision('那就按刚才说的做', { withRuntime: false }) })
  const content = harness.calls.llm[0].messages[0].content[0].text
  assert.match(content, /<conversation_history>/)
  assert.match(content, /上一轮：我想做一个翻译插件/)
  assert.match(content, /上一轮的回答/)
  assert.match(content, /<new_user_messages>\n那就按刚才说的做\n<\/new_user_messages>/)
  assert.doesNotMatch(content, /old-runtime/)
})

test('interpreterModel override selects an explicit provider/model route', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ status: 'clear' })],
    ask: async () => { throw new Error('ask must not be called') },
    config: { interpreterModel: 'deepseek-account/deepseek-chat' },
  })
  await harness.invoke({ decision: enterDecision('你好') })
  assert.equal(harness.calls.llm[0].provider, 'deepseek-account')
  assert.equal(harness.calls.llm[0].model, 'deepseek-chat')
})

test('malformed interpreterModel falls back to the session model', async () => {
  const harness = makeHarness({
    replies: [sampleInterp({ status: 'clear' })],
    ask: async () => { throw new Error('ask must not be called') },
    config: { interpreterModel: 'no-slash-here' },
  })
  await harness.invoke({ decision: enterDecision('你好') })
  assert.equal(harness.calls.llm[0].provider, 'deepseek-account')
  assert.equal(harness.calls.llm[0].model, 'deepseek-flash')
})

test('next() rejection is returned untouched and the gate never runs', async () => {
  const harness = makeHarness({
    replies: [],
    ask: async () => { throw new Error('ask must not be called') },
  })
  let calls = 0
  const rejected = await harness.listener(
    { agent: makeAgent(), messages: [human('做一个插件')], turn: 1, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'p', model: 'm' } },
    async () => { calls += 1; return { kind: 'reject' } },
  )
  assert.equal(calls, 1)
  assert.deepEqual(rejected, { kind: 'reject' })
  assert.equal(harness.calls.llm.length, 0)
  assert.equal(harness.calls.ask.length, 0)
})
