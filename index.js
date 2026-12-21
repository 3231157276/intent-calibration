/**
 * Intent calibration · Host half.
 *
 * Before a step that admits a new human message, the plugin asks a separate
 * interpreter call to restate the user's meaning and surface possible
 * misreadings. When anything is ambiguous it asks option-based questions
 * through DSH's existing userQuestions card and waits for the answers (the
 * minimum defaults to 3 items and the maximum is unlimited by default; compact
 * mode uses the lower bound). The
 * confirmed understanding or the collected answers are then appended to the
 * step as one durable `user/message` context record; the main model starts
 * only after all of that has finished.
 *
 * The plugin never edits the user's original message, never changes the
 * system prompt or tool list, and never adds a Session event type.
 */

import z from '@deepseek-ai/schemastery'
import {
  SOURCE_KIND,
  STYLE_VALUES,
  LANGUAGE_VALUES,
  DEFAULTS,
  normalizeSettings,
  resolveLanguage,
  collectNewInput,
  historyEntries,
  formatHistoryForPrompt,
  buildInterpreterSystemPrompt,
  buildInterpreterUserContent,
  parseInterpreterOutput,
  buildQuestionItems,
  buildCalibrationMessage,
} from './lib/core.js'

export const name = 'intent-calibration'

export const inject = ['llm', 'userQuestions']

/** Host configuration. Every behaviour field is live-editable from the Plugins settings page. */
export const Config = z.object({
  enabled: z.boolean().default(DEFAULTS.enabled).volatile()
    .description('Master switch for intent calibration.'),
  autoSkipWhenClear: z.boolean().default(DEFAULTS.autoSkipWhenClear).volatile()
    .description('Skip the question card and waiting when the interpreter judges the request clear.'),
  compactMode: z.boolean().default(DEFAULTS.compactMode).volatile()
    .description('Compact mode: use the lower bound of the question range (minQuestions total items) and keep the restatement, options and explanations shorter.'),
  chatMode: z.boolean().default(DEFAULTS.chatMode).volatile()
    .description('Chat mode: when the interpreter judges the message to be ordinary chat rather than a file/project task, skip the whole question card and add no calibration record.'),
  minQuestions: z.number().step(1).min(1).max(5).default(DEFAULTS.minQuestions).volatile()
    .description('Minimum number of card items, including the understanding-check item (1-5).'),
  maxQuestions: z.number().step(1).min(0).default(DEFAULTS.maxQuestions).volatile()
    .description('Maximum number of card items, including the understanding-check item. 0 = no upper limit (default); any positive integer is allowed (when finite, at least minQuestions).'),
  summaryStyle: z.union(STYLE_VALUES).default(DEFAULTS.summaryStyle).volatile()
    .description('Restatement style: structured-with-misreadings, structured, rewrite-with-uncertainties, or rewrite.'),
  showUnderstandingWhenClear: z.boolean().default(DEFAULTS.showUnderstandingWhenClear).volatile()
    .description('When questions are auto-skipped, still record the collapsible non-blocking understanding note.'),
  language: z.union(LANGUAGE_VALUES).default(DEFAULTS.language).volatile()
    .description('Output language for restatements and questions: auto (follow the user), zh-CN, or en.'),
  historyMessages: z.number().step(1).min(0).max(50).default(DEFAULTS.historyMessages).volatile()
    .description('How many recent history entries the interpreter sees (advanced).'),
  interpreterModel: z.string().default(DEFAULTS.interpreterModel).volatile()
    .description('Model used for calibration: "session" (follow the current step) or "provider/model" (advanced).'),
}).description('Intent calibration settings')

const MAX_TOKENS = 4096
const INTERPRETER_PURPOSE = 'intent-calibration'

/** Read the current value of a possibly-volatile Cordis config reference. */
function readConfigValue(config, key) {
  const value = config === null || config === undefined ? undefined : config[key]
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
    try {
      return value.get()
    } catch {
      return undefined
    }
  }
  return value
}

/** Read and normalise all config fields at call time (volatile fields update in place). */
function readSettings(config) {
  return normalizeSettings({
    enabled: readConfigValue(config, 'enabled'),
    autoSkipWhenClear: readConfigValue(config, 'autoSkipWhenClear'),
    compactMode: readConfigValue(config, 'compactMode'),
    chatMode: readConfigValue(config, 'chatMode'),
    minQuestions: readConfigValue(config, 'minQuestions'),
    maxQuestions: readConfigValue(config, 'maxQuestions'),
    summaryStyle: readConfigValue(config, 'summaryStyle'),
    showUnderstandingWhenClear: readConfigValue(config, 'showUnderstandingWhenClear'),
    language: readConfigValue(config, 'language'),
    historyMessages: readConfigValue(config, 'historyMessages'),
    interpreterModel: readConfigValue(config, 'interpreterModel'),
  })
}

