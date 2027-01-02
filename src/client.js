// Native DSH 0.4 Web/Desktop Client plugin for iCode.
// Zero iframe, zero monkey-patching: mounts iCode features directly onto
// official DSH slots and services, scoped reactively to agentPreset === 'icode'.
;(function bootstrapClient() {
  const i18n = globalThis.__DSH_ICODE_I18N__
  let tr = (key, params) => (i18n ? i18n.t(key, params) : key)
  const bi = (zh, en) => ((i18n?.active || 'zh') === 'zh' ? zh : en)

  const loader = window.__ModuleLoader__
  if (!loader || typeof loader.load !== 'function') {
    const message = tr('k0085')
    console.warn('[dsh-icode] moduleLoader: ' + message)
    window.dshIcode?.reportCapability?.('moduleLoader', message)
    return
  }

  loader.load({
    id: 'dsh-icode',
    factory(require) {
      if (!window.dshIcode) return { apply() {} }
      const { createElement: h, useState, useRef, useEffect, useLayoutEffect } = require('react')
      const api = window.dshIcode
      const report = (feature, message) => {
        console.warn('[dsh-icode] ' + feature + ': ' + message)
        api.reportCapability?.(feature, message)
      }

      const ui = loadUi(require)

      function loadUi(require) {
        const names = [
          'Button', 'Tooltip', 'Menu', 'UserMessageBubble', 'writeClipboard',
          'IconInfoOutlineRegular', 'IconTerminalOutlineRegular', 'IconClockOutlineRegular', 'IconQuestionOutlineRegular',
          'IconFilesDiffOutlineRegular', 'IconDatabaseOutlineRegular', 'IconGaugeOutlineRegular', 'IconSettingsOutlineRegular',
          'IconQuestionOutlineMedium', 'IconFilesDiffOutlineMedium', 'IconCheckOutlineRegular', 'IconCopyOutlineRegular',
          'IconQuoteOutlineRegular', 'IconQueueOutlineRegular', 'IconGitBranchOutlineRegular', 'IconShieldOutlineRegular',
          'IconHubOutlineRegular', 'IconPluginPinwheelOutlineRegular', 'IconCordisPluginOutlineRegular', 'IconLinkOutlineRegular',
          'IconInspectOutlineRegular', 'IconBrowseOutlineRegular', 'IconEllipsisOutlineMedium', 'IconSlidersTwoOutlineRegular',
          'IconAgentPresetOutlineRegular', 'IconChecklistOutlineRegular', 'IconChevronDownOutlineRegular', 'IconStopFillRegular',
          'IconSendOutlineMedium', 'IconCodeOutlineRegular', 'IconFlatListOutlineRegular', 'IconDownloadOutlineRegular',
        ]
        let real = {}
        let loadError = ''
        try {
          real = require('@deepseek-ai/dsh-client-ui-primitives/client') || {}
        } catch (error) {
          loadError = error?.message || String(error)
        }
        const fallbackIcon = props => h('svg', {
          viewBox: '0 0 24 24',
          width: props?.size || 16,
          height: props?.size || 16,
          fill: 'none',
          'aria-hidden': 'true',
        },
        h('circle', { cx: 12, cy: 12, r: 7, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M9 12h6', stroke: 'currentColor', strokeWidth: 1.6 }))
        const fallbacks = {
          Button: ({ children, onClick, disabled, title, variant, size, ...rest }) =>
            h('button', { type: 'button', onClick, disabled, title, ...rest }, children),
          Tooltip: ({ children }) => children,
          Menu: ({ open, anchor, items = [], onSelect, onClose }) =>
            h('span', { className: 'di-ui-fallback-menu' }, anchor, open && h('div', { role: 'menu' },
              items.filter(item => item.type !== 'separator').map((item, index) => h('button', {
                type: 'button',
                role: 'menuitem',
                key: item.id || index,
                onClick: () => { onSelect?.(item.id, item); onClose?.() },
              }, item.label)))),
          UserMessageBubble: ({ children, className }) => h('div', { className }, children),
          writeClipboard: async text => {
            try { await navigator.clipboard.writeText(text); return true } catch { return false }
          },
        }
        const out = {}
        const missing = []
        const componentExports = new Set(['Button', 'Tooltip', 'Menu', 'UserMessageBubble'])
        const isComponentObject = value => {
          if (typeof value !== 'object' || value === null || typeof value.$$typeof !== 'symbol') return false
          const tag = value.$$typeof
          if (tag === Symbol.for('react.forward_ref')) return typeof value.render === 'function'
          if (tag === Symbol.for('react.memo')) return typeof value.type === 'function' || isComponentObject(value.type)
          if (tag === Symbol.for('react.lazy')) return typeof value._init === 'function' || Object.hasOwn(value, '_payload')
          return typeof value.render === 'function'
        }
        const isExport = (name, value) => typeof value === 'function' ||
          (componentExports.has(name) && isComponentObject(value))
        for (const name of names) {
          if (isExport(name, real[name])) { out[name] = real[name]; continue }
          missing.push(name)
          out[name] = fallbacks[name] || fallbackIcon
        }
        if (loadError || missing.length) {
          report('ui.primitives', (loadError ? tr('k0086') + loadError + tr('k0087') : '') +
            tr('k0088') + missing.length + '/' + names.length + tr('k0089') +
            (missing.slice(0, 8).join(', ') || tr('k0090')) + tr('k0091'))
        }
        return out
      }

      const pageIcons = {
        rename: ui.IconInfoOutlineRegular,
        access: ui.IconTerminalOutlineRegular,
        sessions: ui.IconClockOutlineRegular,
        btw: ui.IconQuestionOutlineRegular,
        diff: ui.IconFilesDiffOutlineRegular,
        usage: ui.IconDatabaseOutlineRegular,
        fold: ui.IconGaugeOutlineRegular,
        runtime: ui.IconSettingsOutlineRegular,
        export: ui.IconDownloadOutlineRegular,
      }

      const sideGuide = {
        btw: { order: 40, title: () => tr('k0625'), description: () => tr('k0092'), icon: ui.IconQuestionOutlineMedium },
        diff: { order: 50, title: () => bi('改动审阅', 'Diff review'), description: () => tr('k0093'), icon: ui.IconFilesDiffOutlineMedium },
      }

      function Icon({ path, size = 17 }) {
        return h('svg', {
          viewBox: '0 0 24 24',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.65,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        }, h('path', { d: path }))
      }

      function useLocaleTick() {
        const [, bump] = useState(0)
        useEffect(() => {
          const onLocale = () => bump(n => n + 1)
          window.addEventListener('icode:locale', onLocale)
          return () => window.removeEventListener('icode:locale', onLocale)
        }, [])
      }

      function normalizeAgents(raw, activeAgent) {
        const list = []
        const seen = new Set()
        const source = Array.isArray(raw) ? raw : []
        for (const item of source) {
          if (typeof item === 'string' && item) {
            if (!seen.has(item)) { seen.add(item); list.push({ id: item, label: item }) }
          } else if (item && typeof item === 'object') {
            const id = String(item.id || item.name || '')
            if (id && !seen.has(id)) {
              seen.add(id)
              list.push({ id, label: String(item.displayName || item.name || id) })
            }
          }
        }
        if (activeAgent && !seen.has(activeAgent)) {
          list.unshift({ id: activeAgent, label: activeAgent })
        }
        return list
      }

      function normalizeMode(raw) {
        const value = String(raw || '').toLowerCase()
        if (value === 'auto' || value === 'bypass' || value === 'manual') return value
        return 'manual'
      }

      // DSH plugin-manager configuration page for this row (tools.enabled / allow / deny).
      function ToolsConfigPage(props) {
        useLocaleTick()
        const form = props?.form
        const state = form?.state
        const tools = state?.value && typeof state.value === 'object' && state.value.tools && typeof state.value.tools === 'object'
          ? state.value.tools : {}
        const currentEnabled = tools.enabled !== false
        const allow = Array.isArray(tools.allow) ? tools.allow : []
        const deny = Array.isArray(tools.deny) ? tools.deny : []
        const [enabled, setEnabled] = useState(currentEnabled)
        const [allowDraft, setAllowDraft] = useState(allow.join('\n'))
        const [denyDraft, setDenyDraft] = useState(deny.join('\n'))
        const [saving, setSaving] = useState(false)
        const [message, setMessage] = useState('')
        const revision = state?.revision
        useEffect(() => {
          setEnabled(tools.enabled !== false)
          setAllowDraft(allow.join('\n'))
          setDenyDraft(deny.join('\n'))
        }, [revision])
        if (props?.view === 'summary') return h('span', null, tr('k0128'))
        const writable = state?.writable !== false && !!form
        const parseList = text => text.split(/[\n,]/).map(item => item.trim()).filter(Boolean)
        const save = async () => {
          if (!form || saving) return
          const ops = []
          if (enabled !== currentEnabled) ops.push({ op: 'set', path: ['tools', 'enabled'], value: enabled })
          if (allowDraft !== allow.join('\n')) {
            if (allowDraft.trim() === '') ops.push({ op: 'unset', path: ['tools', 'allow'] })
            else ops.push({ op: 'set', path: ['tools', 'allow'], value: parseList(allowDraft) })
          }
          if (denyDraft !== deny.join('\n')) {
            if (denyDraft.trim() === '') ops.push({ op: 'unset', path: ['tools', 'deny'] })
            else ops.push({ op: 'set', path: ['tools', 'deny'], value: parseList(denyDraft) })
          }
          if (!ops.length) { setMessage(tr('k0129')); return }
          setSaving(true)
          setMessage('')
          try {
            const ok = await form.mutate(ops, state?.revision)
            if (ok) setMessage(tr('k0130'))
            else {
              setEnabled(currentEnabled)
              setAllowDraft(allow.join('\n'))
              setDenyDraft(deny.join('\n'))
              setMessage(tr('k0131'))
            }
          } catch (error) {
            setEnabled(currentEnabled)
            setAllowDraft(allow.join('\n'))
            setDenyDraft(deny.join('\n'))
            setMessage(tr('k0132') + (error?.message || error))
          } finally {
            setSaving(false)
          }
        }
        const currentAllow = allow.length ? allow.join(', ') : tr('k0133')
        const currentDeny = deny.length ? deny.join(', ') : tr('k0134')
        return h('div', {
          'data-dsh-tools-config': '',
          className: 'di-dsh-tools-config',
          style: { display: 'grid', gap: '10px', maxWidth: '620px', padding: '10px 0', fontSize: '13px', lineHeight: '1.5' },
        },
        h('p', { style: { margin: 0 } }, tr('k0135')),
        h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          h('input', {
            type: 'checkbox',
            'data-config-enabled': '',
            checked: enabled,
            disabled: !writable || saving,
            onChange: e => setEnabled(!!e.target.checked),
          }),
          tr('k0136')),
        h('label', { style: { display: 'grid', gap: '4px' } }, tr('k0137'),
          h('textarea', {
            'data-config-allow': '',
            rows: 3,
            value: allowDraft,
            disabled: !writable || saving,
            spellCheck: false,
            onChange: e => setAllowDraft(e.target.value),
            style: { width: '100%', fontFamily: 'monospace' },
          })),
        h('label', { style: { display: 'grid', gap: '4px' } }, tr('k0138'),
          h('textarea', {
            'data-config-deny': '',
            rows: 2,
            value: denyDraft,
            disabled: !writable || saving,
            spellCheck: false,
            onChange: e => setDenyDraft(e.target.value),
            style: { width: '100%', fontFamily: 'monospace' },
          })),
        h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } },
          h('button', { type: 'button', 'data-config-save': '', disabled: !writable || saving, onClick: save },
            saving ? tr('k0139') : tr('k0140')),
          h('span', { 'data-config-message': '', 'aria-live': 'polite' }, message)),
        h('p', { 'data-config-current': '', style: { margin: 0, opacity: 0.82 } },
          tr('k0141') + String(currentEnabled) + ' · allow ' + currentAllow + ' · deny ' + currentDeny))
      }

      return {
        inject: ['slots', 'remote', 'locale'],
        apply(ctx) {
          // Ensure shared state containers exist even under minimal test stubs.
          api.running = api.running || new Set()
          api.flows = api.flows || new Map()
          api.pending = api.pending || new Map()

          // 1. Official DSH locale binding (no page reloads).
          const locale = ctx.locale ?? (typeof ctx.get === 'function' ? ctx.get('locale') : undefined)
          if (i18n && locale && typeof locale.register === 'function' &&
              typeof locale.bind === 'function' && typeof locale.getSnapshot === 'function') {
            try {
              ctx.effect(() => locale.register('dsh-icode', { zh: i18n.ZH, en: i18n.EN }), 'dsh-icode: locale dictionaries')
              const officialT = locale.bind('dsh-icode')
              const syncLocale = snapshot => {
                const active = snapshot?.active || locale.getSnapshot()?.active || 'en'
                i18n.bindOfficial(officialT, active)
                tr = i18n.t
                api.t = i18n.t
                api.i18n = i18n
              }
              ctx.effect(() => {
                const off = typeof locale.subscribe === 'function'
                  ? locale.subscribe(() => syncLocale(locale.getSnapshot()))
                  : null
                const eventOff = typeof ctx.on === 'function' ? ctx.on('locale/change', syncLocale) : null
                return () => {
                  try { off?.() } catch {}
                  try { eventOff?.() } catch {}
                }
              }, 'dsh-icode: follow DSH locale')
              syncLocale(locale.getSnapshot())
            } catch (error) {
              report('locale', error?.message || String(error))
            }
          } else {
            api.reportCapability?.('locale', tr('k1741'))
          }

          // 2. Remote event helper + SSE connection lifecycle.
          const remote = ctx.remote
          const remoteReady = typeof remote?.$on === 'function'
          const onRemote = (event, handler) => {
            if (!remoteReady) return () => {}
            try {
              return remote.$on(event, handler)
            } catch (error) {
              report('remote.event', tr('k0142') + (error?.message || error) + tr('k0143'))
              return () => {}
            }
          }
          if (!remoteReady) report('remote', tr('k0144'))

          if (typeof api.connectEvents === 'function') {
            ctx.effect(() => api.connectEvents(), 'dsh-icode: SSE events')
          }

          // 3. Reactive native DSH session preset detector (agentPreset === 'icode').
          // Use ctx.get(...) for optional services; bare ctx.<service> throws in Cordis 4 when not in top-level inject.
          let sessionsRef = typeof ctx.get === 'function' ? (ctx.get('sessions') ?? null) : null
          let uiWorkspaceRef = typeof ctx.get === 'function' ? (ctx.get('uiWorkspace') ?? null) : null
          let agentPresetsRemoteRef = null
          if (typeof ctx.inject === 'function') {
            ctx.inject(['remote.agentPresets'], scope => {
              agentPresetsRemoteRef = scope.remote?.agentPresets ?? null
              scope.effect?.(() => () => {
                if (agentPresetsRemoteRef === scope.remote?.agentPresets) agentPresetsRemoteRef = null
              }, 'dsh-icode: agentPresets remote')
            })
          }
          const composedCache = new Map()
          const inFlight = new Map()
          const lastSnapshotPresence = new Map()
          const engineCache = new Map()
          const defaultEngineRef = { current: 'dsh' }
          const switchingSessions = new Set()
          const sessionInfoFetched = new Set()
          const sessionInfoInFlight = new Map()
          const engineEpoch = new Map()
          let defaultEngineEpoch = 0
          const presetListeners = new Set()
          let sandboxWarningShown = false

          const bumpSessionEpoch = sid => {
            if (!sid) return
            engineEpoch.set(sid, (engineEpoch.get(sid) || 0) + 1)
            sessionInfoInFlight.delete(sid)
          }

          const notifyPresetListeners = () => {
            for (const fn of presetListeners) {
              try { fn() } catch {}
            }
          }

          const activeSessionId = () =>
            uiWorkspaceRef?.selection?.getSnapshot?.()?.sessionId || api.current || ''

          function normalizeEngineValue(raw) {
            return raw === 'icode' ? 'icode' : raw === 'dsh' ? 'dsh' : ''
          }

          function parseSandboxMeta(data) {
            if (!data || typeof data !== 'object') return null
            const raw = data.sandbox
            if (raw && typeof raw === 'object') {
              const state = typeof raw.state === 'string' ? raw.state : ''
              const requested = Boolean(raw.requested ?? data.sandboxRequested)
              const mechanism = typeof raw.mechanism === 'string'
                ? raw.mechanism
                : (typeof data.sandboxMechanism === 'string' ? data.sandboxMechanism : '')
              const reasonsRaw = raw.reasons ?? data.sandboxReasons
              const reasons = Array.isArray(reasonsRaw)
                ? reasonsRaw.filter(Boolean).map(String)
                : (typeof reasonsRaw === 'string' && reasonsRaw ? [reasonsRaw] : [])
              return {
                active: state === 'active',
                warning: requested && state !== 'active',
                requested,
                state,
                mechanism,
                reasons,
              }
            }
            if ('sandbox' in data || 'sandboxRequested' in data || 'sandboxMechanism' in data || 'sandboxReasons' in data) {
              const state = typeof raw === 'string' ? raw : ''
              const requested = Boolean(data.sandboxRequested)
              const mechanism = typeof data.sandboxMechanism === 'string' ? data.sandboxMechanism : ''
              const reasonsRaw = data.sandboxReasons ?? data.reasons
              const reasons = Array.isArray(reasonsRaw)
                ? reasonsRaw.filter(Boolean).map(String)
                : (typeof reasonsRaw === 'string' && reasonsRaw ? [reasonsRaw] : [])
              return {
                active: state === 'active',
                warning: requested && state !== 'active',
                requested,
                state,
                mechanism,
                reasons,
              }
            }
            return null
          }

          function maybeWarnPartialSandbox(data) {
            if (sandboxWarningShown) return
            const meta = parseSandboxMeta(data)
            if (meta?.warning) {
              sandboxWarningShown = true
              api.notice?.(tr('k0082'))
            }
          }

          function applySessionInfo(sid, info, opts = {}) {
            if (!info || typeof info !== 'object') return false
            let changed = false
            const defEng = normalizeEngineValue(info.defaultEngine)
            const allowDefault = opts.defaultEpoch === undefined || opts.defaultEpoch === defaultEngineEpoch
            if (allowDefault && defEng && defaultEngineRef.current !== defEng) {
              defaultEngineRef.current = defEng
              changed = true
            }
            if (sid) {
              const allowSid = opts.sessionEpoch === undefined || opts.sessionEpoch === (engineEpoch.get(sid) || 0)
              const eng = normalizeEngineValue(info.engine)
                || (typeof info.isIcode === 'boolean' ? (info.isIcode ? 'icode' : 'dsh') : '')
              if (allowSid && eng && engineCache.get(sid) !== eng) {
                engineCache.set(sid, eng)
                changed = true
              }
              if (typeof info.preset === 'string' && info.preset && composedCache.get(sid) !== info.preset) {
                composedCache.set(sid, info.preset)
                changed = true
              }
            }
            if (Array.isArray(info.sessions)) {
              for (const item of info.sessions) {
                const id = item?.sessionId || item?.id || ''
                if (!id) continue
                const eng = normalizeEngineValue(item.engine)
                  || (typeof item.isIcode === 'boolean' ? (item.isIcode ? 'icode' : 'dsh') : '')
                if (eng) {
                  sessionInfoFetched.add(id)
                  // Never let a delayed startup snapshot overwrite a session already mutated by user/SSE.
                  if (!engineEpoch.has(id) && engineCache.get(id) !== eng) {
                    engineCache.set(id, eng)
                    changed = true
                  }
                }
                if (typeof item.preset === 'string' && item.preset && composedCache.get(id) !== item.preset) {
                  composedCache.set(id, item.preset)
                  changed = true
                }
              }
            }
            return changed
          }

          function readSnapshotEntry(sessionId) {
            if (!sessionId) return undefined
            const list = sessionsRef?.list
            if (typeof list?.getSnapshot !== 'function') return undefined
            try {
              const snap = list.getSnapshot()
              if (snap?.byId && Object.hasOwn(snap.byId, sessionId)) return snap.byId[sessionId]
              if (Array.isArray(snap?.items)) {
                return snap.items.find(item => item?.sessionId === sessionId || item?.id === sessionId)
              }
            } catch {}
            return undefined
          }

          function readSnapshotPreset(sessionId) {
            const entry = readSnapshotEntry(sessionId)
            if (!entry || typeof entry !== 'object') return undefined
            const preset = entry.projectionValues?.agentPreset ?? entry.agentPreset
            return typeof preset === 'string' && preset ? preset : undefined
          }

          function extractPresetId(res) {
            if (!res) return ''
            if (typeof res === 'string') return res
            if (typeof res !== 'object') return ''
            if (res.ok === true && 'value' in res) return extractPresetId(res.value)
            for (const key of ['agentPreset', 'id', 'presetId', 'selected', 'current', 'value']) {
              if (typeof res[key] === 'string' && res[key]) return res[key]
            }
            if (res.preset && typeof res.preset === 'object') {
              if (typeof res.preset.id === 'string' && res.preset.id) return res.preset.id
              if (typeof res.preset.agentPreset === 'string' && res.preset.agentPreset) return res.preset.agentPreset
            }
            return ''
          }

          function getAgentPresetsRemote() {
            if (agentPresetsRemoteRef) return agentPresetsRemoteRef
            if (typeof ctx.get === 'function') {
              try {
                const svc = ctx.get('remote.agentPresets') ?? ctx.get('remote:agentPresets')
                if (svc) return svc
              } catch {}
            }
            try { return ctx.remote?.agentPresets ?? null } catch { return null }
          }

          function fetchSessionInfo(sessionId) {
            if (!sessionId || typeof api.request !== 'function') return Promise.resolve(null)
            if (sessionInfoInFlight.has(sessionId)) return sessionInfoInFlight.get(sessionId)
            const sessionEpoch = engineEpoch.get(sessionId) || 0
            const defaultEpoch = defaultEngineEpoch
            const task = Promise.resolve()
              .then(() => api.request('bridge/sessionInfo', { sessionId }))
              .then(info => {
                if (sessionInfoInFlight.get(sessionId) === task) sessionInfoInFlight.delete(sessionId)
                sessionInfoFetched.add(sessionId)
                maybeWarnPartialSandbox(info)
                if (applySessionInfo(sessionId, info, { sessionEpoch, defaultEpoch })) notifyPresetListeners()
                return info
              }, () => {
                if (sessionInfoInFlight.get(sessionId) === task) sessionInfoInFlight.delete(sessionId)
                sessionInfoFetched.add(sessionId)
                return null
              })
            sessionInfoInFlight.set(sessionId, task)
            return task
          }

          function ensureSessionInfo(sessionId) {
            if (!sessionId || sessionInfoFetched.has(sessionId) || sessionInfoInFlight.has(sessionId)) return
            void fetchSessionInfo(sessionId)
          }

          function ensureComposed(sessionId) {
            if (!sessionId || composedCache.has(sessionId) || inFlight.has(sessionId)) return
            const svc = getAgentPresetsRemote()
            const queryComposed = typeof svc?.composed === 'function'
              ? Promise.resolve()
                .then(() => svc.composed(sessionId))
                .catch(err => {
                  try { return svc.composed({ sessionId }) } catch { throw err }
                })
                .then(res => extractPresetId(res), () => '')
              : Promise.resolve('')
            // Always fetch bridge/sessionInfo alongside composed() so persisted
            // engine overrides (standard -> icode or icode -> dsh) & defaultEngine hydrate accurately.
            const queryInfo = !sessionInfoFetched.has(sessionId)
              ? fetchSessionInfo(sessionId)
              : Promise.resolve(null)
            const task = Promise.all([queryComposed, queryInfo])
              .then(([id, info]) => {
                inFlight.delete(sessionId)
                const resolved = id
                  || (info?.isIcode || info?.preset === 'icode'
                    ? 'icode'
                    : (typeof info?.preset === 'string' && info.preset ? info.preset : ''))
                composedCache.set(sessionId, resolved)
                notifyPresetListeners()
              }, () => {
                inFlight.delete(sessionId)
                composedCache.set(sessionId, '')
                notifyPresetListeners()
              })
            inFlight.set(sessionId, task)
          }

          function resolveEngine(sessionId) {
            const sid = sessionId || activeSessionId()
            if (!sid) return defaultEngineRef.current || 'dsh'
            if (engineCache.has(sid)) return engineCache.get(sid)
            if (readSnapshotPreset(sid) === 'icode') {
              // Confirm in background so an explicit icode -> dsh override is picked up after reload.
              ensureSessionInfo(sid)
              return 'icode'
            }
            if (composedCache.get(sid) === 'icode') {
              ensureSessionInfo(sid)
              return 'icode'
            }
            ensureComposed(sid)
            ensureSessionInfo(sid)
            return 'dsh'
          }

          function isIcodeSession(sessionId) {
            return resolveEngine(sessionId) === 'icode'
          }

          function syncFromSessionsSnapshot() {
            let changed = false
            for (const [sid, cached] of [...composedCache]) {
              const entry = readSnapshotEntry(sid)
              const existed = lastSnapshotPresence.get(sid) === true
              const existsNow = !!entry
              lastSnapshotPresence.set(sid, existsNow)
              const snapPreset = readSnapshotPreset(sid)
              if (snapPreset && snapPreset !== cached) {
                composedCache.set(sid, snapPreset)
                changed = true
              } else if (!existed && existsNow && !cached) {
                // Newly hydrated session: drop empty negative cache so composed() can re-check.
                composedCache.delete(sid)
                changed = true
              } else if (existed && !existsNow) {
                composedCache.delete(sid)
                lastSnapshotPresence.delete(sid)
                engineCache.delete(sid)
                switchingSessions.delete(sid)
                sessionInfoFetched.delete(sid)
                sessionInfoInFlight.delete(sid)
                engineEpoch.delete(sid)
                changed = true
              }
            }
            const cur = activeSessionId()
            if (cur) resolveEngine(cur)
            if (changed || cur) notifyPresetListeners()
          }

          function useSessionEngine(_ctx, sessionId) {
            const [, bump] = useState(0)
            useEffect(() => {
              const listener = () => bump(n => n + 1)
              presetListeners.add(listener)
              resolveEngine(sessionId)
              return () => { presetListeners.delete(listener) }
            }, [sessionId])
            return resolveEngine(sessionId)
          }

          function useIsIcodeSession(_ctx, sessionId) {
            return useSessionEngine(_ctx, sessionId) === 'icode'
          }

          const notifyToast = msg => {
            if (!msg) return
            if (typeof api.panel?.notify === 'function') api.panel.notify(msg)
            else api.notice?.(msg, true)
          }

          const reportError = err => {
            if (typeof api.panel?.error === 'function') api.panel.error(err)
            else api.notice?.(err?.message || String(err), false)
          }

          async function performSwitch(targetEngine, explicitSessionId) {
            const sid = explicitSessionId !== undefined ? explicitSessionId : activeSessionId()
            const target = targetEngine === 'icode' ? 'icode' : 'dsh'
            if (sid && switchingSessions.has(sid)) return
            if (sid && api.running.has(sid)) {
              notifyToast(bi(
                '请等待当前回复完成后再切换引擎',
                'Wait for the current turn to finish before switching engines'
              ))
              return
            }
            if (!sid) {
              if (defaultEngineRef.current === target) return
              const prevDefault = defaultEngineRef.current
              defaultEngineEpoch++
              defaultEngineRef.current = target
              notifyPresetListeners()
              try {
                if (typeof api.setDefaultEngine === 'function') {
                  await api.setDefaultEngine(target)
                } else if (typeof api.request === 'function') {
                  await api.request('bridge/setDefaultEngine', { engine: target })
                }
                notifyToast(target === 'icode'
                  ? bi('默认引擎已设为 iCode', 'Default engine set to iCode')
                  : bi('默认引擎已设为 DSH', 'Default engine set to DSH'))
              } catch (err) {
                defaultEngineRef.current = prevDefault
                notifyPresetListeners()
                reportError(err)
              }
              return
            }
            if (resolveEngine(sid) === target) return
            bumpSessionEpoch(sid)
            switchingSessions.add(sid)
            notifyPresetListeners()
            try {
              const res = typeof api.switchEngine === 'function'
                ? await api.switchEngine(target, sid, { setDefault: true })
                : await api.request('bridge/setEngine', { engine: target, sessionId: sid, setDefault: true })
              const nextEngine = normalizeEngineValue(res?.engine) || target
              bumpSessionEpoch(sid)
              defaultEngineEpoch++
              engineCache.set(sid, nextEngine)
              sessionInfoFetched.add(sid)
              defaultEngineRef.current = nextEngine
              if (nextEngine === 'icode') window.dispatchEvent(new Event('icode:show'))
              else window.dispatchEvent(new Event('icode:hide'))
              Promise.resolve(sessionsRef?.refresh?.()).catch(() => {})
              const modelSuffix = res?.selectedModel?.model ? ' (' + res.selectedModel.model + ')' : ''
              if (nextEngine === 'icode') {
                const pendingTurns = Number(res?.pendingDshTurns || 0)
                notifyToast(pendingTurns > 0
                  ? bi(
                    '已切换至 iCode · 下轮将自动注入前 ' + pendingTurns + ' 轮 DSH 上下文',
                    'Switched to iCode · Next turn injects ' + pendingTurns + ' prior DSH turn(s)'
                  )
                  : bi('已切换至 iCode', 'Switched to iCode') + modelSuffix)
              } else {
                notifyToast(!res?.isBlank
                  ? bi(
                    '已切换至 DSH · 已无缝继承全部对话上下文',
                    'Switched to DSH · Full conversation context preserved'
                  )
                  : bi('已切换至 DSH', 'Switched to DSH') + modelSuffix)
              }
            } catch (err) {
              reportError(err)
            } finally {
              switchingSessions.delete(sid)
              notifyPresetListeners()
            }
          }

          api.setSessionPresetResolver?.(isIcodeSession)
          ctx.effect(() => () => api.setSessionPresetResolver?.(null), 'dsh-icode: session preset resolver')

          // One-time startup hydration of defaultEngine, existing sessions' engine overrides & sandbox status.
          if (typeof api.request === 'function') {
            let alive = true
            const startDefaultEpoch = defaultEngineEpoch
            ctx.effect(() => () => { alive = false }, 'dsh-icode: startup sessionInfo guard')
            Promise.resolve()
              .then(() => api.request('bridge/sessionInfo', {}))
              .then(info => {
                if (!alive || !info) return
                if (applySessionInfo('', info, { defaultEpoch: startDefaultEpoch })) notifyPresetListeners()
                maybeWarnPartialSandbox(info)
                if (!sandboxWarningShown && !parseSandboxMeta(info)) {
                  return api.request('backend/info', {}).then(backendInfo => {
                    if (alive && backendInfo) maybeWarnPartialSandbox(backendInfo)
                  }, () => {})
                }
              })
              .catch(() => {})
          }

          ctx.effect(() => {
            const onEngineChanged = ev => {
              const detail = ev?.detail
              if (!detail || typeof detail !== 'object') return
              const sid = detail.sessionId || detail.id || ''
              const eng = normalizeEngineValue(detail.engine)
              if (sid && eng) {
                bumpSessionEpoch(sid)
                engineCache.set(sid, eng)
                sessionInfoFetched.add(sid)
              }
              const defEng = normalizeEngineValue(detail.defaultEngine)
              if (defEng) {
                defaultEngineEpoch++
                defaultEngineRef.current = defEng
              }
              notifyPresetListeners()
              if (eng === 'icode' && (!sid || sid === activeSessionId())) {
                window.dispatchEvent(new Event('icode:show'))
              } else if (eng === 'dsh' && sid && sid === activeSessionId()) {
                window.dispatchEvent(new Event('icode:hide'))
              }
            }
            const onDefaultEngine = ev => {
              const detail = ev?.detail
              const eng = normalizeEngineValue(
                typeof detail === 'string' ? detail : (detail?.engine ?? detail?.defaultEngine)
              )
              if (!eng) return
              defaultEngineEpoch++
              defaultEngineRef.current = eng
              notifyPresetListeners()
            }
            window.addEventListener('icode:engine-changed', onEngineChanged)
            window.addEventListener('icode:default-engine', onDefaultEngine)
            return () => {
              window.removeEventListener('icode:engine-changed', onEngineChanged)
              window.removeEventListener('icode:default-engine', onDefaultEngine)
            }
          }, 'dsh-icode: follow engine events')

          ctx.effect(() => onRemote('agent-preset/selected', (...args) => {
            let sid = ''
            let preset = ''
            if (typeof args[0] === 'string') {
              sid = args[0]
              if (typeof args[1] === 'string') preset = args[1]
              else if (args[1] && typeof args[1] === 'object') {
                preset = args[1].agentPreset ?? args[1].preset ?? args[1].id ?? ''
              }
            } else if (args[0] && typeof args[0] === 'object') {
              sid = args[0].sessionId ?? args[0].id ?? ''
              preset = args[0].agentPreset ?? args[0].preset ?? ''
            }
            if (sid) {
              if (preset) {
                const presetStr = String(preset)
                composedCache.set(sid, presetStr)
                // Keep switcher synced when user switches a blank session via DSH's native preset menu.
                if (!switchingSessions.has(sid)) {
                  const nextEngine = presetStr === 'icode' ? 'icode' : 'dsh'
                  bumpSessionEpoch(sid)
                  engineCache.set(sid, nextEngine)
                  sessionInfoFetched.add(sid)
                  if (nextEngine === 'icode' && sid === activeSessionId()) {
                    window.dispatchEvent(new Event('icode:show'))
                  }
                }
              } else {
                composedCache.delete(sid)
              }
              inFlight.delete(sid)
            } else {
              composedCache.clear()
              inFlight.clear()
            }
            notifyPresetListeners()
          }), 'dsh-icode: follow agent-preset/selected')

          // 4. Panel UI bindings (clipboard, aside React mount, trajectory menus).
          if (api.panel) {
            api.panel.writeClipboard = ui.writeClipboard
            try {
              api.panel.installAside?.(require('react'), require('react-dom/client'), ui)
              api.panel.installTraceMenus?.(require('react'), require('react-dom/client'), ui)
            } catch (error) {
              report('panel.install', tr('k0179') + (error?.message || error))
            }
          }

          // Track native session running/removal events cleanly.
          const updateSessionStatus = (id, isRunning) => {
            if (!id) return
            const wasRunning = api.running.has(id)
            if (isRunning) api.running.add(id)
            else api.running.delete(id)
            if (isIcodeSession(id)) api.panel?.status?.(id, isRunning ? tr('k0094') : '')
            if (wasRunning !== Boolean(isRunning)) notifyPresetListeners()
          }
          ctx.effect(() => onRemote('api-session/status', updateSessionStatus), 'dsh-icode: session status')
          ctx.effect(() => onRemote('api-session/added', s => {
            if (s?.sessionId) updateSessionStatus(s.sessionId, s.running)
          }), 'dsh-icode: session added')
          ctx.effect(() => onRemote('api-session/removed', id => {
            updateSessionStatus(id, false)
            composedCache.delete(id)
            inFlight.delete(id)
            lastSnapshotPresence.delete(id)
            engineCache.delete(id)
            switchingSessions.delete(id)
            sessionInfoFetched.delete(id)
            sessionInfoInFlight.delete(id)
            engineEpoch.delete(id)
            api.panel?.clearBound?.(id)
            api.panel?.clearReviews?.(id)
            api.panel?.clearAsideDraft?.(id)
          }), 'dsh-icode: session removed')

          // 5. Slot injection helper with settle-window diagnostics.
          const slotLabels = {
            'conversation.chat.user-actions': tr('k0158'),
            'conversation.input.overlay': tr('k0159'),
            'conversation.session.panel.activity.icon': tr('k0160'),
            'conversation.input.model.options': tr('k0162'),
            'contextMenu.icon': tr('k0163'),
            'sidebar.right.pane.tab': tr('k0164'),
            'sidebar.right.pane.tab.title': tr('k0165'),
            'main': tr('k0166'),
            'sidebar.footer.action': tr('k0167'),
            'conversation.session.header.actions': tr('k0168'),
            'conversation.view': tr('k0170'),
            'sidebar.session.action': tr('k0171'),
          }
          const slotWarned = new Set()
          const slotsInject = typeof ctx.slots?.inject === 'function' ? ctx.slots.inject.bind(ctx.slots) : null
          const slotSettleMs = 1000
          const injectSlot = (name, callback) => {
            const feature = 'slot.' + name
            const label = slotLabels[name] || name
            if (!slotsInject) {
              if (!slotWarned.has(feature)) {
                slotWarned.add(feature)
                report(feature, 'DSH slot "' + name + tr('k0172') + label + tr('k0173'))
              }
              return () => {}
            }
            let active = false
            let disposed = false
            let pendingTimer = null
            let dispose
            const cancelPending = () => {
              if (pendingTimer === null) return
              if (typeof clearTimeout === 'function') clearTimeout(pendingTimer)
              pendingTimer = null
            }
            try {
              dispose = slotsInject(name, () => {
                active = true
                cancelPending()
                slotWarned.delete(feature)
                api.clearCapability?.(feature)
                return callback()
              })
            } catch (error) {
              report(feature, 'DSH slot "' + name + tr('k0172') + label + tr('k0174') + (error?.message || error) + tr('k0175'))
              return () => {}
            }
            if (!active) {
              const settle = () => {
                pendingTimer = null
                if (active || disposed || slotWarned.has(feature)) return
                slotWarned.add(feature)
                report(feature, 'DSH slot "' + name + tr('k0172') + label + tr('k0176'))
              }
              pendingTimer = typeof setTimeout === 'function'
                ? setTimeout(settle, slotSettleMs)
                : Promise.resolve().then(settle)
            }
            return () => {
              disposed = true
              cancelPending()
              try { dispose?.() } catch {}
            }
          }

          if (window.__DSH_ICODE_SAFE_MODE__ === true) report('safeMode', tr('k0177'))

          // =========================================================================
          // Native React Components (scoped cleanly to iCode sessions where needed)
          // =========================================================================

          // [0] Top-Left [ DSH | iCode ] Segmented Engine Switcher (above "New Session")
          function EngineSwitcher({ wide, collapsed, children }) {
            useLocaleTick()
            const sid = activeSessionId()
            const activeEngine = useSessionEngine(ctx, sid)
            const isWide = wide !== undefined ? wide !== false : collapsed !== true
            const isBusy = Boolean(sid && switchingSessions.has(sid))
            if (!isWide) {
              const nextEngine = activeEngine === 'icode' ? 'dsh' : 'icode'
              return h('div', { className: 'di-stack di-narrow' },
                h('div', {
                  role: 'group',
                  'aria-label': bi('切换引擎', 'Switch engine'),
                  className: 'di-tabs di-tabs-compact',
                  'data-icode-switcher': '',
                },
                h('button', {
                  type: 'button',
                  'data-backend': activeEngine,
                  'aria-pressed': true,
                  disabled: isBusy,
                  title: activeEngine === 'icode'
                    ? bi('当前：iCode · 点击切换至 DSH（保留上下文）', 'Current: iCode · Click to switch to DSH (keeps context)')
                    : bi('当前：DSH · 点击切换至 iCode（自动注入上下文）', 'Current: DSH · Click to switch to iCode (auto-injects context)'),
                  onClick: () => void performSwitch(nextEngine),
                }, activeEngine === 'icode' ? 'iC' : 'DSH')),
                children)
            }
            return h('div', { className: 'di-stack' },
              h('div', {
                role: 'group',
                'aria-label': bi('切换引擎', 'Switch engine'),
                className: 'di-tabs',
                'data-icode-switcher': '',
              },
              ...[['dsh', 'DSH'], ['icode', 'iCode']].map(([id, label]) => h('button', {
                key: id,
                type: 'button',
                'data-backend': id,
                'aria-pressed': activeEngine === id,
                disabled: isBusy,
                title: id === 'dsh'
                  ? bi('切换至 DeepSeek Harness（保留上下文）', 'Switch to DeepSeek Harness (keeps context)')
                  : bi('切换至 iCode（自动注入上下文）', 'Switch to iCode (auto-injects context)'),
                onClick: () => void performSwitch(id),
              }, label))),
              children)
          }

          // [1] Session Header Engine Pill (always visible) + iCode Control Bar (on iCode sessions)
          function EnginePill({ engine, busy, onToggle }) {
            useLocaleTick()
            const isIcode = engine === 'icode'
            const label = isIcode
              ? bi('当前引擎：iCode · 点击切换至 DSH（保留上下文）', 'Active engine: iCode · Click to switch to DSH (keeps context)')
              : bi('当前引擎：DSH · 点击切换至 iCode（自动注入上下文）', 'Active engine: DSH · Click to switch to iCode (auto-injects context)')
            return h('button', {
              type: 'button',
              className: 'di-engine-pill',
              'data-engine': engine,
              'data-icode-engine-pill': '',
              disabled: busy,
              'aria-label': label,
              title: label,
              onClick: onToggle,
            },
            h('span', { className: 'di-engine-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'di-engine-label' }, isIcode ? 'iCode' : 'DSH'),
            h('span', { className: 'di-engine-swap', 'aria-hidden': 'true' }, '⇄'))
          }

          function HeaderActions({ sessionId, navigation }) {
            const engine = useSessionEngine(ctx, sessionId)
            const isBusy = Boolean(sessionId && switchingSessions.has(sessionId))
            return h('div', { className: 'di-header-cluster', 'data-engine': engine },
              h(EnginePill, {
                sessionId,
                engine,
                busy: isBusy,
                onToggle: () => void performSwitch(engine === 'icode' ? 'dsh' : 'icode', sessionId),
              }),
              engine === 'icode' && h(IcodeHeaderBar, { sessionId, navigation }))
          }

          function IcodeHeaderBar({ sessionId, navigation }) {
            useLocaleTick()
            useLayoutEffect(() => api.panel?.connectSession?.(sessionId, navigation), [sessionId, navigation])
            const barRef = useRef(null)
            const [tight, setTight] = useState(false)
            useLayoutEffect(() => {
              const el = barRef.current
              if (!el || typeof ResizeObserver !== 'function') return
              const pane = el.closest('header')
                || el.closest('[data-conversation-content]')
                || el.closest('[data-slot="conversation.session.header"]')
                || el.closest('main')
              if (!pane) return
              const sync = () => {
                const w = pane.clientWidth
                if (!w) return
                if (w < 780) el.dataset.compact = 'true'
                else delete el.dataset.compact
                const isTight = w < 620
                if (isTight) el.dataset.tight = 'true'
                else delete el.dataset.tight
                setTight(isTight)
              }
              const ro = new ResizeObserver(sync)
              ro.observe(pane)
              sync()
              return () => ro.disconnect()
            }, [])
            const [agents, setAgents] = useState([])
            const [currentAgent, setCurrentAgent] = useState('')
            const [mode, setMode] = useState('manual')
            const [switching, setSwitching] = useState(false)
            const [status, setStatus] = useState(() => (api.running.has(sessionId) ? tr('k0094') : ''))
            const [waiting, setWaiting] = useState(() => [...api.flows.values()].find(f => f.pending) || null)
            const [pendingCount, setPendingCount] = useState(() => api.pending.get(sessionId) || 0)
            const [branch, setBranch] = useState('')
            const [tools, setTools] = useState(null)
            const [hooks, setHooks] = useState(0)
            const [sandbox, setSandbox] = useState(null)

            useEffect(() => {
              let dead = false
              setBranch('')
              setTools(null)
              setHooks(0)
              setSandbox(null)
              setStatus(api.running.has(sessionId) ? tr('k0094') : '')
              if (!sessionId) return

              const applyHeaderMeta = data => {
                if (!data || data.missing) return
                if ('branch' in data) setBranch(data.branch || '')
                if ('toolCount' in data) setTools(data.toolCount ?? null)
                if ('hookCount' in data) setHooks(Number(data.hookCount || 0))
                const sb = parseSandboxMeta(data)
                if (sb) {
                  setSandbox(sb)
                  maybeWarnPartialSandbox(data)
                }
              }

              const applyBridgeState = state => {
                if (!state || typeof state !== 'object' || state.missing) return false
                const activeAgent = String(state.agent ?? state.defaultAgent ?? state.currentAgent ?? state.preset ?? '')
                const normalized = normalizeAgents(state.agents ?? state.presets, activeAgent)
                if (normalized.length) setAgents(normalized)
                if (activeAgent) setCurrentAgent(activeAgent)
                const rawMode = state.mode ?? state.defaultMode ?? state.approvalMode ?? state.approval
                if (rawMode) setMode(normalizeMode(rawMode))
                if ('pendingCount' in state && state.pendingCount != null) {
                  setPendingCount(Number(state.pendingCount || 0))
                }
                if (state.running) setStatus(prev => prev || tr('k0094'))
                if ('branch' in state || 'sandbox' in state || 'toolCount' in state || 'hookCount' in state) {
                  applyHeaderMeta(state)
                  return true
                }
                return state.bound === false
              }

              const readState = async () => {
                if (document.hidden || dead) return
                let gotHeaderMeta = false
                let gotAgents = false
                try {
                  const state = await api.request('bridge/state', { sessionId })
                  if (dead) return
                  if (state && typeof state === 'object' && !state.missing) {
                    if (Array.isArray(state.agents) && state.agents.length) gotAgents = true
                    gotHeaderMeta = applyBridgeState(state)
                  }
                } catch {
                  // bridge/state may not be ready yet.
                }
                if (dead) return
                if (!gotAgents) {
                  try {
                    const picker = await api.request('icode/picker', { sessionId, agents: true })
                    if (!dead && picker) {
                      const cur = String(picker.current || '')
                      const normalized = normalizeAgents(picker.items, cur)
                      if (normalized.length) setAgents(normalized)
                      if (cur) setCurrentAgent(cur)
                    }
                  } catch {}
                }
                if (dead || gotHeaderMeta) return
                try {
                  const data = await api.request('session/header', { sessionId })
                  if (!dead) applyHeaderMeta(data)
                } catch {}
              }

              void readState()
              const timer = setInterval(readState, 8000)
              const onRefresh = () => { void readState() }
              window.addEventListener('icode:bridge-state', onRefresh)
              window.addEventListener('icode:models-updated', onRefresh)
              return () => {
                dead = true
                clearInterval(timer)
                window.removeEventListener('icode:bridge-state', onRefresh)
                window.removeEventListener('icode:models-updated', onRefresh)
              }
            }, [sessionId])

            useEffect(() => {
              if (!sessionId) return
              api.current = sessionId
              const onStatus = e => {
                if (e.detail?.id !== sessionId) return
                if (e.detail.toolCount != null) setTools(e.detail.toolCount)
                else if (e.detail.hookCount != null) setHooks(e.detail.hookCount)
                else setStatus(e.detail.text || '')
              }
              const onWorkflow = () => setWaiting([...api.flows.values()].find(f => f.pending) || null)
              const onPending = () => setPendingCount(api.pending.get(sessionId) || 0)
              window.addEventListener('icode:status', onStatus)
              window.addEventListener('icode:workflow', onWorkflow)
              window.addEventListener('icode:pending', onPending)
              onWorkflow()
              onPending()
              return () => {
                window.removeEventListener('icode:status', onStatus)
                window.removeEventListener('icode:workflow', onWorkflow)
                window.removeEventListener('icode:pending', onPending)
                if (api.current === sessionId) api.current = undefined
              }
            }, [sessionId])

            const onAgentChange = async ev => {
              const next = ev.target.value
              if (!next || next === currentAgent) return
              const prev = currentAgent
              setCurrentAgent(next)
              setSwitching(true)
              try {
                const updated = await api.request('bridge/setAgent', { sessionId, agent: next })
                if (updated && typeof updated === 'object') {
                  if (updated.branch !== undefined) setBranch(updated.branch || '')
                  if (updated.toolCount !== undefined) setTools(updated.toolCount ?? null)
                  if (updated.hookCount !== undefined) setHooks(Number(updated.hookCount || 0))
                  const sb = parseSandboxMeta(updated)
                  if (sb) {
                    setSandbox(sb)
                    maybeWarnPartialSandbox(updated)
                  }
                }
                api.panel?.notify?.('Agent · ' + next)
              } catch (err) {
                setCurrentAgent(prev)
                api.panel?.error?.(err)
              } finally {
                setSwitching(false)
              }
            }

            const onModeChange = async ev => {
              const next = normalizeMode(ev.target.value)
              if (next === mode) return
              const prev = mode
              setMode(next)
              setSwitching(true)
              try {
                const updated = await api.request('bridge/setMode', { sessionId, mode: next })
                if (updated && typeof updated === 'object') {
                  if (updated.branch !== undefined) setBranch(updated.branch || '')
                  if (updated.toolCount !== undefined) setTools(updated.toolCount ?? null)
                  if (updated.hookCount !== undefined) setHooks(Number(updated.hookCount || 0))
                  const sb = parseSandboxMeta(updated)
                  if (sb) {
                    setSandbox(sb)
                    maybeWarnPartialSandbox(updated)
                  }
                }
                const modeNames = { manual: tr('k0798'), auto: tr('k0799'), bypass: tr('k0357') }
                api.panel?.notify?.(tr('k0631') + ' · ' + modeNames[next])
              } catch (err) {
                setMode(prev)
                api.panel?.error?.(err)
              } finally {
                setSwitching(false)
              }
            }

            const baseShieldTitle = sandbox?.active ? tr('k0095') : sandbox?.warning ? tr('k0096') : tr('k0097')
            const shieldTitle = baseShieldTitle
              + (sandbox?.mechanism ? ' (' + sandbox.mechanism + ')' : '')
              + (sandbox?.warning && sandbox?.reasons?.length ? ' · ' + sandbox.reasons.join('; ') : '')
            const agentList = agents.length ? agents : [{ id: currentAgent || 'Code', label: currentAgent || 'Code' }]

            return h('div', { ref: barRef, className: 'di-header-bar di-state', 'data-icode-header': '' },
              // iCode Agent selector
              h('select', {
                className: 'di-header-select',
                'aria-label': tr('k0267'),
                title: 'iCode Agent',
                value: currentAgent || agentList[0].id,
                disabled: switching,
                onChange: onAgentChange,
              }, agentList.map(item => h('option', { key: item.id, value: item.id }, item.label))),

              // iCode Approval Mode selector
              h('select', {
                className: 'di-header-select',
                'data-mode': mode,
                'aria-label': tr('k0631'),
                title: tr('k0631'),
                value: mode,
                disabled: switching,
                onChange: onModeChange,
              },
              h('option', { value: 'manual' }, tr('k0798')),
              h('option', { value: 'auto' }, tr('k0799')),
              h('option', { value: 'bypass' }, tr('k0357'))),

              // Git branch badge
              branch && h('span', { className: 'di-branch', title: 'Git · ' + branch },
                h(ui.IconGitBranchOutlineRegular, { size: 14 }), branch),

              // Sandbox shield button
              sandbox && h('button', {
                type: 'button',
                className: 'di-shield',
                title: shieldTitle,
                'aria-label': shieldTitle,
                'data-state': sandbox.active ? 'active' : sandbox.warning ? 'warning' : 'off',
                onClick: () => api.panel?.open('sandbox', { sessionId }),
              },
              h(ui.IconShieldOutlineRegular, { size: 16 }),
              sandbox.warning && h('span', null, tr('k0098'))),

              // Hooks count badge
              hooks > 0 && h('button', {
                type: 'button',
                className: 'di-hook-live',
                title: tr('k0099'),
                onClick: () => api.panel?.open('hookLog', { sessionId }),
              }, tr('k0100') + hooks),

              // Workflow alert badge (when a workflow awaits confirmation)
              waiting && h('button', {
                type: 'button',
                className: 'di-header-action di-workflow-alert',
                title: tr('k0102'),
                onClick: () => api.panel?.open('workflow', { sessionId, key: waiting.key }),
              },
              h(ui.IconHubOutlineRegular, { size: 15 }),
              h('span', null, tr('k0102'))),

              // Quick Action: Diff (/diff)
              h('button', {
                type: 'button',
                className: 'di-header-action',
                title: bi('改动审阅 (/diff)', 'Diff review (/diff)'),
                'aria-label': bi('改动审阅', 'Diff review'),
                onClick: () => api.panel?.open('diff', { sessionId }),
              },
              h(ui.IconFilesDiffOutlineRegular, { size: 15 }),
              h('span', null, bi('改动', 'Diff'))),

              // Quick Action: Btw (/btw)
              h('button', {
                type: 'button',
                className: 'di-header-action',
                title: tr('k0625') + ' (/btw)',
                'aria-label': tr('k0625'),
                onClick: () => api.panel?.open('btw', { sessionId }),
              },
              h(ui.IconQuestionOutlineRegular, { size: 15 }),
              h('span', null, tr('k0625'))),

              // Quick Action: Runtime / Tools / Pending status (/runtime | /tasks | /requests)
              h('button', {
                type: 'button',
                className: 'di-status',
                'data-runtime': !pendingCount && !status ? '' : undefined,
                title: pendingCount ? tr('k0101') : status ? tr('k0103') : tr('k0104'),
                onClick: () => pendingCount
                  ? api.panel?.open('requests', { sessionId })
                  : api.panel?.open(status ? 'tasks' : 'runtime', { sessionId }),
              }, pendingCount
                ? tr('k0105') + pendingCount
                : status || (tools == null ? tr('k0106') : (tight ? tools + bi(' 工具', ' tools') : tools + tr('k0107')))))
          }

          // [2] Right Sidebar Docked Tabs (icode-btw & icode-diff)
          function DockedSideView({ sessionId, page, tabId, controller }) {
            const host = useRef(null)
            useLayoutEffect(() => api.panel?.dock(host.current, page, sessionId, () => controller.close(tabId)),
              [sessionId, page, tabId, controller])
            return h('div', { className: 'di-main-host', ref: host })
          }

          function SideView({ sessionId, useTabInfo, page, controller }) {
            useLocaleTick()
            const { tab } = useTabInfo()
            const isIcode = useIsIcodeSession(ctx, sessionId)
            const isBusy = Boolean(sessionId && switchingSessions.has(sessionId))
            if (!isIcode) {
              return h('div', { className: 'di-main-host di-empty-hint' },
                h('div', { className: 'di-empty-card' },
                  h('strong', null, sideGuide[page]?.title?.() || page),
                  h('p', null, bi(
                    '当前会话未运行在 iCode 引擎下。切换至 iCode 后即可使用此面板，并自动继承当前对话上下文。',
                    'This session is not running on iCode. Switch to iCode to use this panel with your conversation context preserved.'
                  )),
                  h('button', {
                    type: 'button',
                    className: 'di-switch-cta',
                    disabled: isBusy,
                    onClick: () => void performSwitch('icode', sessionId),
                  }, isBusy
                    ? bi('正在切换至 iCode…', 'Switching to iCode…')
                    : bi('切换当前会话至 iCode', 'Switch this session to iCode'))))
            }
            return h(DockedSideView, { sessionId, page, tabId: tab.id, controller })
          }

          function SideTitle({ useTabInfo, page }) {
            const { tab } = useTabInfo()
            const title = useRef(null)
            useLayoutEffect(() => {
              const chip = title.current?.closest('[data-dockkit-tab]')
              const strip = chip?.closest('[data-dockkit-strip-tabs]')
              if (!strip) return
              const resize = new ResizeObserver(() => {
                if (chip.ariaSelected === 'true' && strip.scrollWidth > strip.clientWidth) {
                  chip.scrollIntoView({ behavior: 'instant', inline: 'nearest', block: 'nearest', container: 'nearest' })
                }
              })
              resize.observe(strip)
              resize.observe(chip)
              return () => resize.disconnect()
            }, [])
            return h('span', { ref: title, className: 'di-tab-title' },
              h(pageIcons[page], { size: 15 }),
              h('span', null, tab.title))
          }

          // [3] Conversation Views (icode-trajectory & icode-tasks)
          function DockedConversationView({ sessionId, page }) {
            const host = useRef(null)
            useLayoutEffect(() => api.panel?.conversation(host.current, page, sessionId), [sessionId, page])
            return h('div', { className: 'di-conversation-host', ref: host })
          }

          function ConversationView({ sessionId, page }) {
            useLocaleTick()
            const isIcode = useIsIcodeSession(ctx, sessionId)
            const isBusy = Boolean(sessionId && switchingSessions.has(sessionId))
            if (!isIcode) {
              return h('div', { className: 'di-conversation-host di-empty-hint' },
                h('div', { className: 'di-empty-card' },
                  h('strong', null, page === 'trajectory'
                    ? bi('iCode 轨迹', 'iCode Trajectory')
                    : bi('iCode 任务', 'iCode Tasks')),
                  h('p', null, bi(
                    '当前会话未运行在 iCode 引擎下。切换至 iCode 后即可查看执行轨迹与运行任务，并自动继承当前对话上下文。',
                    'This session is not running on iCode. Switch to iCode to view trajectory and tasks with your conversation context preserved.'
                  )),
                  h('button', {
                    type: 'button',
                    className: 'di-switch-cta',
                    disabled: isBusy,
                    onClick: () => void performSwitch('icode', sessionId),
                  }, isBusy
                    ? bi('正在切换至 iCode…', 'Switching to iCode…')
                    : bi('切换当前会话至 iCode', 'Switch this session to iCode'))))
            }
            return h(DockedConversationView, { sessionId, page })
          }

          // [4] User Message Action: Rollback (/rollback, ONLY on agentPreset === 'icode')
          function UndoTurn({ sessionId, messageId }) {
            useLocaleTick()
            const isIcode = useIsIcodeSession(ctx, sessionId)
            if (!isIcode || !messageId) return null
            return h(ui.Tooltip, { label: tr('k0126'), side: 'bottom' },
              h('button', {
                type: 'button',
                className: 'di-revert',
                'aria-label': tr('k0127'),
                onClick: () => api.panel?.open('rollback', { sessionId, messageId }),
              }, h(Icon, { path: 'M4 10h10a6 6 0 0 1 0 12h-4M9 5l-5 5 5 5' })))
          }

          // [5] Floating Companion: iCode Buddy (/buddy, ONLY on agentPreset === 'icode')
          function BuddyOverlay(props) {
            const sessionId = props?.sessionId || ''
            const isIcode = useIsIcodeSession(ctx, sessionId)
            if (!isIcode || !api.buddyFloat) return null
            return h(Buddy, { sessionId })
          }

          function Buddy({ sessionId }) {
            useLocaleTick()
            const { createPortal } = require('react-dom')
            const anchor = useRef(null)
            const pet = useRef(null)
            const [buddy, setBuddy] = useState(null)
            useLayoutEffect(() => api.buddyFloat.mount(pet.current, anchor.current), [])
            useLayoutEffect(() => api.buddyFloat.animate(pet.current?.querySelector('img'), buddy), [buddy])
            useEffect(() => {
              const events = new AbortController()
              const opts = { signal: events.signal }
              let version = 0
              let timer
              const sync = () => {
                clearTimeout(timer)
                if (document.hidden || !isIcodeSession(sessionId)) return
                const token = ++version
                timer = setTimeout(async () => {
                  try {
                    const detail = await api.request('icode/buddy', sessionId ? { sessionId } : {})
                    if (token === version) window.dispatchEvent(new CustomEvent('icode:buddy', { detail }))
                  } catch { /* optional companion */ }
                }, 40)
              }
              window.addEventListener('icode:buddy', e => {
                version++
                clearTimeout(timer)
                setBuddy(e.detail)
              }, opts)
              window.addEventListener('focus', sync, opts)
              document.addEventListener('visibilitychange', sync, opts)
              sync()
              return () => { version++; clearTimeout(timer); events.abort() }
            }, [sessionId])
            const active = !!buddy?.name
            const title = active
              ? buddy.name + ' · Lv. ' + buddy.level + (buddy.muted ? tr('k0112') : '') + tr('k0113')
              : tr('k0114')
            const button = h('button', {
              type: 'button',
              ref: pet,
              className: 'di-pet' + (active ? ' di-buddy' : ''),
              title: title + tr('k0115'),
              'aria-label': active ? title : tr('k0084'),
              'aria-haspopup': 'dialog',
              onClick: () => api.panel?.open('buddy', sessionId ? { sessionId } : {}),
            },
            active && buddy.icon
              ? h('img', { src: buddy.icon, alt: '', draggable: false, className: 'di-portrait' })
              : h(Icon, { path: 'M5 9 4 3l5 3a10 10 0 0 1 6 0l5-3-1 6a9 9 0 1 1-14 0Zm4 2v1m6-1v1m-4 3h2' }))
            return h('span', { hidden: true, ref: anchor, 'data-di-anchor': 'buddy' }, createPortal(button, document.body))
          }

          // [6] Model Picker Actions (/models & /agents inside DSH's native model menu)
          function ModelActions({ dismiss, sessionId }) {
            useLocaleTick()
            const manage = (page, label, key, icon) => h('button', {
              type: 'button',
              className: 'di-model-action',
              role: 'menuitem',
              onClick: () => {
                dismiss?.()
                void api.panel?.open(page, sessionId ? { sessionId } : {})
              },
            }, h(icon, { size: 16 }), label, h('kbd', null, key))
            return h('div', { className: 'di-model-actions' },
              manage('models', bi('iCode 模型管理', 'iCode Models'), 'F4', ui.IconSlidersTwoOutlineRegular),
              manage('agents', bi('iCode Agent 管理', 'iCode Agents'), 'F2', ui.IconAgentPresetOutlineRegular))
          }

          // [8a] Main Panel Host for all full iCode management pages
          function MainView() {
            const host = useRef(null)
            useLayoutEffect(() => api.panel?.attach(host.current), [])
            return h('div', { className: 'di-main-host', ref: host })
          }

          // [8b] Sidebar Footer Action: compact iCode menu button with live workflow badge
          function Footer({ wide }) {
            useLocaleTick()
            const [open, setOpen] = useState(false)
            const [flowCount, setFlowCount] = useState(() => api.flows?.size || 0)
            const [flowWaiting, setFlowWaiting] = useState(() => [...(api.flows?.values() || [])].some(f => f.pending))
            const trigger = useRef(null)

            useEffect(() => {
              const hide = () => setOpen(false)
              const syncFlows = () => {
                const list = [...(api.flows?.values() || [])]
                setFlowCount(list.length)
                setFlowWaiting(list.some(f => f.pending))
              }
              window.addEventListener('icode:view', hide)
              window.addEventListener('icode:workflow', syncFlows)
              syncFlows()
              return () => {
                window.removeEventListener('icode:view', hide)
                window.removeEventListener('icode:workflow', syncFlows)
              }
            }, [])

            const select = id => {
              setOpen(false)
              trigger.current?.focus()
              if (api.panel?.active() === id) api.panel.close()
              else void api.panel?.open(id)
            }

            const workflowLabel = flowCount > 0
              ? tr('k0109') + ' (' + flowCount + (flowWaiting ? ' · !' : '') + ')'
              : tr('k0109')

            const items = [
              { id: 'workflow', label: workflowLabel, icon: h(ui.IconHubOutlineRegular, { size: 14 }) },
              { id: 'sessions', label: bi('历史 iCode 会话', 'iCode Sessions'), icon: h(ui.IconClockOutlineRegular, { size: 14 }) },
              { type: 'separator', id: 'sep-profiles' },
              { id: 'models', label: bi('iCode 模型', 'iCode Models'), icon: h(ui.IconSlidersTwoOutlineRegular, { size: 14 }), shortcut: { keys: ['F4'] } },
              { id: 'agents', label: bi('iCode Agent', 'iCode Agents'), icon: h(ui.IconAgentPresetOutlineRegular, { size: 14 }), shortcut: { keys: ['F2'] } },
              { type: 'separator', id: 'sep-extensions' },
              { id: 'plugins', label: tr('k0111'), icon: h(ui.IconPluginPinwheelOutlineRegular, { size: 14 }) },
              { id: 'mcp', label: 'MCP', icon: h(ui.IconCordisPluginOutlineRegular, { size: 14 }) },
              { id: 'skills', label: tr('k0406'), icon: h(ui.IconChecklistOutlineRegular, { size: 14 }) },
              { id: 'hooks', label: 'Hooks', icon: h(ui.IconLinkOutlineRegular, { size: 14 }) },
              { id: 'sandbox', label: tr('k0632'), icon: h(ui.IconShieldOutlineRegular, { size: 14 }) },
              { id: 'tools', label: tr('k0117'), icon: h(ui.IconCodeOutlineRegular, { size: 14 }) },
              { type: 'separator', id: 'sep-settings' },
              {
                id: 'settings',
                label: tr('k0116'),
                icon: h(ui.IconSettingsOutlineRegular, { size: 14 }),
                shortcut: { keys: ['Ctrl', 'Alt', ','], aria: 'Control+Alt+,' },
              },
              { type: 'separator', id: 'sep-inspect' },
              { id: 'hookLog', label: tr('k0118'), icon: h(ui.IconLinkOutlineRegular, { size: 14 }) },
              { id: 'debug', label: tr('k0119'), icon: h(ui.IconInspectOutlineRegular, { size: 14 }) },
              { id: 'diagnostics', label: bi('诊断', 'Diagnostics'), icon: h(ui.IconTerminalOutlineRegular, { size: 14 }), shortcut: { keys: ['F6'] } },
              { id: 'guide', label: tr('k0121'), icon: h(ui.IconBrowseOutlineRegular, { size: 14 }), shortcut: { keys: ['F8'] } },
            ]

            return h('div', { className: 'di-footer-menu' + (wide ? '' : ' di-narrow') },
              h(ui.Menu, {
                open,
                side: 'top',
                portal: true,
                autoFocus: true,
                className: 'di-more-anchor',
                listClassName: 'di-more-list',
                anchor: h('button', {
                  ref: trigger,
                  type: 'button',
                  className: 'di-side-button di-footer-trigger',
                  title: flowCount > 0 ? 'iCode · ' + workflowLabel : 'iCode',
                  'aria-label': 'iCode',
                  'aria-haspopup': 'menu',
                  'aria-expanded': open,
                  onClick: () => setOpen(v => !v),
                },
                h(ui.IconCodeOutlineRegular, { size: 16 }),
                wide && bi('iCode 面板', 'iCode Hub'),
                wide && flowCount > 0 && h('span', {
                  className: 'di-footer-badge',
                  'data-waiting': flowWaiting ? 'true' : undefined,
                }, String(flowCount)),
                !wide && flowCount > 0 && h('span', {
                  className: 'di-footer-dot',
                  'data-waiting': flowWaiting ? 'true' : undefined,
                })),
                items,
                onClose: () => setOpen(false),
                onSelect: select,
              }))
          }

          // =========================================================================
          // Slot & Service Registrations (all official DSH 0.4 extension points)
          // =========================================================================

          // [0] Top-left [ DSH | iCode ] Engine Switcher (sidebar.session.action)
          injectSlot('sidebar.session.action', () => ctx.slots.register({
            name: 'sidebar.session.action',
            id: 'dsh-icode-switcher',
            order: 0,
          }, EngineSwitcher))

          // [9] Plugin Config Page (ToolsConfigPage)
          injectSlot('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config',
            key: 'dsh-icode#dsh-icode',
          }, ToolsConfigPage))

          // [1] Session Header iCode Control Bar
          injectSlot('conversation.session.header.actions', () => {
            let headerSlot
            try {
              headerSlot = typeof ctx.slots.entriesOfSlot === 'function'
                ? ctx.slots.entriesOfSlot('conversation.session.header')?.[0]
                : undefined
            } catch (error) {
              report('slots.entriesOfSlot', tr('k0212') + (error?.message || error))
            }
            return ctx.slots.register({
              name: 'conversation.session.header.actions',
              id: 'dsh-icode-header',
              order: -9,
              store: headerSlot?.store,
              inject: (sessionId, actions) => ({
                navigation: typeof headerSlot?.inject === 'function'
                  ? headerSlot.inject(sessionId, actions)
                  : undefined,
              }),
            }, HeaderActions)
          })

          // [2] Right Sidebar Tabs (icode-btw & icode-diff)
          ctx.inject(['sidebarRightTabs', 'sidebarRight'], scope => {
            const rightTabs = scope.sidebarRightTabs
            if (typeof rightTabs?.register !== 'function') {
              report('sidebarRightTabs', tr('k0192'))
              return
            }
            for (const [page, entry] of Object.entries(sideGuide)) {
              const kind = 'icode-' + page
              const controller = scope.sidebarRight
              const title = entry.title
              try {
                scope.effect(() => rightTabs.register({
                  id: kind,
                  kind,
                  title,
                  guide: [{ id: page, title, order: entry.order, description: entry.description, icon: entry.icon }],
                }), 'dsh-icode: ' + kind)
              } catch (error) {
                report('sidebarRightTabs.' + kind, tr('k0193') + (error?.message || error) + tr('k0194'))
              }
              injectSlot('sidebar.right.pane.tab', () => ctx.slots.register({
                name: 'sidebar.right.pane.tab',
                key: kind,
                inject: () => ({ page, controller }),
              }, SideView))
              injectSlot('sidebar.right.pane.tab.title', () => ctx.slots.register({
                name: 'sidebar.right.pane.tab.title',
                key: kind,
                inject: () => ({ page }),
              }, SideTitle))
            }
          })

          // [3] Conversation Views (icode-trajectory & icode-tasks)
          const conversationViews = [
            ['trajectory', () => bi('iCode 轨迹', 'iCode Trajectory')],
            ['tasks', () => bi('iCode 任务', 'iCode Tasks')],
          ]
          for (const [i, [page, label]] of conversationViews.entries()) {
            injectSlot('conversation.view', () => ctx.slots.register({
              name: 'conversation.view',
              id: 'icode-' + page,
              order: i + 1,
              label,
              inject: () => ({ page }),
            }, ConversationView))
          }

          // [4] User Message Action: Rollback (/rollback)
          injectSlot('conversation.chat.user-actions', () => ctx.slots.register({
            name: 'conversation.chat.user-actions',
            id: 'dsh-icode-rollback',
            order: 30,
          }, UndoTurn))

          // [5] Floating Companion: iCode Buddy (/buddy)
          injectSlot('conversation.input.overlay', () => ctx.slots.register({
            name: 'conversation.input.overlay',
            id: 'dsh-icode-buddy',
            order: -100,
          }, BuddyOverlay))

          // [6] Model Picker Actions (/models & /agents)
          injectSlot('conversation.input.model.options', () => ctx.slots.register({
            name: 'conversation.input.model.options',
            id: 'dsh-icode-profiles',
            order: 60,
          }, ModelActions))

          // [7] Context Menus (session & sessionHeader, ONLY on agentPreset === 'icode')
          for (const [id, Component] of Object.entries(pageIcons)) {
            injectSlot('contextMenu.icon', () => ctx.slots.register({
              name: 'contextMenu.icon',
              key: 'dsh-icode.' + id,
            }, Component))
          }
          ctx.inject(['contextMenus'], scope => {
            const menus = scope.contextMenus
            if (typeof menus?.register !== 'function') {
              report('contextMenus', tr('k0186'))
              return
            }
            const registerMenu = (target, entries) => {
              try {
                return scope.effect(() => menus.register({
                  id: 'dsh-icode.' + target,
                  target,
                  order: 250,
                  resolve: ({ sessionId }) => isIcodeSession(sessionId)
                    ? entries(sessionId).map(([id, label], index) => ({
                      id,
                      label,
                      icon: { key: 'dsh-icode.' + id },
                      separatorBefore: index === 0,
                      run: () => void api.panel?.open(id, { sessionId }),
                    }))
                    : [],
                }), 'dsh-icode: ' + target + ' actions')
              } catch (error) {
                report('contextMenus.' + target, tr('k0187') + (error?.message || error) + tr('k0188'))
              }
            }
            registerMenu('session', () => [
              ['access', tr('k0190')],
              ['diff', bi('改动审阅', 'Diff review')],
              ['btw', tr('k0625')],
            ])
            registerMenu('sessionHeader', () => [
              ['usage', tr('k0629')],
              ['fold', tr('k0644')],
              ['runtime', tr('k0106')],
              ['export', tr('k0647')],
            ])
          })

          // [8a] Main Panel slot for full management pages
          if (api.panel?.key) {
            injectSlot('main', () => ctx.slots.register({
              name: 'main',
              key: api.panel.key,
            }, MainView))
          }

          // [8b] Sidebar Footer Action (compact iCode menu)
          injectSlot('sidebar.footer.action', () => ctx.slots.register({
            name: 'sidebar.footer.action',
            id: 'dsh-icode-footer',
            order: 100,
          }, Footer))

          // Session panel todos activity (scoped inside sidebar.js to iCode sessions)
          if (api.sidebar?.observe) {
            ctx.inject(['sessionPanelActivities'], scope => {
              const activities = scope.sessionPanelActivities
              if (typeof activities?.register !== 'function') {
                report('sessionPanelActivities', tr('k0180'))
                return
              }
              try {
                scope.effect(() => activities.register({
                  id: 'icode-todos',
                  order: 250,
                  title: () => tr('k0181'),
                  observe: api.sidebar.observe,
                }), 'dsh-icode: session todos')
              } catch (error) {
                report('sessionPanelActivities', tr('k0182') + (error?.message || error) + tr('k0183'))
              }
            })
            injectSlot('conversation.session.panel.activity.icon', () => ctx.slots.register({
              name: 'conversation.session.panel.activity.icon',
              key: 'icode-todos',
            }, ui.IconChecklistOutlineRegular))
          }

          // Optional workspaceFiles service reference for draft previews
          ctx.inject(['remote', 'remote:workspaceFiles'], scope => {
            api.workspaceFiles = scope.remote.workspaceFiles
            scope.on('dispose', () => { delete api.workspaceFiles })
          })

          // Composer stat popover links (guarded inside panel.js to iCode sessions)
          if (typeof api.panel?.linkStats === 'function') {
            ctx.effect(api.panel.linkStats, 'dsh-icode: composer stat report links')
          }

          // Official slash command UI result handling (scoped to iCode sessions)
          if (typeof ctx.on === 'function') {
            ctx.effect(() => ctx.on('command/executed', (sessionId, name, result) => {
              if (!isIcodeSession(sessionId)) return
              if (name === 'permission' || (name === 'export' && result?.kind === 'success')) return
              return api.panel?.handle?.(result)
            }), 'dsh-icode: command UI handler')
          }

          // Bind official DSH layout / uiWorkspace / sessions services cleanly (ZERO patches!)
          ctx.inject(['sessions', 'uiWorkspace', 'layout'], scope => {
            sessionsRef = scope.sessions
            uiWorkspaceRef = scope.uiWorkspace

            scope.effect(() => {
              const list = scope.sessions?.list
              if (typeof list?.subscribe !== 'function') return () => {}
              syncFromSessionsSnapshot()
              return list.subscribe(syncFromSessionsSnapshot)
            }, 'dsh-icode: follow sessions.list preset changes')

            scope.effect(() => {
              const info = scope.layout?.panelInfo
              if (typeof info?.subscribe !== 'function' || typeof info?.getSnapshot !== 'function') {
                report('layout.panelInfo', tr('k0198'))
                return () => {}
              }
              return info.subscribe(() => {
                if (info.getSnapshot()?.activePanelId !== api.panel?.key) api.panel?.leftMain?.()
              })
            }, 'dsh-icode: follow panel navigation')

            scope.effect(() => {
              const selection = scope.uiWorkspace?.selection
              if (typeof selection?.subscribe !== 'function') {
                report('uiWorkspace.selection', tr('k0199'))
                return () => {}
              }
              return selection.subscribe(() => {
                api.panel?.selectionChanged?.()
                notifyPresetListeners()
              })
            }, 'dsh-icode: follow session selection')

            scope.effect(() => {
              const onReset = ev => {
                const id = ev?.detail?.id || ev?.detail?.sessionId
                if (!id || !isIcodeSession(id)) return
                if (typeof scope.sessions?.retainAgentScope !== 'function' ||
                    typeof scope.sessions?.binding !== 'function') return
                let ref
                try {
                  ref = scope.sessions.retainAgentScope(id)
                  const { session } = scope.sessions.binding(id) || {}
                  if (typeof session?.projections?.clear === 'function' && typeof session?.resync === 'function') {
                    session.projections.clear()
                    session.resync().catch(err => api.panel?.error?.(err))
                  }
                } catch (error) {
                  report('sessions.projection', tr('k0202') + (error?.message || error))
                } finally {
                  ref?.release?.()
                }
              }
              window.addEventListener('icode:history-reset', onReset)
              return () => window.removeEventListener('icode:history-reset', onReset)
            }, 'dsh-icode: resync session on history reset')

            api.panel?.bind?.({
              layout: scope.layout,
              active: () => scope.uiWorkspace?.selection?.getSnapshot?.()?.sessionId || api.current || '',
              async select(id) {
                let refreshed = true
                if (typeof scope.sessions?.refresh === 'function') {
                  try { await scope.sessions.refresh() } catch (error) {
                    refreshed = false
                    report('sessions.refresh', tr('k0203') + (error?.message || error) + tr('k0204'))
                  }
                } else {
                  refreshed = false
                  report('sessions.refresh', tr('k0205'))
                }
                if (typeof scope.uiWorkspace?.openSession === 'function') {
                  try {
                    scope.uiWorkspace.openSession(id)
                  } catch (error) {
                    report('uiWorkspace.openSession', tr('k0206') + (error?.message || error) + tr('k0207'))
                    return { opened: false, refreshed, id }
                  }
                  return { opened: true, refreshed, id }
                }
                report('uiWorkspace.openSession', tr('k0208'))
                return { opened: false, refreshed, id }
              },
              service: key => scope.get(key),
            })
          })
        },
      }
    },
  })
})()
