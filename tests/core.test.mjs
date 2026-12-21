import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULTS,
  SOURCE_KIND,
  normalizeSettings,
  resolveLanguage,
  collectNewInput,
  historyEntries,
  formatHistoryForPrompt,
  buildInterpreterSystemPrompt,
  buildInterpreterUserContent,
  parseInterpreterOutput,
  renderRestatementMarkdown,
  renderRestatementPlain,
  buildQuestionItems,
  summarizeAnswers,
  buildCalibrationMessage,
  clipOneLine,
} from '../lib/core.js'
import { sampleInterp, human, runtimeContext, calibrationMessage } from './helpers.mjs'

test('normalizeSettings: defaults and clamping', () => {
  assert.deepEqual(normalizeSettings({}), DEFAULTS)
  const normalized = normalizeSettings({
    enabled: false,
    autoSkipWhenClear: false,
    compactMode: false,
    showUnderstandingWhenClear: false,
    minQuestions: 9,
    maxQuestions: 2,
    summaryStyle: 'bogus',
    language: 'fr',
    historyMessages: -3,
    interpreterModel: '   ',
  })
  assert.equal(normalized.enabled, false)
  assert.equal(normalized.autoSkipWhenClear, false)
  assert.equal(normalized.compactMode, false)
  assert.equal(normalized.showUnderstandingWhenClear, false)
  assert.equal(normalized.maxQuestions, 2)
  assert.equal(normalized.minQuestions, 2)
  assert.equal(normalized.summaryStyle, DEFAULTS.summaryStyle)
  assert.equal(normalized.language, 'auto')
  assert.equal(normalized.historyMessages, 0)
  assert.equal(normalized.interpreterModel, 'session')
  assert.equal(normalizeSettings({ minQuestions: 4, maxQuestions: 5 }).minQuestions, 4)
  assert.equal(normalizeSettings({}).compactMode, true)
  assert.equal(normalizeSettings({}).chatMode, false)
  assert.equal(normalizeSettings({ chatMode: true }).chatMode, true)
  assert.equal(normalizeSettings({}).maxQuestions, 0)
  assert.equal(DEFAULTS.maxQuestions, 0)
  assert.equal(normalizeSettings({ maxQuestions: 12 }).maxQuestions, 12)
  assert.equal(normalizeSettings({ minQuestions: 4, maxQuestions: 0 }).minQuestions, 4)
  assert.equal(normalizeSettings({ minQuestions: 4, maxQuestions: 12 }).minQuestions, 4)
})

test('resolveLanguage: setting overrides detection', () => {
  assert.equal(resolveLanguage('auto', '帮我做一个插件'), 'zh')
  assert.equal(resolveLanguage('auto', 'Build me a plugin'), 'en')
  assert.equal(resolveLanguage('en', '帮我做一个插件'), 'en')
  assert.equal(resolveLanguage('zh-CN', 'Build me a plugin'), 'zh')
})

test('collectNewInput: only human user messages, merged in order', () => {
  const imageOnly = {
    id: 'image-1',
    role: 'user',
    content: [{ type: 'image', attachment: { name: 'shot.png' } }],
    source: { kind: 'user' },
  }
  const messages = [
    human('第一句', 'h1'),
    runtimeContext(),
    { id: 'goal-1', role: 'user', content: [{ type: 'text', text: 'goal round' }], source: { kind: 'goal' } },
    calibrationMessage(),
    { id: 'retry-1', role: 'user', content: [], source: { kind: 'retry' } },
    human('第二句', 'h2'),
    imageOnly,
  ]
  const input = collectNewInput(messages)
  assert.equal(input.text, '第一句\n\n第二句')
  assert.deepEqual(input.messageIds, ['h1', 'h2', 'image-1'])
  assert.deepEqual(input.attachments, ['shot.png'])
  assert.equal(collectNewInput([runtimeContext(), calibrationMessage()]).text, '')
})

