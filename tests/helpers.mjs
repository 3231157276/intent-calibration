/** Shared test fixtures: a sample interpreter response and a minimal Cordis-like host. */

import { apply } from '../index.js'
import { SOURCE_KIND } from '../lib/core.js'

export function human(text, id = 'human-1') {
  return { id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
}

export function runtimeContext(id = 'runtime-context-1') {
  return {
    id,
    role: 'user',
    content: [{ type: 'text', text: '<system-reminder>runtime</system-reminder>' }],
    source: { kind: 'runtime-context', form: 'snapshot', sections: [] },
  }
}

export function calibrationMessage(summary = '上一轮的校准摘要') {
  return {
    id: 'calibration-1',
    role: 'user',
    content: [{ type: 'text', text: '上一轮校准记录的完整内容' }],
    source: { kind: SOURCE_KIND, form: 'notice', summary, mode: 'asked', confirmation: 'accepted' },
  }
}

export function sampleInterp({ status = 'ask', clarifications = 3, summary = '一句话复述你的需求', messageKind = 'task' } = {}) {
  const questions = Array.from({ length: clarifications }, (_, index) => {
    const n = index + 1
    return {
      header: `主题${n}`,
      question: `第 ${n} 个问题是什么？`,
      why: `需要确认第 ${n} 点`,
      options: [
        { label: `选项${n}A`, description: `选项${n}A 的说明` },
        { label: `选项${n}B`, description: `选项${n}B 的说明` },
      ],
      allowMultiple: false,
      assumption: `采用假设 ${n}`,
    }
  })
  return {
    messageKind,
    status,
    summary,
    restatement: {
      goal: '完成意图校准插件',
      constraints: ['每轮都触发', '问题带选项框'],
      deliverable: '需求与设计文档',
      assumptions: ['默认跟随会话模型'],
      possibleMisreadings: ['“对话前”可能指回复前，也可能指发送前'],
      rewrite: '你想要一个在每轮对话前校准意图的插件。',
    },
    questions: status === 'ask' ? questions : [],
  }
}

/** Answers that accept the understanding check and pick every first option. */
export function acceptingAnswer(items) {
  return {
    answers: items.map((item) => ({
      id: item.id,
      selected: [item.options[0].label],
    })),
  }
}

export function makeAgent({ origin, history = [] } = {}) {
  const session = {
    id: 'session-test',
    header: origin === undefined ? {} : { origin },
    deriveMessages: () => history,
  }
  return { id: 'session-test', session }
}

function asStream(value) {
  return (async function* streamFrom(value) {
    if (value && Array.isArray(value.__chunks)) {
      for (const chunk of value.__chunks) yield chunk
      return
    }
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: text.slice(0, Math.ceil(text.length / 2)) }
    yield { type: 'text-delta', index: 0, text: text.slice(Math.ceil(text.length / 2)) }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })(value)
}

/**
 * Build a Host harness around `apply`. It captures the registered
 * `agent/pre-step` listener and drives it with a fake waterfall decision.
 */
export function makeHarness({ replies = [], ask, config = {}, agent } = {}) {
  const handlers = new Map()
  const calls = { llm: [], ask: [], warnings: [] }
  const disposers = []
  let askCount = 0
  const ctx = {
    logger: { warn: (...args) => calls.warnings.push(args.map(String).join(' ')) },
    effect(callback) {
      const disposer = callback()
      if (typeof disposer === 'function') disposers.push(disposer)
      return disposer
    },
    on(event, listener) {
      handlers.set(event, listener)
      return () => { handlers.delete(event) }
    },
    llm: {
      stream(options) {
        calls.llm.push(options)
        const reply = replies.shift()
        if (reply === undefined) throw new Error('unexpected interpreter call in test')
        if (reply instanceof Error) throw reply
        return asStream(reply)
      },
    },
    userQuestions: {
      async ask(request) {
        calls.ask.push(request)
        askCount += 1
        if (ask === undefined) throw new Error('test must supply ask')
        return ask(request, askCount)
      },
    },
  }
  apply(ctx, config)
  const listener = handlers.get('agent/pre-step')
  if (typeof listener !== 'function') throw new Error('apply did not register agent/pre-step')
  const defaultAgent = agent ?? makeAgent()
  const invoke = async ({
    decision,
    agent: useAgent = defaultAgent,
    signal = new AbortController().signal,
    selection = { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'high' },
  } = {}) => {
    const payload = { agent: useAgent, messages: decision.messages, turn: 1, step: 1, signal, modelSelection: selection }
    return listener(payload, async () => decision)
  }
  return { ctx, calls, invoke, listener, disposers }
}

/** The default decision a downstream waterfall would return for one human message. */
export function enterDecision(text = '帮我做一个插件，先给方案再实现。', { withRuntime = true } = {}) {
  const messages = [human(text)]
  if (withRuntime) messages.push(runtimeContext())
  return { kind: 'enter', messages, startsRequestSeries: true }
}
