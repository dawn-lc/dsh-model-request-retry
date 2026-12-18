window.__ModuleLoader__.load({
  id: '@local/model-request-retry',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Locale namespace and Chat node kind owned by this plugin. */
    const NS = 'model-request-retry'
    /** Chat renderer key. The Conversation Definition below produces this kind. */
    const KIND = 'model-request-retry'
    /** Host command that settles the suspended request. */
    const COMMAND = 'retry-model'
    /** Host's stable "nothing is pending" text; the Client explains it locally. */
    const NO_WAITING_TEXT = 'No failed model request is waiting for retry.'
    /** Host's stable "the failed session is gone" text. */
    const NO_LIVE_AGENT_TEXT = 'The failed session is no longer live, so it cannot be retried.'
    /** Ignore failures that auto-retry already owns before surfacing the button. */
    const REVEAL_DELAY_MS = 600
    /** Upper bound for walking subagent ancestors toward the nearest ordinary Session. */
    const MAX_ANCESTOR_DEPTH = 64

    const CSS = [
      '.dsh-mrr-row{display:grid;grid-template-columns:10px minmax(0,1fr) auto;align-items:start;gap:8px;padding:2px 0;font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px))}',
      '.dsh-mrr-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-error-primary);margin-top:7px}',
      '.dsh-mrr-copy{min-width:0;overflow-wrap:anywhere}',
      '.dsh-mrr-title{color:var(--dsw-alias-state-error-primary);margin-right:6px;font-weight:600}',
      '.dsh-mrr-message{color:var(--dsw-alias-label-secondary);white-space:pre-wrap;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}',
      '.dsh-mrr-code{color:var(--dsw-alias-label-secondary);margin-left:6px;font:var(--dsw-font-markdown-code-block-small,600 12px/18px monospace)}',
      '.dsh-mrr-error{color:var(--dsw-alias-state-error-primary);margin-top:2px;font-size:12px}',
      '.dsh-mrr-actions{display:flex;align-items:center;align-self:center;gap:6px}',
      '.dsh-mrr-button{box-sizing:border-box;height:24px;padding:0 10px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;transition:background-color .12s,color .12s}',
      '.dsh-mrr-button:disabled{opacity:.55;cursor:default}',
      '.dsh-mrr-button-primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}',
      '.dsh-mrr-button:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:2px}',
      '@media (hover:hover){.dsh-mrr-button:not(:disabled):hover{background:var(--dsw-alias-bg-layer-1)}}',
      '.dsh-mrr-status{color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.dsh-mrr-note{color:var(--dsw-alias-label-secondary);margin-top:2px;font-size:12px}',
    ].join('')

    const en = {
      'message.title': 'Model request failed',
      'message.fallback': 'The model request did not complete. You can retry it manually.',
      'message.auth': 'The provider rejected the credentials. Update the sign-in or API key, then retry.',
      'message.turnRetry': 'The turn has ended. Retry starts a new turn from the current conversation.',
      'action.retry': 'Retry',
      'action.dismiss': 'Dismiss',
      'status.retrying': 'Retrying…',
      'status.dismissing': 'Stopping…',
      'error.unavailable': 'Retry is unavailable: the host did not answer.',
      'error.unknownCommand': 'Retry is unavailable: the retry command is not registered.',
      'error.refused': 'Retry was refused.',
      'error.prefix': 'Retry failed: ',
      'error.expired': 'This request is no longer waiting for a retry (it may have timed out or DSH restarted).',
      'error.noTarget': 'Retry is unavailable: no ordinary session can receive the retry action.',
      'error.noAgent': 'Retry is unavailable: the failed session is no longer live.',
    }

    const zh = {
      'message.title': '模型请求失败',
      'message.fallback': '模型请求未能完成，可以手动重试。',
      'message.auth': '提供方拒绝了当前凭据。请更新登录状态或 API 密钥后再重试。',
      'message.turnRetry': '本轮已结束。重试会从当前对话开新一轮。',
      'action.retry': '重试',
      'action.dismiss': '放弃',
      'status.retrying': '正在重试…',
      'status.dismissing': '正在停止…',
      'error.unavailable': '无法重试：Host 未响应。',
      'error.unknownCommand': '无法重试：重试命令未注册。',
      'error.refused': '重试被拒绝。',
      'error.prefix': '无法重试：',
      'error.expired': '这次请求已不再等待重试（可能已超时或 DSH 已重启）。',
      'error.noTarget': '无法重试：找不到可以执行重试的普通会话。',
      'error.noAgent': '无法重试：失败的会话已不在运行。',
    }

    const ja = {
      'message.title': 'モデルリクエストが失敗しました',
      'message.fallback': 'モデルリクエストが完了しませんでした。手動で再試行できます。',
      'message.auth': 'プロバイダーが資格情報を拒否しました。サインインまたは API キーを更新してから再試行してください。',
      'message.turnRetry': 'ターンは終了しました。再試行すると現在の会話から新しいターンを開始します。',
      'action.retry': '再試行',
      'action.dismiss': '破棄',
      'status.retrying': '再試行中…',
      'status.dismissing': '停止中…',
      'error.unavailable': '再試行できません：ホストが応答しません。',
      'error.unknownCommand': '再試行できません：再試行コマンドが登録されていません。',
      'error.refused': '再試行は拒否されました。',
      'error.prefix': '再試行に失敗しました：',
      'error.expired': 'このリクエストはもう再試行を待っていません（タイムアウトしたか、DSH が再起動した可能性があります）。',
      'error.noTarget': '再試行できません：再試行を受け取れる通常セッションが見つかりません。',
      'error.noAgent': '再試行できません：失敗したセッションはもう稼働していません。',
    }

    const es = {
      'message.title': 'La solicitud del modelo falló',
      'message.fallback': 'La solicitud del modelo no se completó. Puede reintentarla manualmente.',
      'message.auth': 'El proveedor rechazó las credenciales. Actualice el inicio de sesión o la clave de API y vuelva a intentarlo.',
      'message.turnRetry': 'El turno ha terminado. Reintentar inicia un turno nuevo desde la conversación actual.',
      'action.retry': 'Reintentar',
      'action.dismiss': 'Descartar',
      'status.retrying': 'Reintentando…',
      'status.dismissing': 'Deteniendo…',
      'error.unavailable': 'No se puede reintentar: el host no respondió.',
      'error.unknownCommand': 'No se puede reintentar: el comando de reintento no está registrado.',
      'error.refused': 'El reintento fue rechazado.',
      'error.prefix': 'El reintento falló: ',
      'error.expired': 'Esta solicitud ya no espera un reintento (puede haber expirado o DSH se reinició).',
      'error.noTarget': 'No se puede reintentar: no hay una sesión ordinaria que pueda recibir la acción.',
      'error.noAgent': 'No se puede reintentar: la sesión fallida ya no está activa.',
    }

    const fr = {
      'message.title': 'La requête du modèle a échoué',
      'message.fallback': "La requête du modèle ne s'est pas terminée. Vous pouvez réessayer manuellement.",
      'message.auth': "Le fournisseur a refusé les identifiants. Mettez à jour la connexion ou la clé d'API, puis réessayez.",
      'message.turnRetry': 'Le tour est terminé. Réessayer démarre un nouveau tour à partir de la conversation actuelle.',
      'action.retry': 'Réessayer',
      'action.dismiss': 'Abandonner',
      'status.retrying': 'Nouvelle tentative…',
      'status.dismissing': 'Arrêt…',
      'error.unavailable': "Impossible de réessayer : l'hôte n'a pas répondu.",
      'error.unknownCommand': "Impossible de réessayer : la commande de nouvelle tentative n'est pas enregistrée.",
      'error.refused': 'La nouvelle tentative a été refusée.',
      'error.prefix': 'Échec de la nouvelle tentative : ',
      'error.expired': "Cette requête n'attend plus de nouvelle tentative (elle a peut-être expiré ou DSH a redémarré).",
      'error.noTarget': "Impossible de réessayer : aucune session ordinaire ne peut recevoir l'action.",
      'error.noAgent': "Impossible de réessayer : la session en échec n'est plus active.",
    }

    const de = {
      'message.title': 'Modellanfrage fehlgeschlagen',
      'message.fallback': 'Die Modellanfrage wurde nicht abgeschlossen. Sie können sie manuell wiederholen.',
      'message.auth': 'Der Anbieter hat die Anmeldeinformationen abgelehnt. Aktualisieren Sie Anmeldung oder API-Schlüssel und wiederholen Sie dann.',
      'message.turnRetry': 'Der Durchgang ist beendet. Wiederholen startet einen neuen Durchgang aus der aktuellen Unterhaltung.',
      'action.retry': 'Wiederholen',
      'action.dismiss': 'Verwerfen',
      'status.retrying': 'Wird wiederholt…',
      'status.dismissing': 'Wird gestoppt…',
      'error.unavailable': 'Wiederholung nicht möglich: Der Host hat nicht geantwortet.',
      'error.unknownCommand': 'Wiederholung nicht möglich: Der Wiederholungsbefehl ist nicht registriert.',
      'error.refused': 'Die Wiederholung wurde abgelehnt.',
      'error.prefix': 'Wiederholung fehlgeschlagen: ',
      'error.expired': 'Diese Anfrage wartet nicht mehr auf eine Wiederholung (möglicherweise abgelaufen oder DSH wurde neu gestartet).',
      'error.noTarget': 'Wiederholung nicht möglich: Keine gewöhnliche Sitzung kann die Aktion empfangen.',
      'error.noAgent': 'Wiederholung nicht möglich: Die fehlgeschlagene Sitzung ist nicht mehr aktiv.',
    }

    const ru = {
      'message.title': 'Запрос модели завершился ошибкой',
      'message.fallback': 'Запрос модели не был завершен. Можно повторить его вручную.',
      'message.auth': 'Поставщик отклонил учетные данные. Обновите вход или API-ключ, затем повторите.',
      'message.turnRetry': 'Ход завершен. Повтор начнет новый ход из текущей беседы.',
      'action.retry': 'Повторить',
      'action.dismiss': 'Отменить',
      'status.retrying': 'Повтор…',
      'status.dismissing': 'Остановка…',
      'error.unavailable': 'Повтор невозможен: хост не ответил.',
      'error.unknownCommand': 'Повтор невозможен: команда повтора не зарегистрирована.',
      'error.refused': 'В повторе отказано.',
      'error.prefix': 'Ошибка повтора: ',
      'error.expired': 'Этот запрос больше не ожидает повтора (возможно, истек тайм-аут или DSH перезапустился).',
      'error.noTarget': 'Повтор невозможен: нет обычной сессии, которая может принять действие.',
      'error.noAgent': 'Повтор невозможен: сессия с ошибкой больше не активна.',
    }

    const pt = {
      'message.title': 'A solicitação do modelo falhou',
      'message.fallback': 'A solicitação do modelo não foi concluída. Você pode tentar novamente manualmente.',
      'message.auth': 'O provedor rejeitou as credenciais. Atualize o login ou a chave de API e tente novamente.',
      'message.turnRetry': 'O turno terminou. Tentar novamente inicia um novo turno a partir da conversa atual.',
      'action.retry': 'Tentar novamente',
      'action.dismiss': 'Descartar',
      'status.retrying': 'Tentando novamente…',
      'status.dismissing': 'Parando…',
      'error.unavailable': 'Não é possível tentar novamente: o host não respondeu.',
      'error.unknownCommand': 'Não é possível tentar novamente: o comando de nova tentativa não está registrado.',
      'error.refused': 'A nova tentativa foi recusada.',
      'error.prefix': 'Falha na nova tentativa: ',
      'error.expired': 'Esta solicitação não espera mais uma nova tentativa (pode ter expirado ou o DSH reiniciou).',
      'error.noTarget': 'Não é possível tentar novamente: nenhuma sessão comum pode receber a ação.',
      'error.noAgent': 'Não é possível tentar novamente: a sessão com falha não está mais ativa.',
    }

    /**
     * Reduce one provider failure to the fields safe for UI state.
     *
     * Provider AUTH messages may echo a masked or partially preserved
     * credential; keep the raw diagnostic in the Session log but never retain
     * it in UI state, exactly like the shipped Chat projection does.
     * @param failure - terminal failure from the attempt stream's finish chunk.
     * @returns message and optional code for the retry row.
     */
    function visibleFailure(failure) {
      if (failure === null || typeof failure !== 'object') return { message: '' }
      const code = typeof failure.code === 'string' && failure.code !== '' ? failure.code : undefined
      const message = code === 'AUTH' ? '' : typeof failure.message === 'string' ? failure.message : ''
      return { message, ...(code === undefined ? {} : { code }) }
    }

    /**
     * Read the terminal failure of one durable attempt stream.
     * @param stream - compact attempt stream from `assistant/attempt`.
     * @returns the provider failure, or null for success/abort/unknown.
     */
    function failureOfAttempt(stream) {
      if (!Array.isArray(stream)) return null
      for (let index = stream.length - 1; index >= 0; index -= 1) {
        const record = stream[index]
        if (record === null || typeof record !== 'object' || record.type !== 'chunk') continue
        const chunk = record.chunk
        if (chunk === null || typeof chunk !== 'object' || chunk.type !== 'finish') continue
        const reason = chunk.reason
        if (reason === null || typeof reason !== 'object' || reason.kind !== 'error') return null
        const failure = reason.failure
        if (failure === null || typeof failure !== 'object') return null
        const visible = visibleFailure(failure)
        if (visible.code === 'ABORTED') return null
        return visible
      }
      return null
    }

    /**
     * Find the last attempt in a Context's matches that carries a manual-retry
     * failure, for histories loaded without the owning `turn/start`.
     * @param context - assembled business Context.
     * @returns failure, event seq, and turn, or null.
     */
    function lastMatchFailure(context) {
      const matches = context.matches
      if (!Array.isArray(matches)) return null
      for (let index = matches.length - 1; index >= 0; index -= 1) {
        const match = matches[index]
        if (match === null || typeof match !== 'object') continue
        const event = match.event
        if (event === null || typeof event !== 'object' || event.type !== 'assistant/attempt') continue
        const data = event.data
        if (data === null || typeof data !== 'object' || typeof data.turn !== 'number') continue
        const failure = failureOfAttempt(data.stream)
        if (failure === null) continue
        return { failure, seq: event.seq, turn: data.turn, mode: 'step' }
      }
      return null
    }

    /**
     * Find a failed `turn/end` in a Context's matches. A window loaded without
     * the owning `turn/start` still carries this event, and a failure that
     * bypassed the attempt boundary only exists here.
     * @param context - assembled business Context.
     * @returns failure, event seq, turn, and mode, or null.
     */
    function lastMatchTurnEndFailure(context) {
      const matches = context.matches
      if (!Array.isArray(matches)) return null
      for (let index = matches.length - 1; index >= 0; index -= 1) {
        const match = matches[index]
        if (match === null || typeof match !== 'object') continue
        const event = match.event
        if (event === null || typeof event !== 'object' || event.type !== 'turn/end') continue
        const data = event.data
        if (data === null || typeof data !== 'object' || typeof data.turn !== 'number') continue
        const reason = data.reason
        if (reason === null || typeof reason !== 'object' || reason.kind !== 'error') continue
        return {
          failure: visibleFailure(reason.error),
          seq: event.seq,
          turn: data.turn,
          mode: 'turn',
        }
      }
      return null
    }

    /**
     * Read the Definition state for one Context.
     *
     * History pagination or reload can begin inside a turn, so the Context may
     * hold no start Match; the assembler still accumulates its update Matches,
     * and the durable attempts remain readable there.
     * @param context - assembled business Context.
     * @returns the Context state, recovered from matches when never started.
     */
    function stateOf(context) {
      if (context.state !== undefined) return context.state
      const turnEnd = lastMatchTurnEndFailure(context)
      if (turnEnd !== null) {
        return {
          turn: turnEnd.turn,
          materialized: true,
          failure: turnEnd.failure,
          seq: turnEnd.seq,
          mode: 'turn',
        }
      }
      const found = lastMatchFailure(context)
      if (found === null) return undefined
      return { turn: found.turn, materialized: true, failure: found.failure, seq: found.seq, mode: 'step' }
    }

    /**
     * Fold transient assistant frames back into the conversation one turn at a
     * time. The context is keyed by turn and starts at `turn/start`, so update
     * Matches can never precede their start; a window without its start keeps
     * the matches readable for `stateOf` instead.
     */
    const definition = {
      kind: KIND,
      target: 'chat',
      match(event) {
        switch (event.type) {
          case 'turn/start':
            return { id: String(event.data.turn), role: 'start' }
          case 'assistant/attempt':
          case 'assistant/message':
          case 'llm/retry':
          case 'llm/retry-started':
          case 'step/end':
          case 'turn/end':
            return { id: String(event.data.turn), role: 'update' }
          default:
            return null
        }
      },
      start(_context, match) {
        return {
          turn: match.event.data.turn,
          materialized: false,
          failure: null,
          seq: 0,
          mode: 'step',
        }
      },
      update(context, match) {
        const state = context.state
        const event = match.event
        if (event.type === 'assistant/attempt') {
          const failure = failureOfAttempt(event.data.stream)
          const materialized = state.materialized || failure !== null
          if (!materialized) return state
          if (failure === null && state.failure === null) return state
          return {
            ...state,
            materialized: true,
            failure,
            seq: event.seq,
            mode: 'step',
          }
        }
        if (event.type === 'turn/end') {
          const reason = event.data?.reason
          if (reason?.kind === 'error') {
            const raw = reason.error
            const failure = raw !== null && typeof raw === 'object' ? visibleFailure(raw) : state.failure
            if (failure === null) return { ...state, failure: null }
            return { ...state, materialized: true, failure, seq: event.seq, mode: 'turn' }
          }
          // A restart/unload can close the turn while a failure row was held;
          // keep that failure available for a post-turn retry.
          if (reason?.kind === 'interrupted' && state.failure !== null) {
            return { ...state, materialized: true, failure: state.failure, seq: event.seq, mode: 'turn' }
          }
          return { ...state, failure: null }
        }
        if (state.failure === null) return state
        return { ...state, failure: null }
      },
      buildViewNode(context) {
        const state = stateOf(context)
        if (state === undefined || !state.materialized) return null
        return {
          key: context.key,
          kind: KIND,
          id: context.id,
          target: 'chat',
          anchorSeq: state.seq,
          location: context.start?.location ?? context.matches[0]?.location ?? { kind: 'unresolved' },
          visibility: state.failure === null ? 'hidden' : 'visible',
          groupTree: 'turn',
          data: {
            turn: state.turn,
            seq: state.seq,
            failure: state.failure,
            mode: state.mode === 'turn' ? 'turn' : 'step',
          },
        }
      },
    }

    /**
     * Resolve the ordinary Session that should execute the retry command.
     *
     * `commands.execute` resolves its Agent through the ordinary Session
     * lookup, which refuses Sessions owned by subagent routing
     * (`session/agent-busy`). For a subagent conversation the command runs on
     * the nearest ordinary ancestor instead, and the waiting child Session id
     * travels as a command argument so the Host can settle that child's waiter.
     *
     * @param sessions - Client sessions service.
     * @param sessionId - Session displayed by the retry row.
     * @returns the command target and, for a subagent, the waiting child id.
     */
    function resolveCommandTarget(sessions, sessionId) {
      if (sessions === undefined || sessions === null || typeof sessions.subagentAddress !== 'function') {
        return { sessionId, waitingSessionId: null }
      }
      let current = sessionId
      const visited = new Set([sessionId])
      for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth += 1) {
        let address
        try {
          address = sessions.subagentAddress(current)
        } catch (_error) {
          address = undefined
        }
        if (address === null || typeof address !== 'object') {
          return { sessionId: current, waitingSessionId: current === sessionId ? null : sessionId }
        }
        const parent = address.parentSessionId
        if (typeof parent !== 'string' || parent === '' || visited.has(parent)) {
          return { sessionId: current, waitingSessionId: current === sessionId ? null : sessionId }
        }
        visited.add(parent)
        current = parent
      }
      // A chain longer than the bound falls back to the displayed Session; the
      // Host reports the concrete refusal through the command result.
      return { sessionId, waitingSessionId: null }
    }

    /**
     * Interpret one Host command result.
     * @param result - resolved Remote result from `commands.execute`.
     * @param t - localized translator.
     * @returns a message to display, or null when the command is now running.
     */
    function retryFailureMessage(result, t) {
      if (result === null || result === undefined) return t('error.unavailable')
      if (result.ok !== true) {
        const error = result.error
        if (error === null || typeof error !== 'object') return t('error.unavailable')
        const message = typeof error.message === 'string' && error.message !== '' ? error.message : t('error.unavailable')
        const code = typeof error.code === 'string' && error.code !== '' ? ' (' + error.code + ')' : ''
        return t('error.prefix') + message + code
      }
      const execution = result.value
      if (execution === undefined) return t('error.unknownCommand')
      const outcome = execution.result
      if (outcome === null || typeof outcome !== 'object') return t('error.unavailable')
      if (outcome.kind !== 'error') return null
      const text = typeof outcome.text === 'string' ? outcome.text : ''
      if (text === NO_WAITING_TEXT) return t('error.expired')
      if (text === NO_LIVE_AGENT_TEXT) return t('error.noAgent')
      return text === '' ? t('error.refused') : t('error.prefix') + text
    }

    /**
     * One failed-model-request row with the manual actions.
     * @param props - Chat node owner props plus the localized translator and
     *   the Session-bound Host command bridge.
     */
    function RetryRow({ node, t, retry }) {
      const data = node.data
      const failure = data.failure
      const seq = data.seq
      const mode = data.mode === 'turn' ? 'turn' : 'step'
      const [ready, setReady] = React.useState(false)
      const [busy, setBusy] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [done, setDone] = React.useState(false)

      React.useEffect(() => {
        setReady(false)
        setBusy(null)
        setError(null)
        setDone(false)
        const timer = setTimeout(() => setReady(true), REVEAL_DELAY_MS)
        return () => clearTimeout(timer)
      }, [seq])

      const run = (action) => {
        if (busy !== null) return
        setError(null)
        setBusy(action)
        retry(action).then((result) => {
          const message = retryFailureMessage(result, t)
          if (message === null) {
            setBusy(null)
            setDone(true)
            return
          }
          setBusy(null)
          setError(message)
        }, (reason) => {
          setBusy(null)
          const message = reason !== null && typeof reason === 'object' && typeof reason.message === 'string' && reason.message !== ''
            ? reason.message
            : ''
          setError(message === '' ? t('error.unavailable') : t('error.prefix') + message)
        })
      }

      const dismiss = () => {
        if (busy !== null) return
        // A turn that already ended has no Host waiter to cancel; hiding the
        // row is the whole dismissal.
        if (mode === 'turn') {
          setDone(true)
          return
        }
        run('cancel')
      }

      if (node.visibility !== 'visible' || !ready || done) return null

      // AUTH messages may reach the renderer through older durable attempts;
      // whatever the node data holds, the raw text never renders.
      const message = failure === null || typeof failure !== 'object'
        ? t('message.fallback')
        : failure.code === 'AUTH'
          ? t('message.auth')
          : failure.message !== ''
            ? failure.message
            : t('message.fallback')
      const code = failure === null || typeof failure !== 'object' || failure.code === undefined ? null : h('code', {
        className: 'dsh-mrr-code',
        children: failure.code,
      })

      let actions = h('div', { className: 'dsh-mrr-actions' }, [
        h('button', {
          key: 'retry',
          type: 'button',
          className: 'dsh-mrr-button dsh-mrr-button-primary',
          disabled: busy !== null,
          onClick: () => run('retry'),
          children: t('action.retry'),
        }),
        h('button', {
          key: 'dismiss',
          type: 'button',
          className: 'dsh-mrr-button',
          disabled: busy !== null,
          onClick: dismiss,
          children: t('action.dismiss'),
        }),
      ])
      if (busy !== null) {
        actions = h('span', {
          className: 'dsh-mrr-status',
          children: busy === 'retry' ? t('status.retrying') : t('status.dismissing'),
        })
      }

      return h(React.Fragment, null, [
        h('style', { key: 'style', children: CSS }),
        h('div', {
          key: 'row',
          className: 'dsh-mrr-row',
          'data-model-request-retry': seq,
          role: 'group',
          'aria-label': t('message.title'),
          'aria-busy': busy !== null || undefined,
          children: [
            h('span', { key: 'dot', className: 'dsh-mrr-dot', 'aria-hidden': true }),
            h('div', { key: 'copy', className: 'dsh-mrr-copy' }, [
              h('span', { key: 'title', className: 'dsh-mrr-title', children: t('message.title') }),
              h('span', { key: 'message', className: 'dsh-mrr-message', 'aria-live': 'polite', children: message }),
              code,
              mode === 'turn'
                ? h('div', { key: 'turn-note', className: 'dsh-mrr-note', children: t('message.turnRetry') })
                : null,
              error === null ? null : h('div', { key: 'error', className: 'dsh-mrr-error', children: error }),
            ]),
            actions,
          ],
        }),
      ])
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }), 'model-request-retry: dictionaries')
      ctx.effect(() => ctx.uiConversation.events.register(definition), 'model-request-retry: conversation definition')
      ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
        name: 'conversation.chat.node',
        key: KIND,
        locale: NS,
        inject: (sessionId) => ({
          retry: (action) => {
            const target = resolveCommandTarget(ctx.sessions, sessionId)
            const argument = target.waitingSessionId === null ? '' : ' ' + target.waitingSessionId
            const line = action === 'cancel'
              ? '/' + COMMAND + ' cancel' + argument
              : '/' + COMMAND + argument
            return ctx.remote.commands.execute(target.sessionId, line, [])
          },
        }),
      }, RetryRow))
    }

    return {
      inject: ['slots', 'sessions', 'uiConversation', 'locale', 'remote', 'remote.commands'],
      apply,
    }
  },
})