test('historyEntries: excludes current ids and non-conversation sources', () => {
  const derived = [
    { id: 'system-1', role: 'system', content: [{ type: 'text', text: 'system' }], source: { kind: 'system-prompt' } },
    human('第一轮问题', 'h1'),
    { id: 'a1', role: 'assistant', content: [{ type: 'reasoning', text: '思考' }, { type: 'text', text: '第一轮回答' }], source: { kind: 'model', provider: 'p', model: 'm' } },
    calibrationMessage('上一轮校准摘要'),
    runtimeContext(),
    human('第二轮问题', 'h2'),
    { id: 'a2', role: 'assistant', content: [{ type: 'text', text: '第二轮回答' }], source: { kind: 'model', provider: 'p', model: 'm' } },
  ]
  const entries = historyEntries(derived, 12, ['h2'])
  assert.deepEqual(entries.map((entry) => entry.role), ['user', 'assistant', 'calibration', 'assistant'])
  assert.equal(entries[2].text, '上一轮校准摘要')
  assert.equal(entries[3].text, '第二轮回答')
  const limited = historyEntries(derived, 2, ['h2'])
  assert.deepEqual(limited.map((entry) => entry.role), ['calibration', 'assistant'])
  assert.deepEqual(historyEntries(derived, 0), [])
  const prompt = formatHistoryForPrompt(entries)
  assert.match(prompt, /\[User\]\n第一轮问题/)
  assert.match(prompt, /\[Assistant\]\n第一轮回答/)
  assert.match(prompt, /\[Previous calibration record\]\n上一轮校准摘要/)
})

test('parseInterpreterOutput: valid, fenced, trimmed, clear', () => {
  const valid = sampleInterp({ clarifications: 3 })
  const parsed = parseInterpreterOutput(JSON.stringify(valid))
  assert.equal(parsed.status, 'ask')
  assert.equal(parsed.messageKind, 'task')
  assert.equal(parsed.questions.length, 3)
  assert.equal(parsed.restatement.goal, '完成意图校准插件')
  assert.equal(parsed.questions[0].options[0].label, '选项1A')
  assert.equal(parsed.questions[0].allowMultiple, false)

  const fenced = parseInterpreterOutput('```json\n' + JSON.stringify(valid) + '\n```')
  assert.equal(fenced.questions.length, 3)

  const trimmed = parseInterpreterOutput(JSON.stringify(sampleInterp({ clarifications: 5 })), { maxQuestions: 3 })
  assert.equal(trimmed.questions.length, 2)
  const unlimited = parseInterpreterOutput(JSON.stringify(sampleInterp({ clarifications: 8 })))
  assert.equal(unlimited.questions.length, 8)

  const clear = parseInterpreterOutput(JSON.stringify({ ...sampleInterp(), status: 'clear', questions: valid.questions }))
  assert.equal(clear.status, 'clear')
  assert.deepEqual(clear.questions, [])

  const multi = parseInterpreterOutput(JSON.stringify({
    ...valid,
    questions: [{ ...valid.questions[0], allowMultiple: true }, valid.questions[1]],
  }))
  assert.equal(multi.questions[0].allowMultiple, true)

  const chat = parseInterpreterOutput(JSON.stringify(sampleInterp({ messageKind: 'chat', status: 'clear', clarifications: 0 })))
  assert.equal(chat.messageKind, 'chat')
  assert.equal(chat.status, 'clear')
})

test('parseInterpreterOutput: rejects invalid shapes', () => {
  assert.throws(() => parseInterpreterOutput('not json'), /not valid JSON/)
  assert.throws(() => parseInterpreterOutput('[]'), /one JSON object/)
  assert.throws(() => parseInterpreterOutput(JSON.stringify({ ...sampleInterp(), status: 'maybe' })), /status must be/)
  assert.throws(() => parseInterpreterOutput(JSON.stringify({ ...sampleInterp(), messageKind: 'smalltalk' })), /messageKind must be/)
  const missingKind = sampleInterp()
  delete missingKind.messageKind
  assert.throws(() => parseInterpreterOutput(JSON.stringify(missingKind)), /messageKind must be/)
  assert.throws(() => parseInterpreterOutput(JSON.stringify({ ...sampleInterp(), summary: '' })), /summary/)
  assert.throws(() => parseInterpreterOutput(JSON.stringify(sampleInterp({ clarifications: 1 }))), /needs at least 2/)
  assert.throws(
    () => parseInterpreterOutput(JSON.stringify(sampleInterp({ clarifications: 1 })), { maxQuestions: 5 }),
    /needs between 2 and 4/,
  )
  const badOptions = sampleInterp({ clarifications: 2 })
  badOptions.questions[0].options = [{ label: '唯一选项' }]
  assert.throws(() => parseInterpreterOutput(JSON.stringify(badOptions)), /at least 2 items/)
  const duplicate = sampleInterp({ clarifications: 2 })
  duplicate.questions[0].options[1].label = duplicate.questions[0].options[0].label
  assert.throws(() => parseInterpreterOutput(JSON.stringify(duplicate)), /duplicate option label/)
  const missingQuestion = sampleInterp({ clarifications: 2 })
  missingQuestion.questions[1].question = ''
  assert.throws(() => parseInterpreterOutput(JSON.stringify(missingQuestion)), /question must be a non-empty string/)
})

