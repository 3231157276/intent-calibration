/**
 * 意图校准 · Intent calibration — browser half (settings page).
 *
 * Registers the row's configuration page into the Plugins page's keyed
 * `plugins.row.config` slot (`<package>#<row id>` = `intent-calibration#intent-calibration`)
 * while the Host serves the `intent-calibration` settings namespace.
 *
 * Constraints kept on purpose:
 *  - only `require('react')`; no Harness client package is imported;
 *  - the draft is local React state, nothing is written until Save;
 *  - every colour is a `--dsw-alias-*` host token, so light/dark themes follow the host;
 *  - all visible copy comes from this module's `intentCalibration` locale namespace (zh + en).
 */
window.__ModuleLoader__.load({
  id: 'intent-calibration',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useId, useRef, useState } = React

    /** Locale namespace of the settings page copy. */
    const NS = 'intentCalibration'
    /** Loader entry id and settings namespace of the Host plugin row. */
    const ENTRY_ID = 'intent-calibration'
    /** Keyed slot cell: `<package name>#<row id>`. */
    const SLOT_KEY = 'intent-calibration#intent-calibration'

    const MIN_LIMIT = 1
    const MIN_LIMIT_MAX = 5
    const LANGUAGES = ['auto', 'zh-CN', 'en']
    const SUMMARY_STYLES = ['structured-with-misreadings', 'structured', 'rewrite-with-uncertainties', 'rewrite']

    /** Defaults of the Host Config fields this page edits; used when a section carries no value yet. */
    const DEFAULTS = {
      enabled: true,
      autoSkipWhenClear: true,
      compactMode: true,
      chatMode: false,
      showUnderstandingWhenClear: true,
      language: 'auto',
      minQuestions: 3,
      maxQuestions: 0,
      summaryStyle: 'structured-with-misreadings',
    }

    /** Fallback snapshot while the shared form store is unavailable for any reason. */
    const FALLBACK_SNAPSHOT = {
      status: 'loading', value: undefined, base: undefined, user: undefined, revision: undefined, writable: false,
    }

    const LANGUAGE_LABEL_KEYS = {
      'auto': 'languageAuto',
      'zh-CN': 'languageZhCn',
      'en': 'languageEn',
    }
    const STYLE_LABEL_KEYS = {
      'structured-with-misreadings': 'styleStructuredWithMisreadings',
      'structured': 'styleStructured',
      'rewrite-with-uncertainties': 'styleRewriteWithUncertainties',
      'rewrite': 'styleRewrite',
    }
    const STYLE_HINT_KEYS = {
      'structured-with-misreadings': 'styleStructuredWithMisreadingsHint',
      'structured': 'styleStructuredHint',
      'rewrite-with-uncertainties': 'styleRewriteWithUncertaintiesHint',
      'rewrite': 'styleRewriteHint',
    }

    // -----------------------------------------------------------------------
    // Copy (zh / en). Every user-visible string lives here; keep both
    // dictionaries in step.
    // -----------------------------------------------------------------------
    const zh = {
      summary: '调整意图校准的行为、问题数量与复述风格。',
      behaviorSection: '行为',
      questionsSection: '问题',
      summaryStyleSection: '复述',
      enabledLabel: '启用意图校准',
      enabledHint: '总开关。关闭后不调用解释器、不提问，也不追加校准记录。开启后每条新的人类消息会额外调用一次当前模型，增加等待与费用。',
      autoSkipLabel: '清晰时自动跳过提问',
      autoSkipHint: '解释器判断目标、产出与关键约束都无歧义时，不显示提问卡片、不等待，直接继续。关闭后，除“聊天模式”判定的普通聊天外，每轮都会先向你确认。',
      compactLabel: '精简模式',
      compactHint: '默认开启。开启时：卡片总题数取「最少题数」（默认 3 题 = 1 个理解确认 + 2 个澄清题），复述、选项与说明也更短；关闭时：题数在「最少–最多题数」范围内由解释器决定（最多题数留空 = 无上限）。',
      chatModeLabel: '聊天模式',
      chatModeHint: '默认关闭。开启后：当解释器判断只是普通聊天、不涉及生成、修改、运行或检查文件/项目等具体任务时，整张卡片（理解确认与澄清题）都不弹，也不追加校准记录；文件/项目类请求仍照常校准。由解释器模型判断，不靠关键词。',
      showUnderstandingLabel: '清晰跳过时仍记录「我的理解」',
      showUnderstandingHint: '自动跳过提问时，仍写入一条默认折叠、不阻塞的上下文记录，让主模型看到你的理解；仅在「清晰时自动跳过提问」开启时生效；聊天模式判定的普通聊天不记录。',
      languageLabel: '输出语言',
      languageHint: '解释器复述与提问使用的语言。',
      languageAuto: '跟随用户原话',
      languageZhCn: '简体中文',
      languageEn: 'English',
      minQuestionsLabel: '最少题数',
      minQuestionsHint: '卡片总题数下限，含第 1 题理解确认；可填 1–5。精简模式开启时，卡片题数等于这个值。',
      maxQuestionsLabel: '最多题数',
      maxQuestionsPlaceholder: '无上限',
      maxQuestionsHint: '卡片总题数上限，含第 1 题理解确认。留空 = 无上限；填写时须为不小于最少题数的正整数（不再限制为 5）。精简模式关闭时，才用于让题数上浮。',
      summaryStyleLabel: '复述风格',
      summaryStyleHint: '解释器如何组织「我理解到的意思」。',
      styleStructuredWithMisreadings: '结构化 + 可能偏差点',
      styleStructuredWithMisreadingsHint: '按目标、约束、期望产出、假设分项复述，并单列可能理解偏的地方（默认）。',
      styleStructured: '仅结构化复述',
      styleStructuredHint: '按目标、约束、期望产出、假设分项复述，不单列偏差点。',
      styleRewriteWithUncertainties: '改写 + 不确定点',
      styleRewriteWithUncertaintiesHint: '用一段自然语言改写你的意思，并列出仍不确定的地方。',
      styleRewrite: '仅改写',
      styleRewriteHint: '只用一段自然语言改写你的意思，不另列偏差点或不确定点。',
      invalidInteger: '请输入 1 到 5 之间的整数。',
      invalidOrder: '最多题数不能小于最少题数。',
      invalidMaxQuestions: '请输入不小于最少题数的正整数，或留空表示无上限。',
      loading: '正在读取设置…',
      unavailable: '该插件的设置当前不可用。',
      readOnly: '当前部署的设置为只读，无法在此修改。',
      save: '保存',
      saving: '保存中…',
      saved: '已保存，下一轮对话起生效。',
      saveRefused: 'Host 未接受这些值；修改仍保留在此，可调整后重试。',
      saveFailed: '保存失败：{error}',
      saveFailedGeneric: '保存失败，请重试。',
    }

    const en = {
      summary: 'Adjust intent calibration behavior, question limits, and restatement style.',
      behaviorSection: 'Behavior',
      questionsSection: 'Questions',
      summaryStyleSection: 'Restatement',
      enabledLabel: 'Enable intent calibration',
      enabledHint: 'Master switch. When off, the interpreter does not run, no questions are asked, and no calibration note is added. When on, every new human message adds one extra call to your current model, with extra waiting time and cost.',
      autoSkipLabel: 'Skip questions when the request is clear',
      autoSkipHint: 'When the interpreter finds the goal, deliverable, and key constraints unambiguous, no question card appears and the model continues without waiting. When off, every turn asks you to confirm first — except ordinary chat skipped by Chat mode.',
      compactLabel: 'Compact mode',
      compactHint: 'On by default. Uses the lower bound of the question range as the total card size (default 3: one understanding check + two clarifications) and keeps the restatement, options, and explanations shorter. When off, the interpreter picks within the full minimum–maximum range (a blank maximum means no upper limit).',
      chatModeLabel: 'Chat mode',
      chatModeHint: 'Off by default. When on, if the interpreter judges the message to be ordinary chat with no request to generate, modify, run, or review files, a project, or another concrete task, the whole card is skipped (no understanding check, no clarifications) and no calibration record is added; file/project requests are still calibrated. The interpreter model decides; no keyword rules.',
      showUnderstandingLabel: 'Keep an understanding note when skipping',
      showUnderstandingHint: 'When questions are skipped, still record a collapsed, non-blocking “my understanding” note for the model. Applies only while automatic skipping is on; ordinary chat skipped by Chat mode is not recorded.',
      languageLabel: 'Output language',
      languageHint: 'Language the interpreter uses for its restatement and questions.',
      languageAuto: 'Follow the user’s message',
      languageZhCn: '简体中文',
      languageEn: 'English',
      minQuestionsLabel: 'Minimum questions',
      minQuestionsHint: 'Lower bound for the card’s total question count, including the first understanding check; 1–5. In compact mode the card uses exactly this many items.',
      maxQuestionsLabel: 'Maximum questions',
      maxQuestionsPlaceholder: 'Unlimited',
      maxQuestionsHint: 'Upper bound for the card’s total question count, including the first understanding check. Leave blank for no upper limit; when set, use a whole number at least the minimum (there is no 5-question cap). Only used to raise the count when compact mode is off.',
      summaryStyleLabel: 'Restatement style',
      summaryStyleHint: 'How the interpreter organizes what it understands from your message.',
      styleStructuredWithMisreadings: 'Structured + possible misreadings',
      styleStructuredWithMisreadingsHint: 'Restates the goal, constraints, deliverable, and assumptions item by item, with a separate list of possible misreadings (default).',
      styleStructured: 'Structured only',
      styleStructuredHint: 'Restates the goal, constraints, deliverable, and assumptions item by item, without a separate misreadings list.',
      styleRewriteWithUncertainties: 'Rewrite + uncertainties',
      styleRewriteWithUncertaintiesHint: 'Rewrites your meaning in plain prose and lists what is still uncertain.',
      styleRewrite: 'Rewrite only',
      styleRewriteHint: 'Rewrites your meaning in plain prose only, with no separate misreadings or uncertainties list.',
      invalidInteger: 'Enter a whole number from 1 to 5.',
      invalidOrder: 'The maximum cannot be less than the minimum.',
      invalidMaxQuestions: 'Enter a positive whole number (at least the minimum), or leave blank for no upper limit.',
      loading: 'Loading settings…',
      unavailable: 'This plugin’s settings are not available right now.',
      readOnly: 'This deployment stores settings read-only, so they cannot be changed here.',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved. Applies from the next turn.',
      saveRefused: 'The Host did not accept these values. Your edits are kept here, so you can adjust and retry.',
      saveFailed: 'Could not save: {error}',
      saveFailedGeneric: 'Could not save. Please try again.',
    }

    // -----------------------------------------------------------------------
    // Theme-token styling. Rendered inside the component as a <style> element
    // (no DOM is touched outside the component, no global stylesheet is added).
    // -----------------------------------------------------------------------
    const STYLES = `
.ic-form {
  display: flex;
  flex-direction: column;
  min-width: 0;
  color: var(--dsw-alias-label-primary);
}
.ic-section {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 16px 0;
}
.ic-section-heading {
  margin: 0 0 2px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.ic-rows {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.ic-rows > * + * {
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
.ic-switch-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 12px 0;
}
.ic-switch-head {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  min-width: 0;
}
.ic-switch-label {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.ic-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
.ic-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 12px 0;
}
.ic-field-label {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.ic-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 24px;
  min-width: 0;
}
@media (max-width: 520px) {
  .ic-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
.ic-input {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-primary);
}
.ic-input:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-brand-primary);
}
.ic-input:disabled {
  color: var(--dsw-alias-label-tertiary);
  cursor: default;
}
.ic-input[aria-invalid='true'] {
  border-color: var(--dsw-alias-state-error-primary);
}
.ic-select-wrap {
  position: relative;
  display: flex;
  min-width: 0;
}
.ic-select {
  appearance: none;
  -webkit-appearance: none;
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 0 34px 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
  text-align: start;
  cursor: pointer;
}
.ic-select option {
  background-color: var(--dsw-alias-bg-layer-3);
  color: var(--dsw-alias-label-primary);
}
.ic-select:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-brand-primary);
}
.ic-select:disabled {
  color: var(--dsw-alias-label-tertiary);
  cursor: default;
}
@media (pointer: coarse) {
  .ic-input,
  .ic-select {
    font-size: 16px;
  }
}
@media (hover: hover) {
  .ic-select:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.ic-chevron {
  position: absolute;
  top: 50%;
  right: 14px;
  width: 6px;
  height: 6px;
  border-right: 1.5px solid var(--dsw-alias-label-tertiary);
  border-bottom: 1.5px solid var(--dsw-alias-label-tertiary);
  transform: translateY(-70%) rotate(45deg);
  pointer-events: none;
}
.ic-error {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-state-error-primary);
}
.ic-style-note {
  margin: 0;
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-module-platform);
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
}
.ic-readonly {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
.ic-notice {
  margin: 0;
  padding: 16px 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
.ic-switch {
  box-sizing: border-box;
  position: relative;
  flex: 0 0 auto;
  width: 36px;
  height: 20px;
  margin: 0;
  padding: 2px;
  border: 0;
  border-radius: 999px;
  corner-shape: round;
  background: var(--dsw-alias-border-l3);
  cursor: pointer;
}
.ic-switch[aria-checked='true'] {
  background: var(--dsw-alias-brand-primary);
}
.ic-switch:disabled {
  cursor: default;
  opacity: 0.5;
}
.ic-switch:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.ic-switch-thumb {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--dsw-alias-label-primary-foreground);
  transition: transform 120ms ease;
}
.ic-switch[aria-checked='false'] .ic-switch-thumb {
  background: var(--dsw-alias-switch-thumb);
}
.ic-switch[aria-checked='true'] .ic-switch-thumb {
  transform: translateX(16px);
}
@media (prefers-reduced-motion: reduce) {
  .ic-switch-thumb {
    transition: none;
  }
}
.ic-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding-top: 16px;
}
.ic-feedback {
  flex: 1 1 220px;
  min-width: 0;
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.ic-feedback-success {
  color: var(--dsw-alias-state-success-primary);
}
.ic-feedback-error {
  color: var(--dsw-alias-state-error-primary);
}
.ic-save {
  flex: none;
  appearance: none;
  border: 1px solid var(--dsw-alias-label-primary);
  border-radius: var(--dsw-radius-md);
  padding: 5px 14px;
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  cursor: pointer;
  background: var(--dsw-alias-label-primary);
  color: var(--dsw-alias-bg-layer-3);
}
.ic-save:disabled {
  opacity: 0.4;
  cursor: default;
}
.ic-save:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
`

    // -----------------------------------------------------------------------
    // Small pure helpers.
    // -----------------------------------------------------------------------

    /** @returns {boolean} whether a stored minimum is a whole number in 1–5. */
    function isMinLimit(value) {
      return typeof value === 'number' && Number.isInteger(value) && value >= MIN_LIMIT && value <= MIN_LIMIT_MAX
    }

    /** @returns {boolean} whether a stored maximum is unlimited (0) or a positive whole number. */
    function isMaxLimit(value) {
      return value === 0 || (typeof value === 'number' && Number.isSafeInteger(value) && value >= MIN_LIMIT)
    }

    /**
     * The effective Config section as draft text / primitive values. Unknown
     * or missing fields fall back to the documented defaults so the page still
     * renders something usable if the Host sends a partial section.
     */
    function toDraft(value) {
      const section = value !== null && typeof value === 'object' ? value : {}
      return {
        enabled: typeof section.enabled === 'boolean' ? section.enabled : DEFAULTS.enabled,
        autoSkipWhenClear: typeof section.autoSkipWhenClear === 'boolean' ? section.autoSkipWhenClear : DEFAULTS.autoSkipWhenClear,
        compactMode: typeof section.compactMode === 'boolean' ? section.compactMode : DEFAULTS.compactMode,
        chatMode: typeof section.chatMode === 'boolean' ? section.chatMode : DEFAULTS.chatMode,
        showUnderstandingWhenClear: typeof section.showUnderstandingWhenClear === 'boolean'
          ? section.showUnderstandingWhenClear
          : DEFAULTS.showUnderstandingWhenClear,
        language: LANGUAGES.indexOf(section.language) >= 0 ? section.language : DEFAULTS.language,
        minQuestions: isMinLimit(section.minQuestions) ? String(section.minQuestions) : String(DEFAULTS.minQuestions),
        maxQuestions: isMaxLimit(section.maxQuestions)
          ? (section.maxQuestions === 0 ? '' : String(section.maxQuestions))
          : (DEFAULTS.maxQuestions === 0 ? '' : String(DEFAULTS.maxQuestions)),
        summaryStyle: SUMMARY_STYLES.indexOf(section.summaryStyle) >= 0 ? section.summaryStyle : DEFAULTS.summaryStyle,
      }
    }

    /** @returns {number | null} the whole number in 1–5 a minimum draft names, or null when invalid. */
    function parseMinLimit(text) {
      const trimmed = String(text === null || text === undefined ? '' : text).trim()
      if (!/^[0-9]+$/.test(trimmed)) return null
      const number = Number(trimmed)
      return Number.isInteger(number) && number >= MIN_LIMIT && number <= MIN_LIMIT_MAX ? number : null
    }

    /**
     * @returns {number | null} blank means unlimited (0); otherwise a positive safe
     * whole number (no upper cap). Invalid text returns null.
     */
    function parseMaxLimit(text) {
      const trimmed = String(text === null || text === undefined ? '' : text).trim()
      if (trimmed === '') return 0
      if (!/^[0-9]+$/.test(trimmed)) return null
      const number = Number(trimmed)
      return Number.isSafeInteger(number) && number >= MIN_LIMIT ? number : null
    }

    /** @returns {string} a short, single-line description of a rejected write. */
    function errorDetail(error) {
      let text = ''
      if (typeof error === 'string') text = error
      else if (error !== null && typeof error === 'object' && typeof error.message === 'string') text = error.message
      return text.replace(/\s+/g, ' ').trim().slice(0, 240)
    }

    function selectSnapshot(snapshot) {
      return snapshot
    }

    /** A page view inside the owner's section: scoped styles plus content, no outer layout box. */
    function framed(content) {
      return h(React.Fragment, null, h('style', null, STYLES), content)
    }

    // -----------------------------------------------------------------------
    // Controls. Each is a plain function component over the props below; the
    // Save and bookkeeping live in the page component.
    // -----------------------------------------------------------------------

    /**
     * One labelled toggle row: the visible label is the switch's accessible
     * name and the hint describes it.
     */
    function SwitchRow(props) {
      const { id, label, hint, checked, disabled, onChange } = props
      const labelId = `${id}-label`
      const hintId = `${id}-hint`
      return h('div', { className: 'ic-switch-row' },
        h('div', { className: 'ic-switch-head' },
          h('span', { className: 'ic-switch-label', id: labelId }, label),
          h('button', {
            type: 'button',
            role: 'switch',
            className: 'ic-switch',
            'aria-checked': checked,
            'aria-labelledby': labelId,
            'aria-describedby': hintId,
            disabled,
            onClick: () => { onChange(!checked) },
          }, h('span', { className: 'ic-switch-thumb', 'aria-hidden': 'true' }))
        ),
        h('p', { className: 'ic-hint', id: hintId }, hint)
      )
    }

    /** One labelled native select with an optional explanatory note under the hint. */
    function SelectField(props) {
      const { id, label, hint, note, value, options, disabled, onChange } = props
      const hintId = `${id}-hint`
      const noteId = note === undefined ? undefined : `${id}-note`
      const describedBy = noteId === undefined ? hintId : `${hintId} ${noteId}`
      return h('div', { className: 'ic-field' },
        h('label', { className: 'ic-field-label', htmlFor: id }, label),
        h('div', { className: 'ic-select-wrap' },
          h('select', {
            id,
            className: 'ic-select',
            value,
            disabled,
            'aria-describedby': describedBy,
            onChange: (event) => { onChange(event.target.value) },
          }, options.map(option => h('option', { key: option.value, value: option.value }, option.label))),
          h('span', { className: 'ic-chevron', 'aria-hidden': 'true' })
        ),
        h('p', { className: 'ic-hint', id: hintId }, hint),
        note === undefined ? null : h('p', { className: 'ic-style-note', id: noteId }, note)
      )
    }

    /** One whole-number field; an invalid draft is announced through the linked inline error. */
    function NumberField(props) {
      const { id, label, hint, placeholder, value, error, disabled, onChange } = props
      const hintId = `${id}-hint`
      const errorId = error === undefined ? undefined : `${id}-error`
      return h('div', { className: 'ic-field' },
        h('label', { className: 'ic-field-label', htmlFor: id }, label),
        h('input', {
          id,
          className: 'ic-input',
          type: 'text',
          inputMode: 'numeric',
          autoComplete: 'off',
          placeholder,
          value,
          disabled,
          'aria-invalid': error === undefined ? undefined : true,
          'aria-describedby': errorId === undefined ? hintId : `${hintId} ${errorId}`,
          onChange: (event) => { onChange(event.target.value) },
        }),
        h('p', { className: 'ic-hint', id: hintId }, hint),
        error === undefined
          ? null
          : h('p', { className: 'ic-error', id: errorId, 'aria-live': 'polite' }, error)
      )
    }

    // -----------------------------------------------------------------------
    // The settings page itself.
    // -----------------------------------------------------------------------

    /**
     * Render the row's one-liner (`view === 'summary'`) or its settings form.
     * Props come from three sources: the Plugins page owner (`view`), the
     * locale seat (`t`), and the injected face (`configForm` plus the bound
     * `useConfigFormState` selector hook).
     */
    function IntentCalibrationPage(props) {
      const { t, configForm } = props
      const snapshot = props.useConfigFormState(selectSnapshot) || FALLBACK_SNAPSHOT
      // Staged edits, keyed by Config field. Only touched fields appear here;
      // untouched fields always show the latest accepted Host value.
      const [staged, setStaged] = useState({})
      const [saving, setSaving] = useState(false)
      // null | { kind: 'saved' } | { kind: 'refused' } | { kind: 'failed', detail: string }
      const [feedback, setFeedback] = useState(null)
      const savingRef = useRef(false)
      const baseId = useId()

      const current = toDraft(snapshot.value)
      const draft = Object.assign({}, current, staged)

      // Per-field validation: minimum is 1–5; maximum is blank (0 = no upper
      // limit) or any positive whole number at least the minimum.
      const minParsed = parseMinLimit(draft.minQuestions)
      const maxParsed = parseMaxLimit(draft.maxQuestions)
      const minInvalid = minParsed === null
      const orderInvalid = minParsed !== null && maxParsed !== null && maxParsed !== 0 && maxParsed < minParsed
      const maxInvalid = maxParsed === null || orderInvalid
      const invalid = minInvalid || maxInvalid
      const currentMin = parseMinLimit(current.minQuestions) ?? DEFAULTS.minQuestions
      const currentMax = parseMaxLimit(current.maxQuestions) ?? DEFAULTS.maxQuestions

      // Only fields whose effective value differs from the accepted snapshot
      // go on the wire. The two question limits are ordered so every
      // intermediate write keeps min <= max (raise the maximum first, lower
      // the minimum first), which keeps the Host's full-config validation happy
      // while the pair is being saved one field at a time.
      const changes = []
      if (draft.enabled !== current.enabled) changes.push(['enabled', draft.enabled])
      if (draft.autoSkipWhenClear !== current.autoSkipWhenClear) changes.push(['autoSkipWhenClear', draft.autoSkipWhenClear])
      if (draft.compactMode !== current.compactMode) changes.push(['compactMode', draft.compactMode])
      if (draft.chatMode !== current.chatMode) changes.push(['chatMode', draft.chatMode])
      if (draft.showUnderstandingWhenClear !== current.showUnderstandingWhenClear) {
        changes.push(['showUnderstandingWhenClear', draft.showUnderstandingWhenClear])
      }
      if (draft.language !== current.language) changes.push(['language', draft.language])
      if (draft.summaryStyle !== current.summaryStyle) changes.push(['summaryStyle', draft.summaryStyle])
      if (minParsed !== null && maxParsed !== null) {
        const minChanged = minParsed !== currentMin
        const maxChanged = maxParsed !== currentMax
        if (minChanged && maxChanged && minParsed > currentMin) {
          changes.push(['maxQuestions', maxParsed], ['minQuestions', minParsed])
        } else {
          if (minChanged) changes.push(['minQuestions', minParsed])
          if (maxChanged) changes.push(['maxQuestions', maxParsed])
        }
      }
      // An invalid draft is dirty too, so the form shows the error instead of
      // looking untouched; Save stays disabled either way.
      const dirty = changes.length > 0
        || (minParsed === null && draft.minQuestions.trim() !== current.minQuestions)
        || (maxParsed === null && draft.maxQuestions.trim() !== current.maxQuestions)

      const ready = snapshot.status === 'ready' && snapshot.value !== undefined && snapshot.value !== null
      const locked = snapshot.writable !== true
      const controlsDisabled = locked || saving
      const canSave = ready && !locked && !saving && dirty && !invalid

      function stage(field, value) {
        setStaged(previous => Object.assign({}, previous, { [field]: value }))
        setFeedback(null)
      }

      /**
       * Write the changed fields one at a time, awaiting each Host answer.
       * The drafts stay in place unless every write landed: a refusal keeps
       * the edits for correction, a rejection is reported in the footer, and
       * a full success clears the staged overrides so every control reads the
       * freshly accepted snapshot again.
       */
      async function save() {
        if (savingRef.current || !canSave) return
        savingRef.current = true
        setSaving(true)
        setFeedback(null)
        try {
          for (const [field, value] of changes) {
            let accepted
            try {
              accepted = await configForm.set(field, value)
            } catch (error) {
              setFeedback({ kind: 'failed', detail: errorDetail(error) })
              return
            }
            if (accepted !== true) {
              setFeedback({ kind: 'refused' })
              return
            }
          }
          setStaged({})
          setFeedback({ kind: 'saved' })
        } finally {
          savingRef.current = false
          setSaving(false)
        }
      }

      // Summary view: the Plugins page draws this as the row's fallback
      // one-liner inside a <p>, so it has to be plain text.
      if (props.view === 'summary') return t('summary')

      if (snapshot.status === 'unavailable') {
        return framed(h('p', { className: 'ic-notice', role: 'status' }, t('unavailable')))
      }
      if (!ready) {
        return framed(h('p', { className: 'ic-notice', role: 'status' }, t('loading')))
      }

      let feedbackText = ''
      let feedbackTone = ''
      if (feedback !== null) {
        if (feedback.kind === 'saved') {
          feedbackText = t('saved')
          feedbackTone = ' ic-feedback-success'
        } else if (feedback.kind === 'refused') {
          feedbackText = t('saveRefused')
          feedbackTone = ' ic-feedback-error'
        } else {
          feedbackText = feedback.detail === '' ? t('saveFailedGeneric') : t('saveFailed', { error: feedback.detail })
          feedbackTone = ' ic-feedback-error'
        }
      }

      const id = name => `${baseId}-${name}`
      const languageOptions = LANGUAGES.map(value => ({ value, label: t(LANGUAGE_LABEL_KEYS[value]) }))
      const styleOptions = SUMMARY_STYLES.map(value => ({ value, label: t(STYLE_LABEL_KEYS[value]) }))

      const sections = []

      if (locked) {
        sections.push(h('p', { key: 'readonly', className: 'ic-readonly', role: 'status' }, t('readOnly')))
      }

      sections.push(
        h('section', { key: 'behavior', className: 'ic-section', 'aria-labelledby': id('behavior-heading') },
          h('h4', { className: 'ic-section-heading', id: id('behavior-heading') }, t('behaviorSection')),
          h('div', { className: 'ic-rows' },
            h(SwitchRow, {
              key: 'enabled', id: id('enabled'), label: t('enabledLabel'), hint: t('enabledHint'),
              checked: draft.enabled, disabled: controlsDisabled, onChange: next => { stage('enabled', next) },
            }),
            h(SwitchRow, {
              key: 'autoSkipWhenClear', id: id('auto-skip'), label: t('autoSkipLabel'), hint: t('autoSkipHint'),
              checked: draft.autoSkipWhenClear, disabled: controlsDisabled, onChange: next => { stage('autoSkipWhenClear', next) },
            }),
            h(SwitchRow, {
              key: 'compactMode', id: id('compact-mode'), label: t('compactLabel'), hint: t('compactHint'),
              checked: draft.compactMode, disabled: controlsDisabled, onChange: next => { stage('compactMode', next) },
            }),
            h(SwitchRow, {
              key: 'chatMode', id: id('chat-mode'), label: t('chatModeLabel'), hint: t('chatModeHint'),
              checked: draft.chatMode, disabled: controlsDisabled, onChange: next => { stage('chatMode', next) },
            }),
            h(SwitchRow, {
              key: 'showUnderstandingWhenClear', id: id('show-understanding'), label: t('showUnderstandingLabel'),
              hint: t('showUnderstandingHint'), checked: draft.showUnderstandingWhenClear,
              disabled: controlsDisabled || !draft.autoSkipWhenClear,
              onChange: next => { stage('showUnderstandingWhenClear', next) },
            }),
            h(SelectField, {
              key: 'language', id: id('language'), label: t('languageLabel'), hint: t('languageHint'),
              value: draft.language, options: languageOptions, disabled: controlsDisabled,
              onChange: next => { stage('language', next) },
            })
          )
        ),
        h('section', { key: 'questions', className: 'ic-section', 'aria-labelledby': id('questions-heading') },
          h('h4', { className: 'ic-section-heading', id: id('questions-heading') }, t('questionsSection')),
          h('div', { className: 'ic-grid' },
            h(NumberField, {
              key: 'minQuestions', id: id('min-questions'), label: t('minQuestionsLabel'), hint: t('minQuestionsHint'),
              value: draft.minQuestions, error: minInvalid ? t('invalidInteger') : undefined,
              disabled: controlsDisabled, onChange: next => { stage('minQuestions', next) },
            }),
            h(NumberField, {
              key: 'maxQuestions', id: id('max-questions'), label: t('maxQuestionsLabel'), hint: t('maxQuestionsHint'),
              placeholder: t('maxQuestionsPlaceholder'),
              value: draft.maxQuestions,
              error: maxInvalid ? t(orderInvalid ? 'invalidOrder' : 'invalidMaxQuestions') : undefined,
              disabled: controlsDisabled, onChange: next => { stage('maxQuestions', next) },
            })
          )
        ),
        h('section', { key: 'summaryStyle', className: 'ic-section', 'aria-labelledby': id('style-heading') },
          h('h4', { className: 'ic-section-heading', id: id('style-heading') }, t('summaryStyleSection')),
          h(SelectField, {
            id: id('summary-style'), label: t('summaryStyleLabel'), hint: t('summaryStyleHint'),
            note: t(STYLE_HINT_KEYS[draft.summaryStyle]), value: draft.summaryStyle, options: styleOptions,
            disabled: controlsDisabled, onChange: next => { stage('summaryStyle', next) },
          })
        )
      )

      const footer = h('div', { className: 'ic-footer' },
        // The live region stays mounted so a save outcome is announced when it arrives.
        h('p', { className: `ic-feedback${feedbackTone}`, role: 'status', 'aria-live': 'polite' }, feedbackText),
        h('button', {
          type: 'submit',
          className: 'ic-save',
          disabled: !canSave,
          'aria-busy': saving ? true : undefined,
        }, saving ? t('saving') : t('save'))
      )

      return framed(h('form', {
        className: 'ic-form',
        noValidate: true,
        'aria-busy': saving ? true : undefined,
        onSubmit: (event) => { event.preventDefault(); void save() },
      }, sections, footer))
    }

    // -----------------------------------------------------------------------
    // Client plugin entry.
    // -----------------------------------------------------------------------
    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'intent-calibration: settings dictionaries')

        const form = ctx.configForms.get(ENTRY_ID)
        // The renderer turns the reserved `hooks` compartment into the
        // `useConfigFormState` selector hook; `configForm` passes through as
        // the write face (`getSnapshot` / `set`). No subscription is wired by
        // hand: the slot's bound hook owns it for the lifetime of the entry.
        // A fresh face object per registration is fine: the renderer caches
        // the bound inject result per registration.
        ctx.effect(
          () => ctx.configForms.whileServed([ENTRY_ID], () => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config',
            key: SLOT_KEY,
            locale: NS,
            inject: () => ({ configForm: form, hooks: { configFormState: form } }),
          }, IntentCalibrationPage))),
          'intent-calibration: settings page',
        )
      },
    }
  },
})