function warn(ctx, message, error) {
  const detail = error === undefined || error === null
    ? ''
    : `: ${error !== null && typeof error === 'object' && 'message' in error ? error.message : String(error)}`
  const line = `[intent-calibration] ${message}${detail}`
  try {
    if (ctx.logger && typeof ctx.logger.warn === 'function') ctx.logger.warn(line)
    else console.warn(line)
  } catch {
    /* logging must never affect the gate */
  }
}

/** Resolve which provider/model the interpreter call should use. */
function resolveInterpreterModel(selection, setting) {
  if (!selection || typeof selection.provider !== 'string' || typeof selection.model !== 'string') {
    throw new Error('the step carries no provider/model selection')
  }
  const override = typeof setting === 'string' ? setting.trim() : ''
  if (override && override !== 'session') {
    const slash = override.indexOf('/')
    if (slash > 0 && slash < override.length - 1) {
      return { provider: override.slice(0, slash), model: override.slice(slash + 1) }
    }
  }
  return { provider: selection.provider, model: selection.model }
}

/**
 * Render the interpreter's raw model stream to text. Only text blocks count;
 * reasoning blocks are ignored. Terminal error / aborted / max-tokens finishes
 * throw so the caller can retry or fail open.
 */
function readStreamText(stream) {
  return (async () => {
    const parts = new Map()
    let finished = false
    for await (const chunk of stream) {
      if (chunk === null || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        parts.set(chunk.index, `${parts.get(chunk.index) ?? ''}${chunk.text}`)
      } else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') {
        parts.set(chunk.index, chunk.block.text)
      } else if (chunk.type === 'finish') {
        finished = true
        const reason = chunk.reason ?? {}
        if (reason.kind === 'error' || reason.kind === 'aborted') {
          const failure = reason.failure ?? {}
          throw new Error(`interpreter stream ended with ${reason.kind}${failure.code ? ` (${failure.code})` : ''}: ${failure.message ?? 'unknown error'}`)
        }
        if (reason.kind === 'max-tokens') {
          throw new Error('interpreter output hit the token limit before the JSON was complete; be concise and return one compact JSON object')
        }
      }
    }
    if (!finished) throw new Error('interpreter stream ended without a finish chunk')
    return [...parts.entries()]
      .sort((left, right) => left[0] - right[0])
      .map(([, text]) => text)
      .join('')
      .trim()
  })()
}

/** One interpreter model call (no tools, never written to the Session log). */
async function callInterpreter(ctx, { agent, selection, system, userText, signal, interpreterModel }) {
  const { provider, model } = resolveInterpreterModel(selection, interpreterModel)
  const options = {
    provider,
    model,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: userText }] }],
    temperature: 0,
    maxTokens: MAX_TOKENS,
    purpose: INTERPRETER_PURPOSE,
    signal,
  }
  if (agent?.session?.id !== undefined) options.sessionId = agent.session.id
  const text = await readStreamText(ctx.llm.stream(options))
  if (!text) throw new Error('interpreter returned no text')
  return text
}

/** Run the interpreter, allowing one retry for a failed call or invalid output. */
async function interpret(ctx, { agent, selection, cfg, lang, history, input, signal }) {
  const forceAsk = !cfg.autoSkipWhenClear
  const system = buildInterpreterSystemPrompt({
    lang,
    style: cfg.summaryStyle,
    minQuestions: cfg.minQuestions,
    maxQuestions: cfg.maxQuestions,
    forceAsk,
    compact: cfg.compactMode,
  })
  const baseContent = buildInterpreterUserContent({
    history: formatHistoryForPrompt(history),
    text: input.text,
    attachments: input.attachments,
  })
  let lastError
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal.aborted) return undefined
    const userText = attempt === 0
      ? baseContent
      : `${baseContent}\n\n# Correction\nThe previous attempt failed validation: ${lastError?.message ?? 'unknown error'}\nReturn only the corrected JSON object matching the schema.`
    try {
      const raw = await callInterpreter(ctx, {
        agent,
        selection,
        system,
        userText,
        signal,
        interpreterModel: cfg.interpreterModel,
      })
      return parseInterpreterOutput(raw, {
        minQuestions: cfg.minQuestions,
        maxQuestions: cfg.maxQuestions,
        lang,
        compact: cfg.compactMode,
      })
    } catch (error) {
      if (signal.aborted) return undefined
      lastError = error
      warn(ctx, `interpreter attempt ${attempt + 1} failed`, error)
    }
  }
  return undefined
}