test('restatement rendering: styles and markdown/plain differences', () => {
  const rest = sampleInterp().restatement
  const md = renderRestatementMarkdown(rest, 'structured-with-misreadings', 'zh')
  assert.match(md, /\*\*目标\*\*/)
  assert.ok(md.indexOf('**可能偏差点**') < md.indexOf('**约束**'), 'the card detail leads with possible misreadings')
  assert.match(md, /\*\*约束\*\*/)
  assert.match(md, /\*\*期望产出\*\*/)
  assert.match(md, /\*\*我的假设\*\*/)
  assert.match(md, /\*\*可能偏差点\*\*/)
  assert.match(md, /可能指发送前/)

  const structured = renderRestatementMarkdown(rest, 'structured', 'zh')
  assert.doesNotMatch(structured, /可能偏差点/)
  assert.match(structured, /\*\*我的假设\*\*/)

  const plain = renderRestatementPlain(rest, 'structured-with-misreadings', 'zh')
  assert.doesNotMatch(plain, /\*\*/)
  assert.match(plain, /目标：完成意图校准插件/)
  assert.match(plain, /约束：\n- 每轮都触发/)
  assert.ok(plain.indexOf('可能偏差点：') > plain.indexOf('约束：'), 'the durable record keeps the design order')

  const rewrite = renderRestatementMarkdown(rest, 'rewrite', 'zh')
  assert.match(rewrite, /你想要一个在每轮对话前校准意图的插件/)
  assert.doesNotMatch(rewrite, /可能偏差点/)
  assert.doesNotMatch(rewrite, /\*\*目标\*\*/)

  const rewriteU = renderRestatementMarkdown(rest, 'rewrite-with-uncertainties', 'en')
  assert.match(rewriteU, /\*\*Uncertainties\*\*/)
  assert.match(rewriteU, /可能指发送前/)

  const empty = renderRestatementMarkdown({ ...rest, possibleMisreadings: [] }, 'structured-with-misreadings', 'zh')
  assert.match(empty, /暂无明显偏差/)
})

test('buildQuestionItems: confirm first, then clarifications with options and skip assumptions', () => {
  const interp = sampleInterp({ clarifications: 3 })
  interp.questions[2].allowMultiple = true
  const items = buildQuestionItems(interp, { lang: 'zh', style: 'structured-with-misreadings' })
  assert.equal(items.length, 4)
  assert.equal(items[0].id, 'confirm')
  assert.equal(items[0].header, '理解确认')
  assert.match(items[0].detail, /\*\*可能偏差点\*\*/)
  assert.match(items[0].detail, /有偏差，我要纠正/)
  assert.match(items[0].detail, /输入你的答案/)
  assert.match(items[0].detail, /不会带上文字/)
  assert.match(items[0].detail, /跳过本题则按上面的理解/)
  assert.deepEqual(items[0].options.map((option) => option.label), ['理解准确，继续', '有偏差，我要纠正'])
  assert.equal(items[1].id, 'q1')
  assert.equal(items[1].question, '第 1 个问题是什么？')
  assert.match(items[1].detail, /跳过则按：采用假设 1/)
  assert.equal(items[1].multiSelect, undefined)
  assert.equal(items[3].multiSelect, true)
  assert.equal(items[3].options.length, 2)
  assert.ok(!JSON.stringify(items).includes('undefined'))

  const en = buildQuestionItems(interp, { lang: 'en', style: 'structured-with-misreadings' })
  assert.equal(en[0].header, 'Understanding check')
  assert.equal(en[0].options[1].label, 'Not quite — I’ll correct it')
  assert.match(en[0].detail, /\*\*Goal\*\*/)
  assert.match(en[0].detail, /answer box below/)
  assert.match(en[0].options[1].description, /Moves straight to the next question/)
})

