/**
 * Perception panel. One sidebar entry opens a page that binds perception to a
 * workspace and a session and shows the few settings the user owns.
 *
 * The Host owns the engine. This module fetches its state from
 * `/perception/state`, sends every change to `/perception/request`, and renders
 * what the engine reported, never what was clicked. Before a binding the page
 * holds one action; after a binding it has the binding, the engine, and the
 * sources.
 */
window.__ModuleLoader__.load({
  id: 'dsh-perception',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React
    const h = React.createElement

    const NS = 'perception'
    const PANEL_ID = 'perception'
    const STATE_URL = '/perception/state'
    const REQUEST_URL = '/perception/request'
    const POLL_MS = 1200
    const NEW_SESSION = '__new__'

    const en = {
      panel: 'Perception',
      title: 'Perception',
      subtitle: 'Wakes the bound session when a source has something to say.',
      notBoundTitle: 'Not bound',
      notBoundBody: 'Perception samples the sources in one skill folder and delivers what they observe to one session. Bind a workspace and a session to start.',
      bindAction: 'Bind workspace and session',
      loading: 'Reading perception…',
      connectionFailed: 'Could not reach the perception engine.',
      retry: 'Retry',
      dismiss: 'Dismiss',
      waiting: 'Waiting for the engine…',
      binding: 'Binding',
      bindingHelp: 'Perception delivers into this session only.',
      workspace: 'Workspace',
      session: 'Session',
      open: 'Open',
      change: 'Change',
      unbind: 'Unbind',
      untitled: 'Untitled',
      engine: 'Engine',
      engineHelp: 'The loop that reconciles, samples, and delivers. This switch exists only on this page.',
      engineSwitch: 'Enabled',
      engineOn: 'On',
      engineOff: 'Off',
      engineClosing: 'Closing after this phase…',
      interrupt: 'Interrupt the running turn',
      interruptHelp: 'When the session is busy, deliver immediately as a steering message. Off by default.',
      tickInterval: 'Tick interval',
      tickIntervalHelp: '1 to 120 minutes. A change taken during an activation applies from the next one.',
      minutes: 'minutes',
      sources: 'Sources',
      sourcesHelp: 'The agent adds and edits sources in the perception skill. The switch is the only control here.',
      sourcesEmpty: 'No sources yet. Ask the agent to add one in the perception skill.',
      capacity: 'Capacity',
      observations: 'observations',
      sourceSwitch: 'Enable this source',
      dialogBindTitle: 'Bind perception',
      dialogChangeTitle: 'Change the binding',
      dialogBindBody: 'Choose the workspace and the session perception should serve. They are bound together, and nothing runs before Confirm.',
      dialogChangeBody: 'Choose the workspace and the session perception should serve. Changing the pair closes the engine first.',
      dialogWorkspace: 'Workspace',
      dialogSession: 'Session',
      selectSession: 'Select a session',
      selectWorkspace: 'Select a workspace',
      newSession: 'New session',
      newSessionHint: 'Creates a blank session in this workspace and binds it. Perception’s first delivery gives it its first turn.',
      dialogCancel: 'Cancel',
      dialogBindConfirm: 'Bind',
      dialogChangeConfirm: 'Change',
      dialogWorking: 'Binding…',
      dialogBusyHint: 'The engine first finishes the phase in flight. A running sample can take up to one tick interval.',
      dialogNoWorkspaces: 'No workspace is registered yet. Add one in the sidebar first.',
      dialogNoSessions: 'This workspace has no session to bind. Choose “New session”.',
      loadingWorkspaces: 'Reading workspaces…',
      loadingSessions: 'Reading sessions…',
      unbindTitle: 'Unbind perception?',
      unbindBody: 'The perception folder is removed from the project and its in-memory buffers are dropped. The snapshot stays in the harness home.',
      unbindCancel: 'Keep binding',
      unbindConfirm: 'Unbind',
      unbinding: 'Unbinding…',
      invalidTick: 'Enter a whole number from 1 to 120.',
      requestFailed: 'The request was refused.',
      errorTransport: 'The request could not reach the Host.',
      errorEngineRunning: 'The engine is still running. Close it first.',
      errorEngineClosing: 'The engine is closing. Wait for it to stop.',
      errorBindingLost: 'The bound workspace or session is gone. Bind again.',
      errorNotBound: 'Bind a workspace and a session first.',
      errorUnknownSource: 'That source is no longer accepted. The next activation shows the current list.',
      errorInvalidValue: 'The value is outside the accepted range.',
      errorWorkspaceMissing: 'The workspace is missing, or its main directory is gone.',
      errorSessionMissing: 'The session is missing.',
      errorSessionArchived: 'The session is archived. Unarchive it or choose another.',
      errorSubagentSession: 'A subagent session cannot be bound. Choose a main session.',
      errorSessionNotInWorkspace: 'The session is not in the selected workspace.',
      errorRootMismatch: 'The session does not resolve the same project root as the workspace main directory.',
      errorInternal: 'The Host could not complete the request.',
      errorDisposed: 'Perception is shutting down.',
      errorInvalidRequest: 'The page sent an incomplete request.',
      errorCreateSession: 'Could not create a session in this workspace.',
      errorOpenSession: 'Could not open the bound session.',
    }

    const zh = {
      panel: '感知',
      title: '感知',
      subtitle: '当来源有内容时，唤醒绑定的会话。',
      notBoundTitle: '尚未绑定',
      notBoundBody: '感知会按固定节拍采样一个技能目录中的来源，把这些观测送达一个会话。绑定一个工作区和一个会话来开始。',
      bindAction: '绑定工作区与会话',
      loading: '正在读取感知状态…',
      connectionFailed: '无法连接感知引擎。',
      retry: '重试',
      dismiss: '关闭',
      waiting: '正在等待引擎…',
      binding: '绑定',
      bindingHelp: '感知只把观测送达这个会话。',
      workspace: '工作区',
      session: '会话',
      open: '打开',
      change: '更改',
      unbind: '解除绑定',
      untitled: '未命名',
      engine: '引擎',
      engineHelp: '负责镜像、采样与送达的循环。这个开关只存在于本页面。',
      engineSwitch: '启用',
      engineOn: '已开启',
      engineOff: '已关闭',
      engineClosing: '当前阶段结束后关闭…',
      interrupt: '打断进行中的轮次',
      interruptHelp: '会话忙碌时，立即以引导消息送达。默认关闭。',
      tickInterval: '巡检间隔',
      tickIntervalHelp: '1 到 120 分钟。在一次激活进行中做出的更改从下一次激活开始生效。',
      minutes: '分钟',
      sources: '来源',
      sourcesHelp: '来源由智能体在感知技能目录里添加和编辑。这里的开关是唯一的控制项。',
      sourcesEmpty: '还没有来源。让智能体在感知技能里添加一个。',
      capacity: '容量',
      observations: '条观测',
      sourceSwitch: '启用这个来源',
      dialogBindTitle: '绑定感知',
      dialogChangeTitle: '更改绑定',
      dialogBindBody: '选择感知要服务的工作区和会话。它们一起构成绑定，确认之前不会发生任何更改。',
      dialogChangeBody: '选择感知要服务的工作区和会话。更改这一对会先关闭引擎。',
      dialogWorkspace: '工作区',
      dialogSession: '会话',
      selectSession: '选择一个会话',
      selectWorkspace: '选择一个工作区',
      newSession: '新建会话',
      newSessionHint: '在这个工作区创建一个空白会话并绑定。感知的第一次送达会给它第一个轮次。',
      dialogCancel: '取消',
      dialogBindConfirm: '绑定',
      dialogChangeConfirm: '更改',
      dialogWorking: '正在绑定…',
      dialogBusyHint: '引擎会先结束正在进行的阶段。卡住的采样最多可能等待一个巡检间隔。',
      dialogNoWorkspaces: 'Host 还没有注册工作区。先在左侧添加一个目录。',
      dialogNoSessions: '这个工作区还没有可绑定的会话。选择「新建会话」。',
      loadingWorkspaces: '正在读取工作区…',
      loadingSessions: '正在读取会话…',
      unbindTitle: '解除感知绑定？',
      unbindBody: '项目中的感知目录会被移除，内存中的缓冲区会被丢弃。快照仍保留在 Harness 主目录中。',
      unbindCancel: '保留绑定',
      unbindConfirm: '解除绑定',
      unbinding: '正在解除…',
      invalidTick: '请输入 1 到 120 之间的整数。',
      requestFailed: '请求被拒绝。',
      errorTransport: '请求无法送达 Host。',
      errorEngineRunning: '引擎仍在运行，请先关闭它。',
      errorEngineClosing: '引擎正在关闭，请等待它停止。',
      errorBindingLost: '绑定的工作区或会话已不存在，请重新绑定。',
      errorNotBound: '请先绑定一个工作区和一个会话。',
      errorUnknownSource: '这个来源已不被接受，下一次激活会显示当前列表。',
      errorInvalidValue: '数值超出允许范围。',
      errorWorkspaceMissing: '工作区已不存在，或其主目录已被删除。',
      errorSessionMissing: '会话已不存在。',
      errorSessionArchived: '会话已归档。请取消归档或选择其他会话。',
      errorSubagentSession: '子会话不能作为绑定对象，请选择主会话。',
      errorSessionNotInWorkspace: '会话不属于所选工作区。',
      errorRootMismatch: '会话解析出的项目根目录与工作区主目录不一致。',
      errorInternal: 'Host 无法完成这个请求。',
      errorDisposed: '感知正在关闭。',
      errorInvalidRequest: '页面发出的请求不完整。',
      errorCreateSession: '无法在这个工作区创建会话。',
      errorOpenSession: '无法打开绑定的会话。',
    }

    // Colors come only from the host's theme tokens. The one literal is the
    // neutral scrim behind a dialog, which must darken both themes.
    const css = `
.pcpt-page{display:flex;flex:1;flex-direction:column;width:100%;min-width:0;min-height:0;height:100%;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
.pcpt-scroll{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable;--dsh-scrollbar-width:9px;--dsh-scrollbar-thumb-border:2px}
.pcpt-content{max-width:960px;margin:0 auto;padding:0 clamp(24px,4vw,48px) 48px}
@media (max-width:767px){.pcpt-content{padding-inline:20px}}
.pcpt-heading{display:flex;flex-direction:column;gap:4px;padding-top:28px;margin-bottom:24px}
[data-platform='darwin'] .pcpt-heading{padding-top:calc(28px + var(--dsh-frame-top-clearance,0px))}
.pcpt-title{font-size:20px;line-height:28px;font-weight:500;margin:0}
.pcpt-subtitle{font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.pcpt-pending{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:10px}
.pcpt-spinner{width:12px;height:12px;border-radius:50%;border:2px solid var(--dsw-alias-border-l1);border-top-color:var(--dsw-alias-brand-primary);animation:pcpt-spin .8s linear infinite}
@keyframes pcpt-spin{to{transform:rotate(360deg)}}
.pcpt-banner{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;margin-bottom:20px}
.pcpt-banner[data-tone='error']{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.pcpt-section{margin-top:28px}
.pcpt-section-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:16px}
.pcpt-section-title{font-size:14px;line-height:20px;font-weight:600}
.pcpt-section-help{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);margin-top:2px}
.pcpt-section-actions{display:flex;align-items:center;gap:8px;flex:none}
.pcpt-card{margin-top:10px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.pcpt-row{display:flex;align-items:center;gap:16px;padding:14px 16px;border-top:1px solid var(--dsw-alias-border-l1)}
.pcpt-row:first-child{border-top:0}
.pcpt-row-main{flex:1;min-width:0}
.pcpt-row-title{display:flex;align-items:center;gap:8px;font-size:13px;line-height:20px;font-weight:500}
.pcpt-row-help{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);margin-top:2px}
.pcpt-row-control{flex:none;display:flex;align-items:center;gap:10px}
.pcpt-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);word-break:break-all}
.pcpt-value{font-size:13px;line-height:20px;min-width:0;overflow:hidden;text-overflow:ellipsis}
.pcpt-empty{padding:16px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.pcpt-button{appearance:none;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);padding:5px 12px;font:inherit;font-size:13px;line-height:20px;cursor:pointer;flex:none}
.pcpt-button:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.pcpt-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.pcpt-button:disabled{opacity:.5;cursor:not-allowed}
.pcpt-button[data-primary]{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.pcpt-button[data-danger]{color:var(--dsw-alias-state-error-primary)}
.pcpt-button[data-primary][data-danger]{border-color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-bg-base)}
.pcpt-input{box-sizing:border-box;width:72px;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);padding:4px 8px;font:inherit;font-size:13px;line-height:20px;text-align:right}
.pcpt-input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px}
.pcpt-input:disabled,.pcpt-select:disabled{opacity:.5;cursor:not-allowed}
.pcpt-unit{font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.pcpt-switch{position:relative;flex:none;width:32px;height:18px;padding:0;border:0;border-radius:999px;background:var(--dsw-alias-border-l2);cursor:pointer;transition:background .15s}
.pcpt-switch[aria-checked='true']{background:var(--dsw-alias-brand-primary)}
.pcpt-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.pcpt-switch:disabled{opacity:.45;cursor:not-allowed}
.pcpt-knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);transition:transform .15s}
.pcpt-switch[aria-checked='true'] .pcpt-knob{transform:translateX(14px)}
.pcpt-modal-overlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.38)}
.pcpt-modal{box-sizing:border-box;width:min(520px,100%);max-height:calc(100vh - 48px);overflow:auto;display:flex;flex-direction:column;gap:16px;padding:22px;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);outline:none}
.pcpt-modal h2{margin:0;font-size:16px;line-height:24px;font-weight:600}
.pcpt-modal p{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.pcpt-modal-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.pcpt-modal-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.pcpt-select{box-sizing:border-box;width:100%;max-width:100%;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);padding:6px 8px;font:inherit;font-size:13px;line-height:20px}
.pcpt-select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px}
.pcpt-modal-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.pcpt-modal-error{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary)}
.pcpt-modal-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}
`

    /** One switch built from a button, matching the host's role and state. */
    function Switch(props) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': props.checked ? 'true' : 'false',
        'aria-label': props.label,
        className: 'pcpt-switch',
        disabled: props.disabled,
        onClick: props.onChange === undefined ? undefined : () => props.onChange(!props.checked),
      }, h('span', { className: 'pcpt-knob' }))
    }

    /** Secondary or primary text button. */
    function Button(props) {
      return h('button', {
        type: 'button',
        className: 'pcpt-button',
        'data-primary': props.primary ? 'true' : undefined,
        'data-danger': props.danger ? 'true' : undefined,
        disabled: props.disabled,
        onClick: props.onClick,
      }, props.children)
    }

    /** One titled section. */
    function Section(props) {
      return h('section', { className: 'pcpt-section' },
        h('div', { className: 'pcpt-section-head' },
          h('div', null,
            h('div', { className: 'pcpt-section-title' }, props.title),
            props.help === undefined ? null : h('div', { className: 'pcpt-section-help' }, props.help)),
          props.extra === undefined ? null : h('div', { className: 'pcpt-section-actions' }, props.extra)),
        h('div', { className: 'pcpt-card' }, props.children))
    }

    /** One row: text on the left, control on the right. */
    function Row(props) {
      return h('div', { className: 'pcpt-row' },
        h('div', { className: 'pcpt-row-main' },
          h('div', { className: 'pcpt-row-title' }, props.title),
          props.help === undefined ? null : h('div', { className: 'pcpt-row-help' }, props.help),
          props.children === undefined ? null : props.children),
        props.control === undefined ? null : h('div', { className: 'pcpt-row-control' }, props.control))
    }

    /** Last path segment, or the whole path when it has none. */
    function baseName(path) {
      const clean = String(path ?? '').replace(/[/\\]+$/, '')
      const at = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
      return at < 0 ? clean : clean.slice(at + 1)
    }

    const ERROR_KEYS = {
      'engine-running': 'errorEngineRunning',
      'engine-closing': 'errorEngineClosing',
      'binding-lost': 'errorBindingLost',
      'not-bound': 'errorNotBound',
      'unknown-source': 'errorUnknownSource',
      'invalid-value': 'errorInvalidValue',
      'workspace-missing': 'errorWorkspaceMissing',
      'session-missing': 'errorSessionMissing',
      'session-archived': 'errorSessionArchived',
      'subagent-session': 'errorSubagentSession',
      'session-not-in-workspace': 'errorSessionNotInWorkspace',
      'root-mismatch': 'errorRootMismatch',
      'internal': 'errorInternal',
      'transport': 'errorTransport',
      'disposed': 'errorDisposed',
      'invalid-request': 'errorInvalidRequest',
    }

    /** Localize a failure the Host named, falling back to its own sentence. */
    function errorText(t, failure) {
      const key = ERROR_KEYS[failure?.code]
      return key === undefined ? (failure?.message ?? t('requestFailed')) : t(key)
    }

    /** Subscribe to one observable Host fetch. */
    function useSource(source) {
      const subscribe = useCallback(
        (callback) => (source === undefined ? () => {} : source.subscribe(callback)),
        [source],
      )
      const read = useCallback(
        () => (source === undefined ? undefined : source.getSnapshot()),
        [source],
      )
      return useSyncExternalStore(subscribe, read)
    }

    /** Read engine state and post every page request through the Host route. */
    function usePerception(t) {
      const [state, setState] = useState(null)
      const [requestError, setRequestError] = useState(null)
      const [connectionError, setConnectionError] = useState(false)
      const [pending, setPending] = useState({})
      const aliveRef = useRef(true)
      const requestEpoch = useRef(0)
      const requestSeq = useRef(0)
      const lastAppliedSeq = useRef(0)
      const inFlight = useRef(new Set())

      const accept = useCallback((next) => {
        if (next !== null && typeof next === 'object') setState(next)
      }, [])

      const load = useCallback(async () => {
        const epoch = requestEpoch.current
        try {
          const response = await fetch(STATE_URL, { headers: { accept: 'application/json' }, cache: 'no-store' })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const value = await response.json()
          if (!aliveRef.current || requestEpoch.current !== epoch) return
          accept(value)
          setConnectionError(false)
        } catch {
          if (!aliveRef.current) return
          setConnectionError(true)
        }
      }, [accept])

      useEffect(() => {
        aliveRef.current = true
        void load()
        const timer = setInterval(() => { void load() }, POLL_MS)
        return () => {
          aliveRef.current = false
          clearInterval(timer)
        }
      }, [load])

      const request = useCallback(async (key, body) => {
        if (inFlight.current.has(key)) return { ok: false, code: 'busy' }
        inFlight.current.add(key)
        const seq = ++requestSeq.current
        requestEpoch.current += 1
        setPending((current) => ({ ...current, [key]: true }))
        try {
          const response = await fetch(REQUEST_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            cache: 'no-store',
            body: JSON.stringify(body),
          })
          const payload = await response.json().catch(() => null)
          // A later request outranks an earlier one even when its response
          // arrives first; the page never regresses to an older report.
          if (payload?.state !== undefined && seq > lastAppliedSeq.current) {
            lastAppliedSeq.current = seq
            accept(payload.state)
          }
          if (!response.ok || payload?.ok !== true) {
            const failure = {
              code: payload?.error?.code ?? 'transport',
              message: payload?.error?.message ?? `HTTP ${response.status}`,
            }
            setRequestError(errorText(t, failure))
            return { ok: false, ...failure }
          }
          setRequestError(null)
          setConnectionError(false)
          return { ok: true, state: payload.state }
        } catch {
          setRequestError(errorText(t, { code: 'transport' }))
          return { ok: false, code: 'transport', message: t('errorTransport') }
        } finally {
          requestEpoch.current += 1
          inFlight.current.delete(key)
          setPending((current) => {
            const next = { ...current }
            delete next[key]
            return next
          })
        }
      }, [accept, t])

      const retry = useCallback(async () => {
        setRequestError(null)
        setConnectionError(false)
        await load()
      }, [load])

      const dismiss = useCallback(() => {
        setRequestError(null)
        setConnectionError(false)
      }, [])

      return { state, requestError, connectionError, pending, request, retry, dismiss }
    }

    /** Block the page's scroll while a modal is open and restore it on close. */
    function useBodyScrollLock() {
      useEffect(() => {
        const previous = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => { document.body.style.overflow = previous }
      }, [])
    }

    /** Keep focus inside a modal, and refuse the dismiss gestures it does not have. */
    function useModalFocus(containerRef) {
      useEffect(() => {
        const node = containerRef.current
        if (!node) return undefined
        const previous = document.activeElement
        const focusable = () => Array.from(node.querySelectorAll(
          'button:not(:disabled),select:not(:disabled),input:not(:disabled),a[href],[tabindex]:not([tabindex="-1"])',
        )).filter(element => element.getClientRects().length > 0)
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            return
          }
          if (event.key !== 'Tab') return
          const items = focusable()
          if (items.length === 0) {
            event.preventDefault()
            node.focus()
            return
          }
          const first = items[0]
          const last = items[items.length - 1]
          const active = document.activeElement
          // Focus can sit on the dialog container itself (busy states) or on
          // the document; both must enter the cycle instead of escaping it.
          if (active === null || active === node || !node.contains(active)) {
            event.preventDefault()
            ;(event.shiftKey ? last : first).focus()
            return
          }
          if (event.shiftKey && active === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && active === last) {
            event.preventDefault()
            first.focus()
          }
        }
        node.addEventListener('keydown', onKeyDown)
        const auto = node.querySelector('[data-autofocus]')
        const target = auto !== null && !auto.disabled ? auto : (focusable()[0] ?? node)
        target.focus()
        return () => {
          node.removeEventListener('keydown', onKeyDown)
          const back = previous instanceof HTMLElement && previous.isConnected && !previous.disabled
            ? previous
            : document.querySelector('.pcpt-title')
          if (back instanceof HTMLElement) back.focus()
        }
      }, [containerRef])
    }

    /** The bind/change dialog: a draft until Confirm, and not dismissible. */
    function BindingDialog(props) {
      const { t, mode, initial, workspaces, sessions, current, busy, error, mayWait, onCancel, onConfirm, onDraftChange } = props
      const [workspaceId, setWorkspaceId] = useState(initial.workspaceId)
      const [sessionPick, setSessionPick] = useState(initial.sessionPick)
      const ref = useRef(null)
      useBodyScrollLock()
      useModalFocus(ref)
      useEffect(() => { if (busy) ref.current?.focus() }, [busy])

      const items = workspaces?.items ?? []
      const phase = workspaces?.phase ?? 'pending'
      const sessionsPhase = sessions?.phase ?? 'pending'
      const archived = workspaces?.archivedSessionIds ?? []
      const selected = items.find(item => String(item.workspaceId) === workspaceId)
      const workspaceSessions = useMemo(() => {
        if (selected === undefined || sessions === undefined) return []
        const rows = []
        for (const id of selected.sessionIds) {
          const summary = sessions.byId[String(id)]
          if (summary === undefined) continue
          if (summary.blank) continue
          if (summary.origin === 'subagent') continue
          if (archived.includes(id)) continue
          rows.push(summary)
        }
        // The current binding stays offered even when its blank row is hidden
        // from DSH's list, so Change can show and keep the pair it started with.
        if (mode === 'change' && current !== null && String(current.workspaceId) === workspaceId
          && !rows.some(row => String(row.id) === String(current.sessionId))) {
          const bound = sessions.byId[String(current.sessionId)]
          rows.unshift({
            id: current.sessionId,
            displayTitle: bound?.displayTitle ?? current.sessionTitle ?? t('untitled'),
          })
        }
        return rows
      }, [archived, current, mode, selected, sessions, t, workspaceId])

      const currentWorkspaceId = current === null ? '' : String(current.workspaceId)
      const currentSessionId = current === null ? '' : String(current.sessionId)
      const unchanged = mode === 'change'
        && workspaceId === currentWorkspaceId
        && sessionPick === currentSessionId
      const ready = workspaceId !== '' && sessionPick !== ''
      const canConfirm = !busy && ready && !unchanged

      const chooseWorkspace = (next) => {
        setWorkspaceId(next)
        setSessionPick('')
        onDraftChange?.()
      }

      const fields = phase === 'pending' && items.length === 0
        ? h('p', { className: 'pcpt-modal-hint' }, t('loadingWorkspaces'))
        : items.length === 0
          ? h('p', { className: 'pcpt-modal-hint' }, t('dialogNoWorkspaces'))
          : h(React.Fragment, null,
            h('div', { className: 'pcpt-modal-field' },
              h('label', { className: 'pcpt-modal-label', htmlFor: 'pcpt-dialog-workspace' }, t('dialogWorkspace')),
              h('select', {
                id: 'pcpt-dialog-workspace',
                className: 'pcpt-select',
                'data-autofocus': true,
                value: workspaceId,
                disabled: busy,
                onChange: (event) => chooseWorkspace(event.target.value),
              },
              workspaceId === '' ? h('option', { value: '' }, t('selectWorkspace')) : null,
              items.map(item => h('option', {
                key: String(item.workspaceId),
                value: String(item.workspaceId),
              }, item.title || baseName(item.path))))),
            h('div', { className: 'pcpt-modal-field' },
              h('label', { className: 'pcpt-modal-label', htmlFor: 'pcpt-dialog-session' }, t('dialogSession')),
              h('select', {
                id: 'pcpt-dialog-session',
                className: 'pcpt-select',
                value: sessionPick,
                disabled: busy || selected === undefined,
                onChange: (event) => { setSessionPick(event.target.value); onDraftChange?.() },
              },
              h('option', { value: '' }, t('selectSession')),
              workspaceSessions.map(row => h('option', {
                key: String(row.id),
                value: String(row.id),
              }, row.displayTitle || t('untitled'))),
              sessionPick !== '' && sessionPick !== NEW_SESSION
                && !workspaceSessions.some(row => String(row.id) === sessionPick)
                ? h('option', { value: sessionPick }, current?.sessionTitle ?? t('untitled'))
                : null,
              h('option', { value: NEW_SESSION }, t('newSession'))),
              selected !== undefined ? h('div', { className: 'pcpt-code' }, selected.path) : null,
              selected !== undefined && sessionsPhase === 'pending'
                ? h('div', { className: 'pcpt-modal-hint' }, t('loadingSessions'))
                : workspaceSessions.length === 0 && selected !== undefined
                  ? h('div', { className: 'pcpt-modal-hint' }, t('dialogNoSessions'))
                  : null,
              sessionPick === NEW_SESSION
                ? h('div', { className: 'pcpt-modal-hint' }, t('newSessionHint'))
                : null))

      const modal = h('div', {
        className: 'pcpt-modal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'pcpt-dialog-title',
        ref,
        tabIndex: -1,
      },
        h('h2', { id: 'pcpt-dialog-title' }, mode === 'change' ? t('dialogChangeTitle') : t('dialogBindTitle')),
        h('p', null, mode === 'change' ? t('dialogChangeBody') : t('dialogBindBody')),
        fields,
        error === null ? null : h('div', { className: 'pcpt-modal-error', role: 'alert' }, error),
        busy
          ? h('div', { className: 'pcpt-pending', role: 'status', 'aria-live': 'polite' },
            h('span', { className: 'pcpt-spinner', 'aria-hidden': true }),
            t('dialogWorking'))
          : null,
        busy && mayWait
          ? h('div', { className: 'pcpt-modal-hint' }, t('dialogBusyHint'))
          : null,
        h('div', { className: 'pcpt-modal-actions' },
          h(Button, { onClick: onCancel, disabled: busy }, t('dialogCancel')),
          h(Button, {
            primary: true,
            disabled: !canConfirm,
            onClick: () => onConfirm({
              workspaceId,
              sessionId: sessionPick === NEW_SESSION ? null : sessionPick,
              newSession: sessionPick === NEW_SESSION,
            }),
          }, mode === 'change' ? t('dialogChangeConfirm') : t('dialogBindConfirm'))))

      return ReactDOM.createPortal(
        h('div', {
          className: 'pcpt-modal-overlay',
          onMouseDown: (event) => { if (event.target === event.currentTarget) event.preventDefault() },
        }, modal),
        document.body,
      )
    }

    /** Confirmation before the binding and its buffers are dropped. */
    function UnbindDialog(props) {
      const { t, busy, error, mayWait, onCancel, onConfirm } = props
      const ref = useRef(null)
      useBodyScrollLock()
      useModalFocus(ref)
      useEffect(() => { if (busy) ref.current?.focus() }, [busy])
      const modal = h('div', {
        className: 'pcpt-modal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'pcpt-unbind-title',
        ref,
        tabIndex: -1,
      },
        h('h2', { id: 'pcpt-unbind-title' }, t('unbindTitle')),
        h('p', null, t('unbindBody')),
        error === null ? null : h('div', { className: 'pcpt-modal-error', role: 'alert' }, error),
        busy
          ? h('div', { className: 'pcpt-pending', role: 'status', 'aria-live': 'polite' },
            h('span', { className: 'pcpt-spinner', 'aria-hidden': true }),
            t('unbinding'))
          : null,
        busy && mayWait
          ? h('div', { className: 'pcpt-modal-hint' }, t('dialogBusyHint'))
          : null,
        h('div', { className: 'pcpt-modal-actions' },
          h(Button, { onClick: onCancel, disabled: busy }, t('unbindCancel')),
          h(Button, { primary: true, danger: true, disabled: busy, onClick: onConfirm }, t('unbindConfirm'))))
      return ReactDOM.createPortal(
        h('div', {
          className: 'pcpt-modal-overlay',
          onMouseDown: (event) => { if (event.target === event.currentTarget) event.preventDefault() },
        }, modal),
        document.body,
      )
    }

    /** One declared source: the switch is its only control. */
    function SourceRow(props) {
      const { t, source, pending, closing, onToggle } = props
      return h(Row, {
        title: source.title,
        help: source.description,
        control: [
          h(Switch, {
            key: 'switch',
            checked: source.enabled,
            label: `${t('sourceSwitch')}: ${source.title}`,
            disabled: pending || closing,
            onChange: (next) => onToggle(next),
          }),
        ],
        children: h('div', { className: 'pcpt-row-help', style: { marginTop: '6px' } },
          `${t('capacity')} ${source.capacity} ${t('observations')}`),
      })
    }

    /** Tick input: local draft, committed on blur or Enter, refused outside 1..120. */
    function TickIntervalRow(props) {
      const { t, value, disabled, onCommit } = props
      const [draft, setDraft] = useState(String(value))
      const [invalid, setInvalid] = useState(false)
      const acceptedRef = useRef(value)
      const committingRef = useRef(false)
      useEffect(() => {
        acceptedRef.current = value
        committingRef.current = false
        setDraft(String(value))
        setInvalid(false)
      }, [value])
      const commit = () => {
        if (disabled || committingRef.current) return
        const number = Number(draft)
        if (!/^\d+$/.test(draft) || number < 1 || number > 120) {
          setInvalid(true)
          return
        }
        if (number === value) {
          setInvalid(false)
          setDraft(String(value))
          return
        }
        // Enter disables the input, whose blur then runs this handler again;
        // the guard keeps the second attempt from resetting a request in flight.
        committingRef.current = true
        Promise.resolve(onCommit(number)).then((accepted) => {
          committingRef.current = false
          // A refused request leaves the page at the value the engine reports.
          if (accepted === false) {
            setDraft(String(acceptedRef.current))
            setInvalid(false)
          }
        }, () => {
          committingRef.current = false
          setDraft(String(acceptedRef.current))
          setInvalid(false)
        })
      }
      return h(Row, {
        title: t('tickInterval'),
        help: invalid ? t('invalidTick') : t('tickIntervalHelp'),
        control: [
          h('input', {
            key: 'input',
            className: 'pcpt-input',
            type: 'number',
            inputMode: 'numeric',
            min: 1,
            max: 120,
            step: 1,
            value: draft,
            disabled,
            'aria-label': t('tickInterval'),
            'aria-invalid': invalid ? 'true' : 'false',
            onChange: (event) => { setDraft(event.target.value); setInvalid(false) },
            onBlur: commit,
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commit()
              }
            },
          }),
          h('span', { key: 'unit', className: 'pcpt-unit' }, t('minutes')),
        ],
      })
    }

    /** The bound page: binding, engine, and sources. */
    function BoundPage(props) {
      const { t, state, pending, request, sessionTitle, workspaceTitle, onBind, onUnbind, onOpenSession } = props
      const engine = state.engine
      const closing = engine.closing || pending.binding === true || pending.engine === true
      const engineBusy = pending.engine === true || engine.closing
      const interruptBusy = pending.interrupt === true || pending.engine === true || engine.closing
      const tickBusy = pending.tick === true || pending.engine === true || engine.closing
      const switchState = engine.switch

      return h(React.Fragment, null,
        h(Section, {
          title: t('binding'),
          help: t('bindingHelp'),
          extra: [
            h(Button, { key: 'change', disabled: closing, onClick: onBind }, t('change')),
            h(Button, { key: 'unbind', danger: true, disabled: closing, onClick: onUnbind }, t('unbind')),
          ],
        },
        h(Row, {
          title: t('workspace'),
          children: h('div', null,
            h('div', { className: 'pcpt-value' }, workspaceTitle),
            h('div', { className: 'pcpt-code' }, state.binding.workspacePath)),
        }),
        h(Row, {
          title: t('session'),
          children: h('div', { className: 'pcpt-value' }, sessionTitle),
          control: [h(Button, { key: 'open', onClick: onOpenSession }, t('open'))],
        })),

        h(Section, { title: t('engine'), help: t('engineHelp') },
          h(Row, {
            title: t('engineSwitch'),
            help: switchState === 'closing' || (engineBusy && switchState !== 'off')
              ? t('engineClosing')
              : switchState === 'on' ? t('engineOn') : t('engineOff'),
            control: [
              h(Switch, {
                key: 'switch',
                checked: switchState !== 'off',
                label: t('engine'),
                disabled: engineBusy,
                onChange: (next) => { void request('engine', { op: next ? 'enable' : 'disable' }) },
              }),
            ],
          }),
          h(Row, {
            title: t('interrupt'),
            help: t('interruptHelp'),
            control: [
              h(Switch, {
                key: 'switch',
                checked: engine.interrupt,
                label: t('interrupt'),
                disabled: interruptBusy,
                onChange: (next) => { void request('interrupt', { op: 'setInterrupt', value: next }) },
              }),
            ],
          }),
          h(TickIntervalRow, {
            t,
            value: engine.tickInterval,
            disabled: tickBusy,
            onCommit: (number) => request('tick', { op: 'setTickInterval', value: number })
              .then(result => result.ok),
          })),

        h(Section, { title: t('sources'), help: t('sourcesHelp') },
          state.sources.length === 0
            ? h('div', { className: 'pcpt-empty' }, t('sourcesEmpty'))
            : state.sources.map(source => h(SourceRow, {
              key: source.id,
              t,
              source,
              pending: pending[`source:${source.id}`] === true,
              closing: engine.closing || pending.engine === true,
              onToggle: (next) => {
                void request(`source:${source.id}`, { op: 'setSourceEnabled', id: source.id, value: next })
              },
            }))))
    }

    /** Root page: loading, unbound, or bound, plus its two dialogs. */
    function PerceptionPage(props) {
      const { t, services } = props
      const { state, requestError, connectionError, pending, request, retry, dismiss } = usePerception(t)
      const workspaces = useSource(services.workspaces.list)
      const sessions = useSource(services.sessions.list)
      const [actionError, setActionError] = useState(null)
      const [dialog, setDialog] = useState(null)
      const [dialogBusy, setDialogBusy] = useState(false)
      const [dialogError, setDialogError] = useState(null)
      const [unbindOpen, setUnbindOpen] = useState(false)
      const [unbindBusy, setUnbindBusy] = useState(false)
      const [unbindError, setUnbindError] = useState(null)
      const [unbindMayWait, setUnbindMayWait] = useState(false)
      const restoreRef = useRef(false)
      const unbindRestoreRef = useRef(false)
      const newSessionRef = useRef(null)
      const anyPending = Object.keys(pending).length > 0

      const currentWorkspace = state?.bound
        ? workspaces?.items.find(item => String(item.workspaceId) === String(state.binding.workspaceId))
        : undefined
      const currentSession = state?.bound ? sessions?.byId[String(state.binding.sessionId)] : undefined
      const workspaceTitle = currentWorkspace?.title
        || (state?.bound ? baseName(state.binding.workspacePath) : '')
      const sessionTitle = currentSession?.displayTitle || t('untitled')

      useEffect(() => {
        // A binding that disappears while the change dialog or the unbind
        // confirmation is open leaves nothing to confirm. A first binding is
        // opened from the unbound state and must stay open.
        if (state === null || state.bound) return
        setDialog(current => (current?.mode === 'change' ? null : current))
        setUnbindOpen(false)
      }, [state])

      const openDialog = () => {
        if (state === null) return
        setActionError(null)
        dismiss()
        setDialogError(null)
        newSessionRef.current = null
        const engineOn = state.bound && (state.engine.switch !== 'off' || state.engine.closing)
        restoreRef.current = engineOn
        if (!state.bound) {
          setDialog({ mode: 'bind', initial: { workspaceId: '', sessionPick: '' }, mayWait: false })
        } else {
          setDialog({
            mode: 'change',
            initial: {
              workspaceId: String(state.binding.workspaceId),
              sessionPick: String(state.binding.sessionId),
            },
            mayWait: engineOn,
          })
        }
      }

      /** Best-effort restore of the switch after a compound action failed. */
      const restoreEngine = async (wasOn) => {
        if (!wasOn) return
        await request('binding', { op: 'enable' }).catch(() => undefined)
      }

      const confirmDialog = async (draft) => {
        if (state === null) return
        setDialogBusy(true)
        setDialogError(null)
        setActionError(null)
        const wasOn = restoreRef.current
        if (wasOn) {
          const closed = await request('binding', { op: 'disable' })
          if (!closed.ok) {
            setDialogError(errorText(t, closed))
            setDialogBusy(false)
            return
          }
        }
        let sessionId = draft.sessionId
        if (draft.newSession) {
          // A retry after a failure reuses the blank session it already
          // created; only a different workspace needs a new one.
          const cached = newSessionRef.current
          if (cached !== null && cached.workspaceId === draft.workspaceId) {
            sessionId = cached.sessionId
          } else {
            try {
              sessionId = String(await services.sessions.create({ workspaceId: draft.workspaceId }))
              newSessionRef.current = { workspaceId: draft.workspaceId, sessionId }
            } catch {
              await restoreEngine(wasOn)
              setDialogError(t('errorCreateSession'))
              setDialogBusy(false)
              return
            }
          }
        }
        const result = await request('binding', {
          op: 'bind',
          workspaceId: draft.workspaceId,
          sessionId,
          restoreEnabled: wasOn,
        })
        if (!result.ok) {
          // The page closed the engine for this attempt; put the old binding
          // back on so a refused change does not leave the switch off.
          await restoreEngine(wasOn)
          setDialogError(errorText(t, result))
          setDialogBusy(false)
          return
        }
        newSessionRef.current = null
        restoreRef.current = false
        setDialogBusy(false)
        setDialog(null)
        dismiss()
      }

      const confirmUnbind = async () => {
        if (state === null) return
        setUnbindBusy(true)
        setUnbindError(null)
        setActionError(null)
        const wasOn = unbindRestoreRef.current
        if (state.engine.switch !== 'off') {
          const closed = await request('binding', { op: 'disable' })
          if (!closed.ok) {
            setUnbindError(errorText(t, closed))
            setUnbindBusy(false)
            return
          }
        }
        const result = await request('binding', { op: 'unbind' })
        if (!result.ok) {
          await restoreEngine(wasOn)
          setUnbindError(errorText(t, result))
          setUnbindBusy(false)
          return
        }
        unbindRestoreRef.current = false
        setUnbindBusy(false)
        setUnbindOpen(false)
        dismiss()
      }

      const openSession = () => {
        if (state === null || !state.bound) return
        setActionError(null)
        try {
          services.uiWorkspace.openSession(state.binding.sessionId)
        } catch {
          setActionError(t('errorOpenSession'))
        }
      }

      const requestFailure = requestError ?? actionError
      const error = requestFailure ?? (connectionError ? t('connectionFailed') : null)
      const dialogCurrent = state?.bound
        ? {
            workspaceId: state.binding.workspaceId,
            sessionId: state.binding.sessionId,
            sessionTitle,
          }
        : null

      return h('div', { className: 'pcpt-page' },
        h('style', null, css),
        h('div', { className: 'pcpt-scroll' },
          h('div', { className: 'pcpt-content' },
            h('div', { className: 'pcpt-heading' },
              h('h1', { className: 'pcpt-title', tabIndex: -1 }, t('title')),
              h('div', { className: 'pcpt-subtitle' }, t('subtitle')),
              anyPending ? h('div', { className: 'pcpt-pending', role: 'status', 'aria-live': 'polite' },
                h('span', { className: 'pcpt-spinner', 'aria-hidden': true }),
                t('waiting')) : null),

            error === null ? null : h('div', {
              className: 'pcpt-banner',
              'data-tone': 'error',
              role: 'alert',
            },
            h('span', null, error),
            requestFailure !== null
              ? h(Button, {
                onClick: () => {
                  setActionError(null)
                  dismiss()
                },
              }, t('dismiss'))
              : h(Button, { onClick: () => { setActionError(null); void retry() } }, t('retry'))),

            state === null
              ? (connectionError === false
                ? h('div', { className: 'pcpt-pending', role: 'status', 'aria-live': 'polite' },
                  h('span', { className: 'pcpt-spinner', 'aria-hidden': true }),
                  t('loading'))
                : null)
              : !state.bound
              ? h('div', { className: 'pcpt-card' },
                h('div', { className: 'pcpt-row' },
                  h('div', { className: 'pcpt-row-main' },
                    h('div', { className: 'pcpt-row-title' }, t('notBoundTitle')),
                    h('div', { className: 'pcpt-row-help' }, t('notBoundBody'))),
                  h('div', { className: 'pcpt-row-control' },
                    h(Button, { primary: true, onClick: openDialog }, t('bindAction')))))
              : h(BoundPage, {
                t,
                state,
                pending,
                request,
                sessionTitle,
                workspaceTitle,
                onBind: openDialog,
                onUnbind: () => {
                  setUnbindError(null)
                  dismiss()
                  unbindRestoreRef.current = state.engine.switch !== 'off' || state.engine.closing
                  setUnbindMayWait(unbindRestoreRef.current)
                  setUnbindOpen(true)
                },
                onOpenSession: openSession,
              }))),

        dialog === null ? null : h(BindingDialog, {
          t,
          mode: dialog.mode,
          initial: dialog.initial,
          workspaces,
          sessions,
          current: dialogCurrent,
          busy: dialogBusy,
          error: dialogError,
          mayWait: dialog.mayWait,
          onCancel: () => {
            if (dialogBusy) return
            setDialog(null)
            newSessionRef.current = null
            restoreRef.current = false
            dismiss()
          },
          onConfirm: (draft) => { void confirmDialog(draft) },
          onDraftChange: () => { setDialogError(null) },
        }),

        unbindOpen ? h(UnbindDialog, {
          t,
          busy: unbindBusy,
          error: unbindError,
          mayWait: unbindMayWait,
          onCancel: () => {
            if (unbindBusy) return
            setUnbindOpen(false)
            unbindRestoreRef.current = false
            dismiss()
          },
          onConfirm: () => { void confirmUnbind() },
        }) : null,
      )
    }

    /** Sidebar glyph: a center point with two sensing arcs, in currentColor. */
    function PanelIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 20
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: 'none',
        'aria-hidden': true,
        style: { display: 'block', opacity: props.active ? 1 : 0.9 },
      },
      h('circle', { cx: 12, cy: 12, r: 2.4, fill: 'currentColor' }),
      h('path', { d: 'M7.4 8.1a6 6 0 0 0 0 7.8', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' }),
      h('path', { d: 'M16.6 8.1a6 6 0 0 1 0 7.8', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' }),
      h('path', { d: 'M4.6 5.4a10 10 0 0 0 0 13.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', opacity: 0.55 }),
      h('path', { d: 'M19.4 5.4a10 10 0 0 1 0 13.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', opacity: 0.55 }))
    }

    return {
      inject: ['slots', 'locale', 'workspaces', 'sessions', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'perception: dictionaries')
        const t = ctx.locale.bind(NS)
        const services = {
          workspaces: ctx.workspaces,
          sessions: ctx.sessions,
          uiWorkspace: ctx.uiWorkspace,
        }
        const Panel = (props) => h(PerceptionPage, { ...props, services })
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
        }, Panel))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 11,
          locale: NS,
          label: () => t('panel'),
        }, PanelIcon))
      },
    }
  },
})