/** Return the committed conversation history, tolerating a missing Session implementation. */
function deriveHistory(ctx, agent, excludeIds, limit) {
  try {
    const messages = agent?.session?.deriveMessages?.()
    return historyEntries(messages ?? [], limit, excludeIds)
  } catch (error) {
    warn(ctx, 'could not read conversation history for the interpreter', error)
    return []
  }
}

function isHumanMessage(message) {
  return message !== null && typeof message === 'object'
    && message.role === 'user' && message.source?.kind === 'user'
}

/** Ask the user questions through the existing card UI; null means "continue without answers". */
async function askQuestions(ctx, { agent, items, signal }) {
  try {
    return await ctx.userQuestions.ask({ agent, questions: items, signal })
  } catch (error) {
    const code = error !== null && typeof error === 'object' ? error.code : undefined
    if (signal.aborted || code === 'ASK_ABORTED') return null
    if (code === 'ASK_CANCELLED') return null
    if (code === 'NO_PROVIDER' || code === 'DELEGATED_CALLER' || code === 'CALLER_NOT_LIVE') {
      return { unavailable: code }
    }
    warn(ctx, 'userQuestions.ask failed; continuing without calibration', error)
    return null
  }
}

/**
 * Gate one accepted step. Returns the original decision when the plugin does
 * not apply or must fail open; otherwise returns a spread decision with one
 * calibration context message appended.
 */
async function calibrate(ctx, payload, decision, cfg, state) {
  if (!cfg.enabled) return decision
  const agent = payload?.agent
  const signal = payload?.signal ?? new AbortController().signal
  if (signal.aborted) return decision
  if (agent?.session?.header?.origin === 'subagent') return decision
  if (!ctx.llm || typeof ctx.llm.stream !== 'function' || !ctx.userQuestions || typeof ctx.userQuestions.ask !== 'function') {
    return decision
  }

  const input = collectNewInput(decision.messages)
  if (!input.text) return decision

  const lang = resolveLanguage(cfg.language, input.text)
  const history = deriveHistory(ctx, agent, input.messageIds, cfg.historyMessages)
  const interp = await interpret(ctx, {
    agent,
    selection: payload.modelSelection,
    cfg,
    lang,
    history,
    input,
    signal,
  })
  if (!interp || signal.aborted) return decision

  // Chat mode: ordinary conversation must not be interrupted by any card and
  // gets no calibration record — the original message simply goes through.
  if (cfg.chatMode && interp.messageKind === 'chat') return decision

  if (interp.status === 'clear' && cfg.autoSkipWhenClear) {
    if (!cfg.showUnderstandingWhenClear) return decision
    const message = buildCalibrationMessage({
      mode: 'clear',
      interp,
      lang,
      style: cfg.summaryStyle,
    })
    return { ...decision, messages: [...decision.messages, message] }
  }

  const items = buildQuestionItems(interp, { lang, style: cfg.summaryStyle })
  const answer = await askQuestions(ctx, { agent, items, signal })
  if (answer === null) return decision
  if (answer !== null && typeof answer === 'object' && typeof answer.unavailable === 'string') {
    if (!state.warnedNoAnswerer.has(agent)) {
      state.warnedNoAnswerer.add(agent)
      warn(ctx, `no interactive question answerer (${answer.unavailable}); skipping calibration for this session`)
    }
    return decision
  }
  if (signal.aborted) return decision

  const message = buildCalibrationMessage({
    mode: 'asked',
    interp,
    items,
    answer,
    lang,
    style: cfg.summaryStyle,
  })
  return { ...decision, messages: [...decision.messages, message] }
}

/**
 * Mount the Host half.
 * @param {object} ctx - Cordis context.
 * @param {object} config - parsed plugin Config (volatile fields are references).
 */
export function apply(ctx, config) {
  const state = { warnedNoAnswerer: new WeakSet() }
  ctx.effect(() => ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision === null || typeof decision !== 'object' || decision.kind !== 'enter') return decision
    try {
      const cfg = readSettings(config)
      return await calibrate(ctx, payload, decision, cfg, state)
    } catch (error) {
      warn(ctx, 'calibration failed; passing the original messages through', error)
      return decision
    }
  }), 'intent-calibration: pre-step gate')
}