test('summarizeAnswers: accepted, custom correction, deviation, skip', () => {
  const interp = sampleInterp({ clarifications: 2 })
  const items = buildQuestionItems(interp, { lang: 'zh', style: 'structured-with-misreadings' })
  const accepted = summarizeAnswers(items, {
    answers: [
      { id: 'confirm', selected: ['理解准确，继续'] },
      { id: 'q1', selected: ['选项1A'], custom: '补充说明' },
      { id: 'q2', selected: [] },
    ],
  }, interp, 'zh')
  assert.equal(accepted.confirm.state, 'accepted')
  assert.equal(accepted.answers[0].selected[0], '选项1A')
  assert.equal(accepted.answers[0].custom, '补充说明')
  assert.equal(accepted.answers[0].skipped, false)
  assert.equal(accepted.answers[1].skipped, true)
  assert.equal(accepted.answers[1].assumption, '采用假设 2')

  const corrected = summarizeAnswers(items, {
    answers: [{ id: 'confirm', selected: [], custom: '不是回复前，是发送前' }],
  }, interp, 'zh')
  assert.equal(corrected.confirm.state, 'corrected')
  assert.equal(corrected.confirm.custom, '不是回复前，是发送前')
  assert.equal(corrected.answers[0].skipped, true)

  const deviated = summarizeAnswers(items, {
    answers: [{ id: 'confirm', selected: ['有偏差，我要纠正'] }],
  }, interp, 'zh')
  assert.equal(deviated.confirm.state, 'deviated')

  const missing = summarizeAnswers(items, { answers: [] }, interp, 'zh')
  assert.equal(missing.confirm.state, 'skipped')
  assert.equal(missing.answers.every((answer) => answer.skipped), true)
})

test('buildCalibrationMessage: confirmed answers are recorded with assumptions and corrections', () => {
  const interp = sampleInterp({ clarifications: 2 })
  const items = buildQuestionItems(interp, { lang: 'zh', style: 'structured-with-misreadings' })
  const message = buildCalibrationMessage({
    mode: 'asked',
    interp,
    items,
    answer: {
      answers: [
        { id: 'confirm', selected: ['理解准确，继续'] },
        { id: 'q1', selected: ['选项1A'], custom: '补充说明' },
        { id: 'q2', selected: [] },
      ],
    },
    lang: 'zh',
    style: 'structured-with-misreadings',
  })
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, SOURCE_KIND)
  assert.equal(message.source.form, 'notice')
  assert.equal(message.source.mode, 'asked')
  assert.equal(message.source.confirmation, 'accepted')
  assert.ok(message.source.summary.length <= 120)
  assert.equal(message.content.length, 1)
  const text = message.content[0].text
  assert.match(text, /意图校准（用户已确认）/)
  assert.match(text, /我的理解/)
  assert.match(text, /目标：完成意图校准插件/)
  assert.match(text, /你的答复/)
  assert.match(text, /理解确认：理解准确，继续/)
  assert.match(text, /澄清 1：第 1 个问题是什么？/)
  assert.match(text, /答：选项1A；自填：补充说明/)
  assert.match(text, /澄清 2：第 2 个问题是什么？/)
  assert.match(text, /答：未回答（采用假设：采用假设 2）/)
  assert.match(text, /执行要求：以上是本轮需求的已确认理解/)
  assert.ok(!text.includes('undefined'))

  const corrected = buildCalibrationMessage({
    mode: 'asked',
    interp,
    items,
    answer: { answers: [{ id: 'confirm', selected: [], custom: '是发送前，不是回复前' }] },
    lang: 'zh',
    style: 'structured-with-misreadings',
  })
  assert.equal(corrected.source.confirmation, 'corrected')
  const correctedText = corrected.content[0].text
  assert.match(correctedText, /意图校准（已按用户纠正）/)
  assert.match(correctedText, /有偏差，我的纠正：是发送前，不是回复前/)
  assert.match(correctedText, /最高优先级/)

  const deviated = buildCalibrationMessage({
    mode: 'asked', interp, items, lang: 'zh', style: 'structured-with-misreadings',
    answer: { answers: [{ id: 'confirm', selected: ['有偏差，我要纠正'] }] },
  })
  assert.match(deviated.content[0].text, /意图校准（用户认为有偏差，未说明）/)
  assert.match(deviated.content[0].text, /请先请用户指出理解偏差/)

  const skipped = buildCalibrationMessage({
    mode: 'asked', interp, items, lang: 'zh', style: 'structured-with-misreadings',
    answer: { answers: [] },
  })
  assert.match(skipped.content[0].text, /意图校准（用户未确认，按假设继续）/)
  assert.match(skipped.content[0].text, /用户跳过了理解确认/)
})

test('buildCalibrationMessage: clear mode records the non-blocking understanding', () => {
  const interp = sampleInterp({ status: 'clear' })
  const message = buildCalibrationMessage({
    mode: 'clear', interp, lang: 'zh', style: 'structured-with-misreadings',
  })
  assert.equal(message.source.mode, 'clear')
  assert.equal(message.source.confirmation, 'auto-clear')
  const text = message.content[0].text
  assert.match(text, /意图校准（自动判定清晰，未提问）/)
  assert.match(text, /判定：目标、期望产出与关键约束清晰，无需提问。/)
  assert.match(text, /执行要求：以上是对本轮需求的结构化理解/)
  assert.doesNotMatch(text, /你的答复/)
})

test('buildCalibrationMessage: long summaries are clipped and English copy works', () => {
  const interp = sampleInterp({ status: 'clear', summary: '非'.repeat(300) })
  const message = buildCalibrationMessage({ mode: 'clear', interp, lang: 'en', style: 'structured' })
  assert.equal(message.source.summary.length, 120)
  assert.ok(message.source.summary.endsWith('…'))
  assert.match(message.content[0].text, /Intent calibration \(auto-skipped; no questions\)/)
  assert.match(message.content[0].text, /\nExpected output: 需求与设计文档/)
  assert.doesNotMatch(message.content[0].text, /可能偏差点/)
})

test('interpreter prompt and input content include limits, style and tags', () => {
  const base = {
    lang: 'zh', style: 'structured-with-misreadings', minQuestions: 3, maxQuestions: 5, forceAsk: false,
  }
  const prompt = buildInterpreterSystemPrompt(base)
  assert.match(prompt, /Simplified Chinese/)
  assert.match(prompt, /between 2 and 4 items/)
  assert.match(prompt, /When in doubt, use "ask"/)
  assert.match(prompt, /possibleMisreadings/)
  assert.match(prompt, /"messageKind": "chat" \| "task"/)
  assert.match(prompt, /use "chat" only when the user is simply conversing/)
  assert.match(prompt, /Use "task" whenever the user asks for any deliverable/)
  assert.match(prompt, /Do not write "\(Recommended\)"/)
  assert.doesNotMatch(prompt, /COMPACT MODE is ON/)

  const forced = buildInterpreterSystemPrompt({ ...base, forceAsk: true })
  assert.match(forced, /turned off automatic skipping/)
  assert.match(forced, /MUST set "status" to "ask"/)

  const one = buildInterpreterSystemPrompt({ ...base, minQuestions: 1, maxQuestions: 1 })
  assert.match(one, /adds the only question/)

  const unlimited = buildInterpreterSystemPrompt({ ...base, maxQuestions: 0 })
  assert.match(unlimited, /at least 2 items/)
  assert.match(unlimited, /no fixed upper limit/)
  assert.doesNotMatch(unlimited, /between 2 and 4 items/)
  const unlimitedForced = buildInterpreterSystemPrompt({ ...base, maxQuestions: 0, forceAsk: true })
  assert.match(unlimitedForced, /produce at least 2 clarification questions/)
  const compactUnlimited = buildInterpreterSystemPrompt({ ...base, maxQuestions: 0, compact: true })
  assert.match(compactUnlimited, /exactly 2 items/)

  const rewritten = buildInterpreterSystemPrompt({ ...base, style: 'rewrite' })
  assert.match(rewritten, /Write "rewrite" as a clear natural-language restatement/)

  const content = buildInterpreterUserContent({
    history: '[User]\n之前的话',
    text: '新消息',
    attachments: ['a.png'],
  })
  assert.match(content, /<conversation_history>\n\[User\]\n之前的话\n<\/conversation_history>/)
  assert.match(content, /<new_user_messages>\n新消息\n<\/new_user_messages>/)
  assert.match(content, /<attachments>\n- a\.png\n<\/attachments>/)
  assert.match(content, /Return only the JSON object now\./)
})

test('compact mode: exact lower-bound question count, shorter output limits and compact prompt', () => {
  const prompt = buildInterpreterSystemPrompt({
    lang: 'zh', style: 'structured-with-misreadings', minQuestions: 3, maxQuestions: 5, forceAsk: false, compact: true,
  })
  assert.match(prompt, /COMPACT MODE is ON/)
  assert.match(prompt, /exactly 2 items/)
  assert.match(prompt, /at most 40 characters/)
  assert.match(prompt, /Provide 2-3 concise/)
  assert.match(prompt, /at most 2 constraints, 2 assumptions and 2 possible misreadings/)
  assert.doesNotMatch(prompt, /between 2 and 4 items/)

  const verbose = sampleInterp({ clarifications: 2 })
  verbose.summary = '长'.repeat(120)
  verbose.restatement.goal = '目'.repeat(400)
  verbose.restatement.deliverable = '产'.repeat(400)
  verbose.restatement.constraints = ['甲', '乙', '丙', '丁']
  verbose.restatement.assumptions = ['甲', '乙', '丙', '丁']
  verbose.restatement.possibleMisreadings = ['甲', '乙', '丙', '丁']
  verbose.restatement.rewrite = '写'.repeat(800)
  verbose.questions[0].question = '问'.repeat(600)
  verbose.questions[0].why = '为'.repeat(500)
  verbose.questions[0].assumption = '假'.repeat(500)
  verbose.questions[0].options = [
    { label: '选'.repeat(80), description: '说'.repeat(300) },
    { label: '选项二', description: '说'.repeat(300) },
    { label: '选项三', description: '说'.repeat(300) },
    { label: '选项四', description: '说'.repeat(300) },
  ]
  const parsed = parseInterpreterOutput(JSON.stringify(verbose), { compact: true })
  assert.equal(parsed.summary.length, 40)
  assert.equal(parsed.restatement.goal.length, 240)
  assert.equal(parsed.restatement.deliverable.length, 240)
  assert.equal(parsed.restatement.constraints.length, 2)
  assert.equal(parsed.restatement.assumptions.length, 2)
  assert.equal(parsed.restatement.possibleMisreadings.length, 2)
  assert.equal(parsed.restatement.rewrite.length, 400)
  assert.equal(parsed.questions[0].question.length, 300)
  assert.equal(parsed.questions[0].why.length, 200)
  assert.equal(parsed.questions[0].assumption.length, 200)
  assert.equal(parsed.questions[0].options.length, 3)
  assert.equal(parsed.questions[0].options[0].label.length, 40)
  assert.equal(parsed.questions[0].options[0].description.length, 140)

  assert.equal(parseInterpreterOutput(JSON.stringify(sampleInterp({ clarifications: 4 })), { compact: true }).questions.length, 2)
  assert.throws(
    () => parseInterpreterOutput(JSON.stringify(sampleInterp({ clarifications: 1 })), { compact: true }),
    /needs exactly 2 clarification questions/,
  )
})

test('clipOneLine collapses whitespace and ellipsises', () => {
  assert.equal(clipOneLine('  hello \n world  ', 20), 'hello world')
  assert.equal(clipOneLine('abcdef', 4), 'abc…')
})
