window.__ModuleLoader__.load({
  id: 'dsh-model-request-retry',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    // DSH's shared UI primitives, resolved from the page's baseline module table.
    // Their styles travel with the DSH bundles; the only plugin CSS below is the
    // compact settings layout and the error/disabled states the primitives leave
    // to their owner, expressed with DSW tokens.
    const {
      Button, CodeBlock, DisclosureRow, FailureNotice,
      IconPlusOutlineRegular, IconTrashOutlineRegular, Input,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client')

    /** Locale namespace and Chat node kind owned by this plugin. */
    const NS = 'model-request-retry'
    /** Chat renderer key. The Conversation Definition below produces this kind. */
    const KIND = 'model-request-retry'
    /** Chat renderer key for the request that triggered one keyword retry. */
    const REQUEST_KIND = 'model-request-retry-request'
    /** Chat renderer key for the output of one discarded or failed attempt. */
    const OUTPUT_KIND = 'model-request-retry-output'
    /** Host's keyword retry policy key recorded on the official retry event. */
    const KEYWORD_RETRY_POLICY_KEY = 'model-request-retry:keyword'
    /** Host route serving the outbound request of a held failed attempt. */
    const REQUEST_SNAPSHOT_PATH = '/api/local/dsh-model-request-retry/request'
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

    /**
     * Scoped layout and state helpers for the failure row and settings card.
     * Controls come from DSH's shared primitives, so this sheet carries no
     * control skin. For the failure row it reuses FailureNotice's own surface
     * tokens (module background, medium radius) on the flex row so the card
     * continues behind the trailing Dismiss button / stopping status: Retry
     * and Dismiss then sit side by side inside one notice card, with the same
     * 12px inset on the right that the primitive gives on the left. The row
     * lays out the title, rows, and labels, fixes the native Input wrapper at
     * the original 118px with right-aligned numbers, lays out the keyword list
     * with one full-width Input and a shared ghost remove button per row, and
     * maps invalid/disabled states to DSW tokens. Every rule is scoped to
     * dsh-mrr-* classes.
     */
    const CSS = [
      '.dsh-mrr-failure{display:flex;flex-wrap:wrap;align-items:center;background:var(--dsw-alias-bg-module-platform);border-radius:var(--dsw-radius-md)}',
      '.dsh-mrr-failure-notice{flex:1 1 0;min-width:0}',
      '.dsh-mrr-failure-dismiss{flex:none;margin-right:12px}',
      '.dsh-mrr-failure-status{flex:none;margin-right:12px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dsh-mrr-settings{box-sizing:border-box;display:flex;flex-direction:column;width:100%;max-width:960px;padding:4px 0;color:var(--dsw-alias-label-primary)}',
      '.dsh-mrr-settings-group{display:flex;flex-direction:column}',
      '.dsh-mrr-settings-title{margin:0;color:inherit;font-size:16px;font-weight:600;line-height:24px;letter-spacing:.01em}',
      '.dsh-mrr-settings-intro{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px}',
      '.dsh-mrr-settings-fields{display:flex;flex-direction:column}',
      '.dsh-mrr-field{display:flex;flex-direction:column}',
      '.dsh-mrr-row{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:10px 0}',
      '.dsh-mrr-label-stack{display:flex;flex-direction:column;gap:2px;min-width:0}',
      '.dsh-mrr-label{min-width:0;font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary)}',
      '.dsh-mrr-help{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.dsh-mrr-input{box-sizing:border-box;flex:none;width:118px}',
      '.dsh-mrr-input input{text-align:right;font-variant-numeric:tabular-nums}',
      '.dsh-mrr-row .dsh-mrr-input.dsh-mrr-input-invalid{border-color:var(--dsw-alias-state-error-primary)}',
      '.dsh-mrr-row .dsh-mrr-input.dsh-mrr-input-disabled{opacity:.5}',
      '.dsh-mrr-field-error{margin:0 0 4px;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary)}',
      '.dsh-mrr-settings-note{margin:0 0 6px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}',
      '.dsh-mrr-settings-foot{margin-top:14px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.dsh-mrr-settings-foot[data-kind="error"]{color:var(--dsw-alias-state-error-primary)}',
      '.dsh-mrr-settings-section{display:flex;flex-direction:column;gap:4px;margin-top:18px;padding-top:18px;border-top:1px solid var(--dsw-alias-border-l2)}',
      '.dsh-mrr-settings-section-title{margin:0;font-size:16px;font-weight:600;line-height:24px;letter-spacing:.01em;color:var(--dsw-alias-label-primary)}',
      '.dsh-mrr-settings-section-note{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}',
      '.dsh-mrr-field-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 0 0}',
      '.dsh-mrr-field-head .dsh-mrr-label{flex:1 1 auto;min-width:0}',
      '.dsh-mrr-keyword-list{display:flex;flex-direction:column;gap:6px;padding:8px 0 0}',
      '.dsh-mrr-keyword-row{display:flex;align-items:center;gap:8px}',
      '.dsh-mrr-keyword-input{flex:1 1 auto;min-width:0}',
      '.dsh-mrr-keyword-input.dsh-mrr-input-invalid{border-color:var(--dsw-alias-state-error-primary)}',
      '.dsh-mrr-keyword-input.dsh-mrr-input-disabled{opacity:.5}',
      '.dsh-mrr-keyword-empty{margin:0;padding:8px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '@media (max-width:520px){.dsh-mrr-row{gap:14px}}',
      '.dsh-mrr-request{display:flex;flex-direction:column;min-width:0;margin-top:8px}',
      '.dsh-mrr-request-disclosure{min-width:0}',
      '.dsh-mrr-request-icon{display:inline-flex;align-items:center;font-size:10px;line-height:1}',
      '.dsh-mrr-request-code{min-width:0;margin-top:8px}',
      '.dsh-mrr-failure .dsh-mrr-request{flex:1 1 100%;min-width:0;margin:8px 12px 12px}',
      '.dsh-mrr-output{display:flex;flex-direction:column;min-width:0;margin-top:8px}',
      '.dsh-mrr-output-disclosure{min-width:0}',
      '.dsh-mrr-output-icon{display:inline-flex;align-items:center;font-size:10px;line-height:1}',
      '.dsh-mrr-output-code{min-width:0;margin-top:8px}',
    ].join('')

    /**
     * The scoped sheet as a React style element. It must be rendered by every
     * surface that uses these classes: the settings card does, and so must the
     * conversation failure row — a conversation row never mounts the settings
     * card, so a sheet emitted only there leaves the failure row unstyled.
     */
    const scopedStyle = (key) => h('style', { key, children: CSS })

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
      'settings.title': 'Retry settings',
      'settings.intro': 'Automatic retries run after built-in policies. Billing, auth, content, context, and configuration errors are never retried automatically.',
      'settings.autoSave': 'Changes save automatically and apply immediately. No restart is needed.',
      'settings.timeoutMs': 'Wait for the user (ms)',
      'settings.autoRetryMax': 'Automatic retries',
      'settings.autoRetryInitialDelayMs': 'First delay (ms)',
      'settings.autoRetryMaxDelayMs': 'Max delay (ms)',
      'settings.keywordSectionTitle': 'Keyword-triggered retries',
      'settings.keywordSectionNote': 'Retry the same step immediately when a response or an error message contains a configured keyword.',
      'settings.keywordRetryMax': 'Keyword retries',
      'settings.keywordRetryMaxHelp': '0 disables keyword retries. Each match retries immediately, up to this many times per step (0–10).',
      'settings.keywordRetryKeywords': 'Retry keywords',
      'settings.keywordRetryKeywordsHelp': 'One keyword per row. Matching ignores case. Up to 100 keywords, 4000 characters total.',
      'settings.keywordRetryKeywordsEmpty': 'No keywords yet. Add a keyword to enable keyword retries.',
      'settings.keywordPlaceholder': 'Keyword, e.g. data_inspection_failed',
      'settings.keywordAdd': 'Add keyword',
      'settings.keywordRemove': 'Remove keyword',
      'settings.keywordLimitCount': 'Up to 100 keywords are supported.',
      'settings.keywordLimitLength': 'The keyword list is limited to 4000 characters.',
      'settings.save': 'Save',
      'settings.saving': 'Saving…',
      'settings.saved': 'Saved',
      'settings.failed': 'Save failed',
      'settings.invalid': 'Enter a valid value',
      'settings.loading': 'Loading…',
      'settings.unavailable': 'Configuration form unavailable',
      'settings.readOnly': 'Read-only in this profile',
      'settings.overridden': 'Overridden',
      'settings.reset': 'Reset to default',
      'request.title': 'Content sent to the model',
      'request.keyword': 'Matched keyword',
      'request.retry': 'Retry',
      'request.expand': 'Show request content',
      'request.collapse': 'Hide request content',
      'request.messages': 'Messages',
      'request.tools': 'Tools',
      'request.copy': 'Copy',
      'request.copied': 'Copied',
      'request.failureTitle': 'Content sent to the model (this failed request)',
      'output.failedTitle': 'Content already emitted (before this request failed)',
      'output.discardedTitle': 'Content already emitted (this request was not kept)',
      'output.expand': 'Show emitted content',
      'output.collapse': 'Hide emitted content',
      'output.reasoning': 'Reasoning',
      'output.text': 'Output text',
      'output.toolCalls': 'Tool calls',
      'output.chars': 'chars',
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
      'settings.title': '重试设置',
      'settings.intro': '自动重试在内置策略之后运行。计费、鉴权、内容审核、上下文和配置错误不会自动重试。',
      'settings.autoSave': '更改会自动保存并立即生效，无需重启。',
      'settings.timeoutMs': '等待用户决定（毫秒）',
      'settings.autoRetryMax': '自动重试次数',
      'settings.autoRetryInitialDelayMs': '首次延迟（毫秒）',
      'settings.autoRetryMaxDelayMs': '最大延迟（毫秒）',
      'settings.keywordSectionTitle': '关键词触发的重试',
      'settings.keywordSectionNote': '响应内容或错误消息中包含任一关键词时，立即重试同一步骤。',
      'settings.keywordRetryMax': '关键词重试次数',
      'settings.keywordRetryMaxHelp': '0 关闭关键词重试。命中后立即重试，单步最多重试此次数（0–10）。',
      'settings.keywordRetryKeywords': '关键词列表',
      'settings.keywordRetryKeywordsHelp': '每行一个关键词，不区分大小写。最多 100 个关键词，合计 4000 个字符以内。',
      'settings.keywordRetryKeywordsEmpty': '还没有关键词。添加一个关键词即可启用关键词重试。',
      'settings.keywordPlaceholder': '关键词，例如 data_inspection_failed',
      'settings.keywordAdd': '添加关键词',
      'settings.keywordRemove': '删除关键词',
      'settings.keywordLimitCount': '最多支持 100 个关键词。',
      'settings.keywordLimitLength': '关键词列表最多 4000 个字符。',
      'settings.save': '保存',
      'settings.saving': '保存中…',
      'settings.saved': '已保存',
      'settings.failed': '保存失败',
      'settings.invalid': '请输入有效值',
      'settings.loading': '加载中…',
      'settings.unavailable': '配置表单不可用',
      'settings.readOnly': '当前配置在此 profile 中为只读',
      'settings.overridden': '已覆盖',
      'settings.reset': '恢复默认',
      'request.title': '实际发送给模型的内容',
      'request.keyword': '命中关键词',
      'request.retry': '重试',
      'request.expand': '展开请求内容',
      'request.collapse': '收起请求内容',
      'request.messages': '消息数',
      'request.tools': '工具数',
      'request.copy': '复制',
      'request.copied': '已复制',
      'request.failureTitle': '实际发送给模型的内容（本次失败请求）',
      'output.failedTitle': '已输出内容（请求失败前）',
      'output.discardedTitle': '已输出内容（本次请求未保留）',
      'output.expand': '展开已输出内容',
      'output.collapse': '收起已输出内容',
      'output.reasoning': '推理过程',
      'output.text': '输出文本',
      'output.toolCalls': '工具调用',
      'output.chars': '字符',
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
      'settings.title': '再試行設定',
      'settings.intro': '自動再試行は組み込みポリシーの後に実行されます。課金、認証、コンテンツ、コンテキスト、設定のエラーは自動再試行されません。',
      'settings.autoSave': '変更は自動的に保存され、すぐに反映されます。再起動は不要です。',
      'settings.timeoutMs': 'ユーザーを待つ時間（ミリ秒）',
      'settings.autoRetryMax': '自動再試行回数',
      'settings.autoRetryInitialDelayMs': '初回遅延（ミリ秒）',
      'settings.autoRetryMaxDelayMs': '最大遅延（ミリ秒）',
      'settings.keywordSectionTitle': 'キーワードによる再試行',
      'settings.keywordSectionNote': '応答またはエラーメッセージに設定したキーワードが含まれると、同じステップを直ちに再試行します。',
      'settings.keywordRetryMax': 'キーワード再試行回数',
      'settings.keywordRetryMaxHelp': '0 でキーワード再試行を無効にします。一致すると直ちに再試行し、1 ステップあたりこの回数まで実行します（0–10）。',
      'settings.keywordRetryKeywords': '再試行キーワード',
      'settings.keywordRetryKeywordsHelp': '1 行に 1 キーワード。大文字・小文字は区別しません。最大 100 キーワード、合計 4000 文字まで。',
      'settings.keywordRetryKeywordsEmpty': 'キーワードはまだありません。キーワードを追加すると再試行が有効になります。',
      'settings.keywordPlaceholder': 'キーワード（例: data_inspection_failed）',
      'settings.keywordAdd': 'キーワードを追加',
      'settings.keywordRemove': 'キーワードを削除',
      'settings.keywordLimitCount': 'キーワードは最大 100 個までです。',
      'settings.keywordLimitLength': 'キーワード一覧は合計 4000 文字までです。',
      'settings.save': '保存',
      'settings.saving': '保存中…',
      'settings.saved': '保存しました',
      'settings.failed': '保存に失敗しました',
      'settings.invalid': '有効な値を入力してください',
      'settings.loading': '読み込み中…',
      'settings.unavailable': '設定フォームは利用できません',
      'settings.readOnly': 'このプロファイルでは読み取り専用です',
      'settings.overridden': '上書き済み',
      'settings.reset': '既定に戻す',
      'request.title': 'モデルへ送信した内容',
      'request.keyword': '一致したキーワード',
      'request.retry': 'リトライ',
      'request.expand': 'リクエスト内容を表示',
      'request.collapse': 'リクエスト内容を隠す',
      'request.messages': 'メッセージ数',
      'request.tools': 'ツール数',
      'request.copy': 'コピー',
      'request.copied': 'コピーしました',
      'request.failureTitle': 'モデルへ送信した内容（失敗したリクエスト）',
      'output.failedTitle': '出力済みの内容（リクエスト失敗前）',
      'output.discardedTitle': '出力済みの内容（このリクエストは保持されませんでした）',
      'output.expand': '出力済みの内容を表示',
      'output.collapse': '出力済みの内容を隠す',
      'output.reasoning': '推論',
      'output.text': '出力テキスト',
      'output.toolCalls': 'ツール呼び出し',
      'output.chars': '文字',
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
      'settings.title': 'Configuración de reintentos',
      'settings.intro': 'Los reintentos automáticos se ejecutan después de las políticas integradas. Los errores de facturación, autenticación, contenido, contexto y configuración nunca se reintentan.',
      'settings.autoSave': 'Los cambios se guardan automáticamente y se aplican de inmediato. No es necesario reiniciar.',
      'settings.timeoutMs': 'Tiempo de espera del usuario (ms)',
      'settings.autoRetryMax': 'Reintentos automáticos',
      'settings.autoRetryInitialDelayMs': 'Primer retardo (ms)',
      'settings.autoRetryMaxDelayMs': 'Retardo máximo (ms)',
      'settings.keywordSectionTitle': 'Reintentos activados por palabra clave',
      'settings.keywordSectionNote': 'Reintenta el mismo paso de inmediato cuando una respuesta o un mensaje de error contenga alguna palabra clave configurada.',
      'settings.keywordRetryMax': 'Reintentos por palabra clave',
      'settings.keywordRetryMaxHelp': '0 desactiva los reintentos por palabra clave. Cada coincidencia reintenta de inmediato, hasta este número de veces por paso (0–10).',
      'settings.keywordRetryKeywords': 'Palabras clave para reintentar',
      'settings.keywordRetryKeywordsHelp': 'Una palabra clave por fila. La coincidencia no distingue mayúsculas. Hasta 100 palabras clave y 4000 caracteres en total.',
      'settings.keywordRetryKeywordsEmpty': 'Aún no hay palabras clave. Añade una para activar los reintentos por palabra clave.',
      'settings.keywordPlaceholder': 'Palabra clave, p. ej. data_inspection_failed',
      'settings.keywordAdd': 'Añadir palabra clave',
      'settings.keywordRemove': 'Eliminar palabra clave',
      'settings.keywordLimitCount': 'Se admiten hasta 100 palabras clave.',
      'settings.keywordLimitLength': 'La lista de palabras clave está limitada a 4000 caracteres.',
      'settings.save': 'Guardar',
      'settings.saving': 'Guardando…',
      'settings.saved': 'Guardado',
      'settings.failed': 'Error al guardar',
      'settings.invalid': 'Introduce un valor válido',
      'settings.loading': 'Cargando…',
      'settings.unavailable': 'Formulario de configuración no disponible',
      'settings.readOnly': 'Solo lectura en este perfil',
      'settings.overridden': 'Sobrescrito',
      'settings.reset': 'Restablecer',
      'request.title': 'Contenido enviado al modelo',
      'request.keyword': 'Palabra clave coincidente',
      'request.retry': 'Reintento',
      'request.expand': 'Mostrar contenido de la solicitud',
      'request.collapse': 'Ocultar contenido de la solicitud',
      'request.messages': 'Mensajes',
      'request.tools': 'Herramientas',
      'request.copy': 'Copiar',
      'request.copied': 'Copiado',
      'request.failureTitle': 'Contenido enviado al modelo (esta solicitud fallida)',
      'output.failedTitle': 'Contenido ya emitido (antes de que fallara esta solicitud)',
      'output.discardedTitle': 'Contenido ya emitido (esta solicitud no se conservó)',
      'output.expand': 'Mostrar contenido emitido',
      'output.collapse': 'Ocultar contenido emitido',
      'output.reasoning': 'Razonamiento',
      'output.text': 'Texto de salida',
      'output.toolCalls': 'Llamadas a herramientas',
      'output.chars': 'caracteres',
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
      'settings.title': 'Paramètres de nouvelle tentative',
      'settings.intro': 'Les tentatives automatiques s’exécutent après les politiques intégrées. Les erreurs de facturation, d’authentification, de contenu, de contexte et de configuration ne sont jamais réessayées.',
      'settings.autoSave': 'Les modifications sont enregistrées automatiquement et s’appliquent immédiatement. Aucun redémarrage nécessaire.',
      'settings.timeoutMs': 'Délai d’attente de l’utilisateur (ms)',
      'settings.autoRetryMax': 'Tentatives automatiques',
      'settings.autoRetryInitialDelayMs': 'Premier délai (ms)',
      'settings.autoRetryMaxDelayMs': 'Délai maximal (ms)',
      'settings.keywordSectionTitle': 'Nouvelles tentatives déclenchées par mot-clé',
      'settings.keywordSectionNote': 'Relance immédiatement la même étape lorsqu’une réponse ou un message d’erreur contient un mot-clé configuré.',
      'settings.keywordRetryMax': 'Tentatives par mot-clé',
      'settings.keywordRetryMaxHelp': '0 désactive les tentatives par mot-clé. Chaque correspondance déclenche une nouvelle tentative immédiate, jusqu’à ce nombre par étape (0–10).',
      'settings.keywordRetryKeywords': 'Mots-clés de nouvelle tentative',
      'settings.keywordRetryKeywordsHelp': 'Un mot-clé par ligne. La casse n’est pas prise en compte. Jusqu’à 100 mots-clés, 4000 caractères au total.',
      'settings.keywordRetryKeywordsEmpty': 'Aucun mot-clé pour le moment. Ajoutez-en un pour activer les tentatives par mot-clé.',
      'settings.keywordPlaceholder': 'Mot-clé, p. ex. data_inspection_failed',
      'settings.keywordAdd': 'Ajouter un mot-clé',
      'settings.keywordRemove': 'Supprimer le mot-clé',
      'settings.keywordLimitCount': 'Jusqu’à 100 mots-clés sont pris en charge.',
      'settings.keywordLimitLength': 'La liste de mots-clés est limitée à 4000 caractères.',
      'settings.save': 'Enregistrer',
      'settings.saving': 'Enregistrement…',
      'settings.saved': 'Enregistré',
      'settings.failed': 'Échec de l’enregistrement',
      'settings.invalid': 'Saisissez une valeur valide',
      'settings.loading': 'Chargement…',
      'settings.unavailable': 'Formulaire de configuration indisponible',
      'settings.readOnly': 'Lecture seule dans ce profil',
      'settings.overridden': 'Remplacé',
      'settings.reset': 'Réinitialiser',
      'request.title': 'Contenu envoyé au modèle',
      'request.keyword': 'Mot-clé correspondant',
      'request.retry': 'Nouvelle tentative',
      'request.expand': 'Afficher le contenu de la requête',
      'request.collapse': 'Masquer le contenu de la requête',
      'request.messages': 'Messages',
      'request.tools': 'Outils',
      'request.copy': 'Copier',
      'request.copied': 'Copié',
      'request.failureTitle': 'Contenu envoyé au modèle (cette requête échouée)',
      'output.failedTitle': 'Contenu déjà émis (avant l’échec de cette requête)',
      'output.discardedTitle': 'Contenu déjà émis (cette requête n’a pas été conservée)',
      'output.expand': 'Afficher le contenu émis',
      'output.collapse': 'Masquer le contenu émis',
      'output.reasoning': 'Raisonnement',
      'output.text': 'Texte de sortie',
      'output.toolCalls': 'Appels d’outils',
      'output.chars': 'caractères',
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
      'settings.title': 'Wiederholungseinstellungen',
      'settings.intro': 'Automatische Wiederholungen laufen nach den integrierten Richtlinien. Abrechnungs-, Authentifizierungs-, Inhalts-, Kontext- und Konfigurationsfehler werden nie automatisch wiederholt.',
      'settings.autoSave': 'Änderungen werden automatisch gespeichert und sofort angewendet. Kein Neustart nötig.',
      'settings.timeoutMs': 'Wartezeit auf Benutzer (ms)',
      'settings.autoRetryMax': 'Automatische Wiederholungen',
      'settings.autoRetryInitialDelayMs': 'Erste Verzögerung (ms)',
      'settings.autoRetryMaxDelayMs': 'Maximale Verzögerung (ms)',
      'settings.keywordSectionTitle': 'Durch Schlüsselwort ausgelöste Wiederholungen',
      'settings.keywordSectionNote': 'Wiederholt denselben Schritt sofort, wenn eine Antwort oder Fehlermeldung ein konfiguriertes Schlüsselwort enthält.',
      'settings.keywordRetryMax': 'Wiederholungen bei Schlüsselwort',
      'settings.keywordRetryMaxHelp': '0 deaktiviert Schlüsselwort-Wiederholungen. Bei jeder Übereinstimmung wird sofort wiederholt, bis zu dieser Anzahl pro Schritt (0–10).',
      'settings.keywordRetryKeywords': 'Schlüsselwörter für Wiederholung',
      'settings.keywordRetryKeywordsHelp': 'Ein Schlüsselwort pro Zeile. Groß-/Kleinschreibung wird ignoriert. Bis zu 100 Schlüsselwörter, insgesamt 4000 Zeichen.',
      'settings.keywordRetryKeywordsEmpty': 'Noch keine Schlüsselwörter. Fügen Sie eines hinzu, um Schlüsselwort-Wiederholungen zu aktivieren.',
      'settings.keywordPlaceholder': 'Schlüsselwort, z. B. data_inspection_failed',
      'settings.keywordAdd': 'Schlüsselwort hinzufügen',
      'settings.keywordRemove': 'Schlüsselwort entfernen',
      'settings.keywordLimitCount': 'Es werden bis zu 100 Schlüsselwörter unterstützt.',
      'settings.keywordLimitLength': 'Die Schlüsselwortliste ist auf 4000 Zeichen begrenzt.',
      'settings.save': 'Speichern',
      'settings.saving': 'Speichern…',
      'settings.saved': 'Gespeichert',
      'settings.failed': 'Speichern fehlgeschlagen',
      'settings.invalid': 'Gültigen Wert eingeben',
      'settings.loading': 'Wird geladen…',
      'settings.unavailable': 'Konfigurationsformular nicht verfügbar',
      'settings.readOnly': 'In diesem Profil schreibgeschützt',
      'settings.overridden': 'Überschrieben',
      'settings.reset': 'Zurücksetzen',
      'request.title': 'An das Modell gesendeter Inhalt',
      'request.keyword': 'Treffer-Keyword',
      'request.retry': 'Wiederholung',
      'request.expand': 'Anfrageinhalt anzeigen',
      'request.collapse': 'Anfrageinhalt ausblenden',
      'request.messages': 'Nachrichten',
      'request.tools': 'Werkzeuge',
      'request.copy': 'Kopieren',
      'request.copied': 'Kopiert',
      'request.failureTitle': 'An das Modell gesendeter Inhalt (diese fehlgeschlagene Anfrage)',
      'output.failedTitle': 'Bereits ausgegebener Inhalt (vor dem Fehlschlagen dieser Anfrage)',
      'output.discardedTitle': 'Bereits ausgegebener Inhalt (diese Anfrage wurde nicht übernommen)',
      'output.expand': 'Ausgegebenen Inhalt anzeigen',
      'output.collapse': 'Ausgegebenen Inhalt ausblenden',
      'output.reasoning': 'Denkprozess',
      'output.text': 'Ausgabetext',
      'output.toolCalls': 'Werkzeugaufrufe',
      'output.chars': 'Zeichen',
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
      'settings.title': 'Настройки повтора',
      'settings.intro': 'Автоматические повторы запускаются после встроенных политик. Ошибки оплаты, аутентификации, контента, контекста и конфигурации никогда не повторяются автоматически.',
      'settings.autoSave': 'Изменения сохраняются автоматически и сразу применяются. Перезапуск не требуется.',
      'settings.timeoutMs': 'Ожидание пользователя (мс)',
      'settings.autoRetryMax': 'Автоматические повторы',
      'settings.autoRetryInitialDelayMs': 'Первая задержка (мс)',
      'settings.autoRetryMaxDelayMs': 'Максимальная задержка (мс)',
      'settings.keywordSectionTitle': 'Повторы, вызванные ключевым словом',
      'settings.keywordSectionNote': 'Немедленно повторяет тот же шаг, если ответ или сообщение об ошибке содержит заданное ключевое слово.',
      'settings.keywordRetryMax': 'Повторы по ключевому слову',
      'settings.keywordRetryMaxHelp': '0 отключает повторы по ключевому слову. При совпадении запрос повторяется сразу, не более указанного числа раз на шаг (0–10).',
      'settings.keywordRetryKeywords': 'Ключевые слова для повтора',
      'settings.keywordRetryKeywordsHelp': 'По одному ключевому слову в строке. Регистр не учитывается. До 100 ключевых слов, всего до 4000 символов.',
      'settings.keywordRetryKeywordsEmpty': 'Ключевых слов пока нет. Добавьте слово, чтобы включить повторы по ключевым словам.',
      'settings.keywordPlaceholder': 'Ключевое слово, например data_inspection_failed',
      'settings.keywordAdd': 'Добавить ключевое слово',
      'settings.keywordRemove': 'Удалить ключевое слово',
      'settings.keywordLimitCount': 'Поддерживается до 100 ключевых слов.',
      'settings.keywordLimitLength': 'Длина списка ключевых слов ограничена 4000 символами.',
      'settings.save': 'Сохранить',
      'settings.saving': 'Сохранение…',
      'settings.saved': 'Сохранено',
      'settings.failed': 'Не удалось сохранить',
      'settings.invalid': 'Введите корректное значение',
      'settings.loading': 'Загрузка…',
      'settings.unavailable': 'Форма конфигурации недоступна',
      'settings.readOnly': 'Только чтение в этом профиле',
      'settings.overridden': 'Переопределено',
      'settings.reset': 'Сбросить',
      'request.title': 'Содержимое, отправленное модели',
      'request.keyword': 'Совпавшее ключевое слово',
      'request.retry': 'Повтор',
      'request.expand': 'Показать содержимое запроса',
      'request.collapse': 'Скрыть содержимое запроса',
      'request.messages': 'Сообщения',
      'request.tools': 'Инструменты',
      'request.copy': 'Копировать',
      'request.copied': 'Скопировано',
      'request.failureTitle': 'Содержимое, отправленное модели (этот неудачный запрос)',
      'output.failedTitle': 'Уже выведенное содержимое (до сбоя этого запроса)',
      'output.discardedTitle': 'Уже выведенное содержимое (этот запрос не был сохранён)',
      'output.expand': 'Показать выведенное содержимое',
      'output.collapse': 'Скрыть выведенное содержимое',
      'output.reasoning': 'Рассуждения',
      'output.text': 'Выходной текст',
      'output.toolCalls': 'Вызовы инструментов',
      'output.chars': 'симв.',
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
      'settings.title': 'Configurações de nova tentativa',
      'settings.intro': 'As novas tentativas automáticas são executadas após as políticas integradas. Erros de cobrança, autenticação, conteúdo, contexto e configuração nunca são repetidos automaticamente.',
      'settings.autoSave': 'As alterações são salvas automaticamente e aplicadas imediatamente. Não é necessário reiniciar.',
      'settings.timeoutMs': 'Tempo de espera do usuário (ms)',
      'settings.autoRetryMax': 'Novas tentativas automáticas',
      'settings.autoRetryInitialDelayMs': 'Primeiro atraso (ms)',
      'settings.autoRetryMaxDelayMs': 'Atraso máximo (ms)',
      'settings.keywordSectionTitle': 'Tentativas acionadas por palavra-chave',
      'settings.keywordSectionNote': 'Tenta novamente a mesma etapa imediatamente quando uma resposta ou mensagem de erro contém uma palavra-chave configurada.',
      'settings.keywordRetryMax': 'Tentativas por palavra-chave',
      'settings.keywordRetryMaxHelp': '0 desativa as tentativas por palavra-chave. Cada correspondência tenta novamente imediatamente, até este número de vezes por etapa (0–10).',
      'settings.keywordRetryKeywords': 'Palavras-chave para nova tentativa',
      'settings.keywordRetryKeywordsHelp': 'Uma palavra-chave por linha. A correspondência ignora maiúsculas e minúsculas. Até 100 palavras-chave e 4000 caracteres no total.',
      'settings.keywordRetryKeywordsEmpty': 'Nenhuma palavra-chave ainda. Adicione uma para ativar as tentativas por palavra-chave.',
      'settings.keywordPlaceholder': 'Palavra-chave, p. ex. data_inspection_failed',
      'settings.keywordAdd': 'Adicionar palavra-chave',
      'settings.keywordRemove': 'Remover palavra-chave',
      'settings.keywordLimitCount': 'Até 100 palavras-chave são suportadas.',
      'settings.keywordLimitLength': 'A lista de palavras-chave é limitada a 4000 caracteres.',
      'settings.save': 'Salvar',
      'settings.saving': 'Salvando…',
      'settings.saved': 'Salvo',
      'settings.failed': 'Falha ao salvar',
      'settings.invalid': 'Insira um valor válido',
      'settings.loading': 'Carregando…',
      'settings.unavailable': 'Formulário de configuração indisponível',
      'settings.readOnly': 'Somente leitura neste perfil',
      'settings.overridden': 'Substituído',
      'settings.reset': 'Redefinir',
      'request.title': 'Conteúdo enviado ao modelo',
      'request.keyword': 'Palavra-chave correspondente',
      'request.retry': 'Nova tentativa',
      'request.expand': 'Mostrar conteúdo da solicitação',
      'request.collapse': 'Ocultar conteúdo da solicitação',
      'request.messages': 'Mensagens',
      'request.tools': 'Ferramentas',
      'request.copy': 'Copiar',
      'request.copied': 'Copiado',
      'request.failureTitle': 'Conteúdo enviado ao modelo (esta solicitação com falha)',
      'output.failedTitle': 'Conteúdo já emitido (antes de esta solicitação falhar)',
      'output.discardedTitle': 'Conteúdo já emitido (esta solicitação não foi mantida)',
      'output.expand': 'Mostrar conteúdo emitido',
      'output.collapse': 'Ocultar conteúdo emitido',
      'output.reasoning': 'Raciocínio',
      'output.text': 'Texto de saída',
      'output.toolCalls': 'Chamadas de ferramentas',
      'output.chars': 'caracteres',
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
     * Rebuild the content an attempt had already emitted from its durable
     * compact stream.
     *
     * A completed block is repeated by its authoritative `block-end` chunk;
     * its full content replaces the deltas collected for that block, while an
     * incomplete block (common when a request fails mid-stream) keeps its
     * deltas. The extraction is lossless: every emitted character and every
     * tool-call argument fragment is kept, in block order, with no truncation.
     * Malformed records are skipped so a corrupt stream still exposes the rest
     * of the attempt.
     * @param stream - compact attempt stream from `assistant/attempt`.
     * @returns `{ parts }` in block order, or null when nothing was emitted.
     */
    function readAttemptOutput(stream) {
      if (!Array.isArray(stream)) return null
      const blocks = new Map()
      const ensureBlock = (index, kind) => {
        if (!Number.isSafeInteger(index) || index < 0) return null
        let block = blocks.get(index)
        if (block === undefined) {
          block = { kind, text: '', id: '', name: '', args: '', endText: '', endId: '', endName: '', endArgs: '' }
          blocks.set(index, block)
        } else if (block.kind !== kind) {
          // A malformed stream may reuse one block index for two kinds; keep
          // the first block and ignore the conflicting records.
          return null
        }
        return block
      }
      const appendText = (index, kind, text) => {
        if (typeof text !== 'string' || text === '') return
        const block = ensureBlock(index, kind)
        if (block !== null) block.text += text
      }
      const applyChunk = (chunk) => {
        if (chunk === null || typeof chunk !== 'object') return
        if (chunk.type === 'block-start') {
          if (chunk.blockType === 'text' || chunk.blockType === 'reasoning' || chunk.blockType === 'tool-call') {
            ensureBlock(chunk.index, chunk.blockType)
          }
          return
        }
        if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
          appendText(chunk.index, chunk.type === 'text-delta' ? 'text' : 'reasoning', chunk.text)
          return
        }
        if (chunk.type === 'tool-call-delta') {
          const block = ensureBlock(chunk.index, 'tool-call')
          if (block === null) return
          if (typeof chunk.id === 'string' && chunk.id !== '') block.id = chunk.id
          if (typeof chunk.name === 'string' && chunk.name !== '') block.name = chunk.name
          if (typeof chunk.argumentsDelta === 'string' && chunk.argumentsDelta !== '') block.args += chunk.argumentsDelta
          return
        }
        if (chunk.type !== 'block-end') return
        const finalBlock = chunk.block
        if (finalBlock === null || typeof finalBlock !== 'object') return
        if (finalBlock.type === 'text' || finalBlock.type === 'reasoning') {
          const block = ensureBlock(chunk.index, finalBlock.type)
          if (block !== null && typeof finalBlock.text === 'string') {
            block.endText = finalBlock.text
          }
          return
        }
        if (finalBlock.type === 'tool-call') {
          const block = ensureBlock(chunk.index, 'tool-call')
          if (block === null) return
          if (typeof finalBlock.id === 'string') block.endId = finalBlock.id
          if (typeof finalBlock.name === 'string') block.endName = finalBlock.name
          if (typeof finalBlock.arguments === 'string') block.endArgs = finalBlock.arguments
        }
      }
      for (const record of stream) {
        if (record === null || typeof record !== 'object') continue
        if (record.type === 'text-chunks' || record.type === 'reasoning-chunks') {
          if (!Array.isArray(record.texts)) continue
          let joined = ''
          for (const text of record.texts) {
            if (typeof text === 'string') joined += text
          }
          appendText(record.index, record.type === 'text-chunks' ? 'text' : 'reasoning', joined)
          continue
        }
        if (record.type === 'tool-call-chunks') {
          const block = ensureBlock(record.index, 'tool-call')
          if (block === null) continue
          if (typeof record.id === 'string' && record.id !== '') block.id = record.id
          if (typeof record.name === 'string' && record.name !== '') block.name = record.name
          if (Array.isArray(record.args)) {
            for (const fragment of record.args) {
              if (typeof fragment === 'string') block.args += fragment
            }
          }
          continue
        }
        if (record.type === 'chunk') applyChunk(record.chunk)
      }
      const parts = []
      const ordered = [...blocks.entries()].sort((left, right) => left[0] - right[0])
      for (const entry of ordered) {
        const block = entry[1]
        if (block.kind === 'text' || block.kind === 'reasoning') {
          const text = block.endText !== '' ? block.endText : block.text
          if (text.trim() !== '') parts.push({ type: block.kind, text })
        } else if (block.kind === 'tool-call') {
          const id = block.endId !== '' ? block.endId : block.id
          const name = block.endName !== '' ? block.endName : block.name
          const args = block.endArgs !== '' ? block.endArgs : block.args
          if (id !== '' || name !== '' || args.trim() !== '') {
            parts.push({ type: 'tool-call', id, name, arguments: args })
          }
        }
      }
      return parts.length === 0 ? null : { parts }
    }

    /**
     * Keep only valid, non-empty output parts from a view node's output data.
     * @param output - the `{ parts }` value extracted for one attempt, if any.
     * @returns normalized `{ parts }`, or null when nothing is displayable.
     */
    function normalizeAttemptOutput(output) {
      if (output === null || typeof output !== 'object' || !Array.isArray(output.parts)) return null
      const parts = []
      for (const part of output.parts) {
        if (part === null || typeof part !== 'object') continue
        if (part.type === 'text' || part.type === 'reasoning') {
          if (typeof part.text === 'string' && part.text.trim() !== '') {
            parts.push({ type: part.type, text: part.text })
          }
          continue
        }
        if (part.type === 'tool-call') {
          const id = typeof part.id === 'string' ? part.id : ''
          const name = typeof part.name === 'string' ? part.name : ''
          const args = typeof part.arguments === 'string' ? part.arguments : ''
          if (id !== '' || name !== '' || args.trim() !== '') {
            parts.push({ type: 'tool-call', id, name, arguments: args })
          }
        }
      }
      return parts.length === 0 ? null : { parts }
    }

    /**
     * Count the emitted content shown in an output panel title.
     * @param output - normalized output object.
     * @returns reasoning/text character totals and the tool-call count.
     */
    function attemptOutputSummary(output) {
      const parts = output !== null && typeof output === 'object' && Array.isArray(output.parts) ? output.parts : []
      let reasoning = 0
      let text = 0
      let toolCalls = 0
      for (const part of parts) {
        if (part === null || typeof part !== 'object') continue
        if (part.type === 'reasoning' && typeof part.text === 'string') reasoning += part.text.length
        else if (part.type === 'text' && typeof part.text === 'string') text += part.text.length
        else if (part.type === 'tool-call') toolCalls += 1
      }
      return { reasoning, text, toolCalls }
    }

    /**
     * Format emitted content as a readable transcript. The content is never
     * trimmed or shortened here.
     * @param output - normalized output object.
     * @param t - localized translator.
     * @returns plain text for the output CodeBlock.
     */
    function attemptOutputText(output, t) {
      const parts = output !== null && typeof output === 'object' && Array.isArray(output.parts) ? output.parts : []
      const sections = []
      let toolCalls = 0
      for (const part of parts) {
        if (part === null || typeof part !== 'object') continue
        if (part.type === 'reasoning' || part.type === 'text') {
          const label = part.type === 'reasoning' ? t('output.reasoning') : t('output.text')
          sections.push('[' + label + ' · ' + part.text.length + ' ' + t('output.chars') + ']\n' + part.text)
        } else if (part.type === 'tool-call') {
          toolCalls += 1
          const name = part.name !== '' ? part.name : '?'
          const id = part.id !== '' ? ' (' + part.id + ')' : ''
          sections.push('[' + t('output.toolCalls') + ' ' + toolCalls + ': ' + name + id + ']\n' + part.arguments)
        }
      }
      return sections.join('\n\n')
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
     * Conversation Definition for the request that triggered one keyword retry.
     * The Host records the canonical outbound request (`config`, `messages`,
     * `tools`, `toolHistory`, `sessionId`) and the matched keyword in the
     * `request` and `keyword` fields of the official `llm/retry` event, so the
     * row is rebuilt from the durable session log after reload or fork. One
     * row is produced per keyword retry; other retry policies and ordinary
     * failures carry no `request` field and are ignored.
     */
    const keywordRequestDefinition = {
      kind: REQUEST_KIND,
      target: 'chat',
      match(event) {
        if (event === null || typeof event !== 'object' || event.type !== 'llm/retry') return null
        const data = event.data
        if (data === null || typeof data !== 'object') return null
        if (data.policyKey !== KEYWORD_RETRY_POLICY_KEY) return null
        if (data.request === null || typeof data.request !== 'object') return null
        return { id: 'request:' + String(event.seq), role: 'start' }
      },
      start(_context, match) {
        const data = match.event.data
        return {
          seq: match.event.seq,
          turn: data.turn,
          retry: data.retry,
          maxRetries: data.maxRetries,
          keyword: typeof data.keyword === 'string' ? data.keyword : '',
          request: data.request,
        }
      },
      buildViewNode(context) {
        const state = context.state
        if (state === undefined || state === null) return null
        return {
          key: context.key,
          kind: REQUEST_KIND,
          id: context.id,
          target: 'chat',
          anchorSeq: state.seq,
          location: context.start?.location ?? context.matches[0]?.location ?? { kind: 'unresolved' },
          visibility: 'visible',
          groupTree: 'turn',
          data: {
            turn: state.turn,
            retry: state.retry,
            maxRetries: state.maxRetries,
            keyword: state.keyword,
            request: state.request,
          },
        }
      },
    }

    /**
     * Conversation Definition for the content one uncommitted attempt had
     * already emitted. Every attempt that is not committed as a normal
     * `assistant/message` — a failure, a response discarded by a retry, or an
     * aborted attempt — is settled as `assistant/attempt` with its complete
     * compact stream, so this Definition reads that durable event directly.
     * One row is produced per attempt that emitted reasoning, text or tool-call
     * arguments; attempts with no emitted content add no node. Nothing is
     * duplicated into another event or Host memory, and the row survives
     * reload, reopen, fork, and a later successful retry.
     */
    const attemptOutputDefinition = {
      kind: OUTPUT_KIND,
      target: 'chat',
      match(event) {
        if (event === null || typeof event !== 'object' || event.type !== 'assistant/attempt') return null
        const data = event.data
        if (data === null || typeof data !== 'object') return null
        return { id: String(event.seq), role: 'start' }
      },
      start(_context, match) {
        const event = match.event
        const data = event.data
        const stream = data.stream
        return {
          seq: event.seq,
          turn: typeof data.turn === 'number' ? data.turn : 0,
          step: typeof data.step === 'number' ? data.step : 0,
          failed: failureOfAttempt(stream) !== null,
          output: readAttemptOutput(stream),
        }
      },
      buildViewNode(context) {
        const state = context.state
        if (state === undefined || state === null || state.output === null) return null
        return {
          key: context.key,
          kind: OUTPUT_KIND,
          id: context.id,
          target: 'chat',
          anchorSeq: state.seq,
          location: context.start?.location ?? context.matches[0]?.location ?? { kind: 'unresolved' },
          visibility: 'visible',
          groupTree: 'turn',
          data: {
            turn: state.turn,
            step: state.step,
            seq: state.seq,
            failed: state.failed,
            output: state.output,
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
     * Build the collapsed disclosure that shows one attempt's emitted content.
     * The title always names the payload plus reasoning/text character counts
     * and the tool-call count; the content is formatted only while open.
     * @param options - normalized output, localized heading, translator, open state and toggle.
     * @returns a DSH DisclosureRow carrying a plain-text CodeBlock when open.
     */
    function outputDisclosure({ output, heading, t, open, onToggle }) {
      const summary = attemptOutputSummary(output)
      const meta = [
        t('output.reasoning') + ': ' + summary.reasoning + ' ' + t('output.chars'),
        t('output.text') + ': ' + summary.text + ' ' + t('output.chars'),
        t('output.toolCalls') + ': ' + summary.toolCalls,
      ].join(' · ')
      const title = [heading, meta, open ? t('output.collapse') : t('output.expand')].join(' · ')
      return h(DisclosureRow, {
        key: 'output-disclosure',
        icon: h('span', { key: 'icon', className: 'dsh-mrr-output-icon' }, '>_'),
        title,
        open,
        expandable: true,
        expandOnRowClick: true,
        onToggle,
        className: 'dsh-mrr-output-disclosure',
      }, open
        ? h(CodeBlock, {
          key: 'code',
          code: attemptOutputText(output, t),
          lang: 'text',
          copyLabel: t('request.copy'),
          copiedLabel: t('request.copied'),
          className: 'dsh-mrr-output-code',
        })
        : null)
    }

    /**
     * One failed-model-request row with the manual actions.
     * @param props - Chat node owner props plus the localized translator and
     *   the Session-bound Host command bridge.
     */
    function RetryRow({ node, t, retry, loadRequest }) {
      const data = node.data
      const failure = data.failure
      const seq = data.seq
      const mode = data.mode === 'turn' ? 'turn' : 'step'
      const [ready, setReady] = React.useState(false)
      const [busy, setBusy] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [done, setDone] = React.useState(false)
      const [requestOpen, setRequestOpen] = React.useState(false)
      const [requestState, setRequestState] = React.useState(null)

      React.useEffect(() => {
        setReady(false)
        setBusy(null)
        setError(null)
        setDone(false)
        setRequestOpen(false)
        setRequestState(null)
        const timer = setTimeout(() => setReady(true), REVEAL_DELAY_MS)
        // Probe once for this failure's outbound request. A historical row whose
        // snapshot the Host no longer holds simply renders without the panel.
        if (typeof loadRequest === 'function') {
          const turn = typeof data.turn === 'number' ? data.turn : 0
          loadRequest(turn).then((request) => {
            setRequestState(request !== null && typeof request === 'object' ? request : 'unavailable')
          }, () => {
            setRequestState('unavailable')
          })
        } else {
          setRequestState('unavailable')
        }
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

      const toggleRequest = () => {
        setRequestOpen((value) => !value)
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
      const code = failure === null || typeof failure !== 'object' || failure.code === undefined ? '' : failure.code
      // The failure text lives in DSH's own FailureNotice, which supplies the
      // notice styling, the inline Retry button and the busy spinner. Dismiss is
      // a shared ghost Button and the stopping state is plain status copy. The
      // scoped root row continues the notice surface behind that trailing slot,
      // so Retry and Dismiss read as one action pair inside a single card.
      const noticeText = [
        t('message.title') + ': ' + message + (code === '' ? '' : ' (' + code + ')'),
        mode === 'turn' ? t('message.turnRetry') : '',
        error === null ? '' : error,
      ].filter(part => part !== '').join(' ')
      // The failed attempt's own outbound request, fetched lazily from the Host
      // when the disclosure is opened. It is collapsed by default like the
      // keyword-retry request rows; the title always names what it is.
      const requestReady = requestState !== null && typeof requestState === 'object'
      const requestText = requestReady ? JSON.stringify(requestState, null, 2) : ''
      const requestMessages = requestReady && Array.isArray(requestState.messages) ? requestState.messages.length : 0
      const requestTools = requestReady && Array.isArray(requestState.tools) ? requestState.tools.length : 0
      const requestTitle = [
        t('request.failureTitle'),
        t('request.messages') + ': ' + requestMessages + ' · ' + t('request.tools') + ': ' + requestTools,
        requestOpen ? t('request.collapse') : t('request.expand'),
      ].join(' · ')
      return h('div', {
        role: 'group',
        'aria-label': t('message.title'),
        'aria-busy': busy !== null || undefined,
        'data-model-request-retry': seq,
        className: 'dsh-mrr-failure',
      }, [
        // The row owns its stylesheet: the settings card is not mounted while
        // reading a conversation, so emitting CSS only there would leave the
        // failure row without its layout rules.
        scopedStyle('style'),
        h(FailureNotice, {
          key: 'notice',
          className: 'dsh-mrr-failure-notice',
          message: noticeText,
          role: 'status',
          retryLabel: busy === 'retry' ? t('status.retrying') : t('action.retry'),
          retryBusy: busy === 'retry',
          retryDisabled: busy !== null,
          onRetry: () => run('retry'),
        }),
        busy === 'cancel'
          ? h('span', { key: 'stopping', className: 'dsh-mrr-failure-status', role: 'status' }, t('status.dismissing'))
          : busy === null
            ? h(Button, { key: 'dismiss', variant: 'ghost', size: 'sm', className: 'dsh-mrr-failure-dismiss', onClick: dismiss }, t('action.dismiss'))
            : null,
        requestReady
          ? h('div', { key: 'request', className: 'dsh-mrr-request' }, [
            h(DisclosureRow, {
              key: 'disclosure',
              icon: h('span', { key: 'icon', className: 'dsh-mrr-request-icon' }, '{ }'),
              title: requestTitle,
              open: requestOpen,
              expandable: true,
              expandOnRowClick: true,
              onToggle: toggleRequest,
              className: 'dsh-mrr-request-disclosure',
            }, requestOpen
              ? h(CodeBlock, {
                key: 'code',
                code: requestText,
                lang: 'json',
                copyLabel: t('request.copy'),
                copiedLabel: t('request.copied'),
                className: 'dsh-mrr-request-code',
              })
              : null),
          ])
          : null,
      ])
    }

    const SETTINGS_FIELDS = [
      { key: 'timeoutMs', min: 0, max: 3_600_000, step: 1_000 },
      { key: 'autoRetryMax', min: 0, max: 10, step: 1 },
      { key: 'autoRetryInitialDelayMs', min: 0, max: 600_000, step: 100 },
      { key: 'autoRetryMaxDelayMs', min: 0, max: 600_000, step: 100 },
    ]
    const KEYWORD_RETRY_MAX_FIELD = { key: 'keywordRetryMax', min: 0, max: 10, step: 1 }
    const SETTINGS_DEFAULTS = {
      timeoutMs: 0,
      autoRetryMax: 3,
      autoRetryInitialDelayMs: 1_000,
      autoRetryMaxDelayMs: 8_000,
      keywordRetryMax: 1,
      keywordRetryKeywords: '',
    }
    const KEYWORD_FIELD = 'keywordRetryKeywords'
    const KEYWORD_RETRY_MAX_HELP_ID = 'dsh-mrr-setting-keywordRetryMax-help'
    const KEYWORD_LIST_LABEL_ID = 'dsh-mrr-setting-keywordRetryKeywords-label'
    const KEYWORD_LIST_HELP_ID = 'dsh-mrr-setting-keywordRetryKeywords-help'
    const KEYWORD_LIST_ERROR_ID = 'dsh-mrr-setting-keywordRetryKeywords-error'
    /** Host bounds shared with the keyword list parser (keep in sync with src/protocol.js). */
    const MAX_KEYWORD_COUNT = 100
    const MAX_KEYWORD_TEXT_LENGTH = 4000
    /** Host keyword separators; accepted in legacy values and pasted rows. */
    const KEYWORD_SEPARATOR = /[\n\r,，、;；]+/

    /**
     * Split rows into the canonical keyword list the Host will use. Each row
     * may itself carry a pasted comma/semicolon/newline-separated list, so the
     * editor matches the Host parser and never saves a value the Host would
     * reinterpret differently. Case-only duplicates collapse onto the first
     * spelling, mirroring parseKeywordList.
     */
    function normalizeKeywordRows(rows) {
      const seen = new Set()
      const keywords = []
      for (const row of Array.isArray(rows) ? rows : []) {
        if (typeof row !== 'string') continue
        for (const part of row.split(KEYWORD_SEPARATOR)) {
          const keyword = part.trim()
          if (keyword === '') continue
          const folded = keyword.toLowerCase()
          if (seen.has(folded)) continue
          seen.add(folded)
          keywords.push(keyword)
        }
      }
      return keywords
    }

    /** Parse a stored keyword string (including legacy comma values) into rows. */
    function parseKeywordRows(raw) {
      return normalizeKeywordRows([typeof raw === 'string' ? raw : ''])
    }

    /**
     * Validate the Host's list bounds before writing. Without this check the
     * Host would silently keep only the first 100 rows or 4000 characters and
     * the editor would appear to lose the user's entries after saving.
     */
    function keywordListLimit(rows) {
      const keywords = normalizeKeywordRows(rows)
      if (keywords.length > MAX_KEYWORD_COUNT) return { keywords, error: 'count' }
      if (keywords.join('\n').length > MAX_KEYWORD_TEXT_LENGTH) return { keywords, error: 'length' }
      return { keywords, error: null }
    }

    /**
     * Bundle configuration card, following the same live-config pattern as
     * dsh-context: a volatile Config schema on the Host, a ConfigForm obtained
     * from configForms, and a root-scoped plugins.bundle.config contribution.
     *
     * The numeric controls and every keyword row are DSH's shared Input
     * primitive. Numeric rows keep the compact label-left / right-aligned
     * 118px layout. The keyword section follows the rule-list pattern used by
     * sibling plugins: a titled group, a help line, one row per keyword with a
     * full-width Input and a shared ghost remove button, and an Add keyword
     * button in the field head. The native wrapper keeps DSH's own height,
     * radius, border, background, and focus ring.
     * @param props - configForms form and the localized translator.
     */
    function ConfigPanel({ configForm, t }) {
      const subscribe = React.useCallback((listener) => configForm.subscribe(listener), [configForm])
      const readSnapshot = React.useCallback(() => configForm.getSnapshot(), [configForm])
      const snapshot = React.useSyncExternalStore(subscribe, readSnapshot, readSnapshot)
      const [drafts, setDrafts] = React.useState({})
      const [invalid, setInvalid] = React.useState(null)
      const [busyField, setBusyField] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [keywordError, setKeywordError] = React.useState(null)

      const style = scopedStyle('style')
      const header = h('div', { key: 'head', className: 'dsh-mrr-settings-group' }, [
        h('h3', { key: 'title', className: 'dsh-mrr-settings-title', children: t('settings.title') }),
        h('p', { key: 'intro', className: 'dsh-mrr-settings-intro', children: t('settings.intro') }),
      ])
      if (snapshot.status !== 'ready' || snapshot.value === null || snapshot.value === undefined) {
        return h(React.Fragment, null, [
          style,
          h('div', { key: 'panel', className: 'dsh-mrr-settings' }, [
            header,
            h('p', { key: 'state', className: 'dsh-mrr-settings-note', role: 'status', children: t(snapshot.status === 'loading' ? 'settings.loading' : 'settings.unavailable') }),
          ]),
        ])
      }

      const writable = snapshot.writable === true
      const busy = busyField !== null
      const disabled = busy || !writable
      const currentNumber = key => snapshot.value[key] ?? SETTINGS_DEFAULTS[key]
      const currentKeywords = () => {
        const value = snapshot.value[KEYWORD_FIELD] ?? SETTINGS_DEFAULTS[KEYWORD_FIELD]
        return typeof value === 'string' ? value : String(value)
      }
      const currentKeywordRows = () => parseKeywordRows(currentKeywords())
      const keywordRows = () => {
        const draft = drafts[KEYWORD_FIELD]
        return Array.isArray(draft) ? draft : currentKeywordRows()
      }
      const textOf = key => {
        const draft = drafts[key]
        if (typeof draft === 'string') return draft
        return String(currentNumber(key))
      }
      const clearDraft = key => {
        setDrafts(previous => {
          if (!(key in previous)) return previous
          const next = { ...previous }
          delete next[key]
          return next
        })
      }
      const change = (key, value) => {
        setDrafts(previous => ({ ...previous, [key]: value }))
        if (invalid === key) setInvalid(null)
        if (notice !== null) setNotice(null)
      }
      // Each field saves itself on blur or Enter: numeric values must be
      // integers within bounds, while the keyword list is normalized to the
      // Host parser's separators, deduplicated, and bounded. A rejected draft
      // stays visible with inline feedback and the last accepted value remains
      // in effect.
      const save = async (key, value) => {
        setBusyField(key)
        setNotice(null)
        try {
          const accepted = await configForm.set(key, value)
          if (accepted) {
            setNotice('saved')
            clearDraft(key)
          } else {
            setNotice('failed')
          }
        } catch (_error) {
          setNotice('failed')
        } finally {
          setBusyField(null)
        }
      }
      const commit = async field => {
        if (busy || !writable) return
        const draft = drafts[field.key]
        if (typeof draft !== 'string') return
        const text = draft.trim()
        const value = Number(text)
        if (text === '' || !Number.isFinite(value) || !Number.isInteger(value) || value < field.min || value > field.max) {
          setInvalid(field.key)
          return
        }
        setInvalid(null)
        if (value === Number(currentNumber(field.key))) {
          clearDraft(field.key)
          return
        }
        await save(field.key, value)
      }
      const commitKeywords = async (rowsOverride) => {
        if (busy || !writable) return
        const rows = Array.isArray(rowsOverride) ? rowsOverride : keywordRows()
        const { keywords, error } = keywordListLimit(rows)
        if (error !== null) {
          setKeywordError(error)
          return
        }
        setKeywordError(null)
        const value = keywords.join('\n')
        if (value === currentKeywordRows().join('\n')) {
          clearDraft(KEYWORD_FIELD)
          return
        }
        await save(KEYWORD_FIELD, value)
      }
      const editKeyword = (index, value) => {
        if (busy || !writable) return
        setDrafts(previous => {
          const base = Array.isArray(previous[KEYWORD_FIELD]) ? previous[KEYWORD_FIELD] : currentKeywordRows()
          return { ...previous, [KEYWORD_FIELD]: base.map((row, position) => position === index ? value : row) }
        })
        if (keywordError !== null) setKeywordError(null)
        if (notice !== null) setNotice(null)
      }
      const addKeyword = () => {
        if (busy || !writable) return
        setDrafts(previous => {
          const base = Array.isArray(previous[KEYWORD_FIELD]) ? previous[KEYWORD_FIELD] : currentKeywordRows()
          return { ...previous, [KEYWORD_FIELD]: [...base, ''] }
        })
        if (keywordError !== null) setKeywordError(null)
        if (notice !== null) setNotice(null)
      }
      const removeKeyword = index => {
        if (busy || !writable) return
        const next = keywordRows().filter((_, position) => position !== index)
        setDrafts(previous => ({ ...previous, [KEYWORD_FIELD]: next }))
        if (keywordError !== null) setKeywordError(null)
        if (notice !== null) setNotice(null)
        // A remove is a discrete change; persist it even if focus leaves the
        // list through an element that never fires a useful blur event.
        void commitKeywords(next)
      }
      const onKeywordFieldBlur = event => {
        const related = event?.relatedTarget
        if (related !== null && related !== undefined
          && typeof event?.currentTarget?.contains === 'function'
          && event.currentTarget.contains(related)) return
        void commitKeywords()
      }
      const onKeywordFieldKeyDown = event => {
        if (busy || !writable) return
        if (event?.target?.tagName === 'BUTTON') return
        if (event.key === 'Enter') {
          event.preventDefault()
          void commitKeywords()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          clearDraft(KEYWORD_FIELD)
          if (keywordError !== null) setKeywordError(null)
        }
      }
      const onInputKeyDown = (key, event) => {
        if (busy || !writable) return
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          clearDraft(key)
          if (invalid === key) setInvalid(null)
        }
      }
      const numericField = (field, helpId, helpKey) => {
        const errorId = 'dsh-mrr-setting-' + field.key + '-error'
        const describedBy = [helpId, invalid === field.key ? errorId : null].filter(Boolean).join(' ') || undefined
        const label = h('label', {
          key: 'label',
          id: 'dsh-mrr-setting-' + field.key + '-label',
          className: 'dsh-mrr-label',
          htmlFor: 'dsh-mrr-setting-' + field.key,
          children: t('settings.' + field.key),
        })
        return h('div', {
          key: field.key,
          className: 'dsh-mrr-field',
        }, [
          h('div', { key: 'row', className: 'dsh-mrr-row' }, [
            helpId === undefined
              ? label
              : h('div', { key: 'stack', className: 'dsh-mrr-label-stack' }, [
                label,
                h('p', { key: 'help', id: helpId, className: 'dsh-mrr-help', children: t(helpKey) }),
              ]),
            h(Input, {
              key: 'input',
              id: 'dsh-mrr-setting-' + field.key,
              className: 'dsh-mrr-input'
                + (invalid === field.key ? ' dsh-mrr-input-invalid' : '')
                + (disabled ? ' dsh-mrr-input-disabled' : ''),
              type: 'text',
              inputMode: 'numeric',
              autoComplete: 'off',
              spellCheck: false,
              min: field.min,
              max: field.max,
              step: field.step,
              'data-model-request-retry-setting': field.key,
              'aria-describedby': describedBy,
              'aria-invalid': invalid === field.key || undefined,
              disabled,
              value: textOf(field.key),
              onFocus: () => { if (invalid === field.key) setInvalid(null) },
              onChange: (event) => change(field.key, event.target.value),
              onBlur: () => { void commit(field) },
              onKeyDown: (event) => onInputKeyDown(field.key, event),
            }),
          ]),
          invalid === field.key
            ? h('p', {
              key: 'error',
              id: errorId,
              className: 'dsh-mrr-field-error',
              role: 'alert',
              children: t('settings.invalid'),
            })
            : null,
        ])
      }
      const rows = keywordRows()
      const keywordListField = h('div', {
        key: KEYWORD_FIELD,
        className: 'dsh-mrr-field',
        'data-model-request-retry-field': KEYWORD_FIELD,
        onBlur: onKeywordFieldBlur,
        onKeyDown: onKeywordFieldKeyDown,
      }, [
        h('div', { key: 'head', className: 'dsh-mrr-field-head' }, [
          h('span', {
            key: 'label',
            id: KEYWORD_LIST_LABEL_ID,
            className: 'dsh-mrr-label',
            children: t('settings.keywordRetryKeywords'),
          }),
          h(Button, {
            key: 'add',
            variant: 'ghost',
            size: 'sm',
            icon: h(IconPlusOutlineRegular),
            'data-model-request-retry-keyword-add': '1',
            'aria-describedby': KEYWORD_LIST_HELP_ID,
            disabled,
            onClick: addKeyword,
          }, t('settings.keywordAdd')),
        ]),
        h('p', {
          key: 'help',
          id: KEYWORD_LIST_HELP_ID,
          className: 'dsh-mrr-help',
          children: t('settings.keywordRetryKeywordsHelp'),
        }),
        rows.length === 0
          ? h('p', {
            key: 'empty',
            className: 'dsh-mrr-keyword-empty',
            'data-model-request-retry-keyword-empty': '1',
            children: t('settings.keywordRetryKeywordsEmpty'),
          })
          : h('div', {
            key: 'list',
            className: 'dsh-mrr-keyword-list',
            role: 'list',
            'aria-labelledby': KEYWORD_LIST_LABEL_ID,
            'data-model-request-retry-keyword-list': '1',
          }, rows.map((keyword, index) => h('div', {
            key: index,
            className: 'dsh-mrr-keyword-row',
            role: 'listitem',
            'data-model-request-retry-keyword-row': index,
          }, [
            h(Input, {
              key: 'input',
              id: 'dsh-mrr-setting-' + KEYWORD_FIELD + '-' + index,
              className: 'dsh-mrr-keyword-input'
                + (keywordError !== null ? ' dsh-mrr-input-invalid' : '')
                + (disabled ? ' dsh-mrr-input-disabled' : ''),
              value: keyword,
              disabled,
              spellCheck: false,
              autoComplete: 'off',
              'aria-label': t('settings.keywordRetryKeywords') + ' ' + (index + 1),
              'aria-describedby': keywordError !== null
                ? KEYWORD_LIST_HELP_ID + ' ' + KEYWORD_LIST_ERROR_ID
                : KEYWORD_LIST_HELP_ID,
              'aria-invalid': keywordError !== null || undefined,
              placeholder: t('settings.keywordPlaceholder'),
              'data-model-request-retry-setting': KEYWORD_FIELD,
              'data-model-request-retry-keyword': index,
              onChange: (event) => editKeyword(index, event.target.value),
            }),
            h(Button, {
              key: 'remove',
              variant: 'ghost',
              size: 'sm',
              icon: h(IconTrashOutlineRegular),
              'aria-label': t('settings.keywordRemove') + ' ' + (index + 1),
              title: t('settings.keywordRemove'),
              'data-model-request-retry-keyword-remove': index,
              disabled,
              onClick: () => removeKeyword(index),
            }),
          ]))),
        keywordError !== null
          ? h('p', {
            key: 'error',
            id: KEYWORD_LIST_ERROR_ID,
            className: 'dsh-mrr-field-error',
            role: 'alert',
            children: t(keywordError === 'length' ? 'settings.keywordLimitLength' : 'settings.keywordLimitCount'),
          })
          : null,
      ])

      return h(React.Fragment, null, [
        style,
        h('div', { key: 'panel', className: 'dsh-mrr-settings' }, [
          header,
          writable ? null : h('p', { key: 'readonly', className: 'dsh-mrr-settings-note', role: 'status', children: t('settings.readOnly') }),
          h('div', { key: 'fields', className: 'dsh-mrr-settings-fields' }, [
            ...SETTINGS_FIELDS.map((field) => numericField(field)),
            h('div', {
              key: 'keywordSection',
              className: 'dsh-mrr-settings-section',
              role: 'group',
              'aria-labelledby': 'dsh-mrr-setting-keyword-section-title',
            }, [
              h('h4', {
                key: 'title',
                id: 'dsh-mrr-setting-keyword-section-title',
                className: 'dsh-mrr-settings-section-title',
                children: t('settings.keywordSectionTitle'),
              }),
              h('p', {
                key: 'note',
                className: 'dsh-mrr-settings-section-note',
                children: t('settings.keywordSectionNote'),
              }),
              numericField(KEYWORD_RETRY_MAX_FIELD, KEYWORD_RETRY_MAX_HELP_ID, 'settings.keywordRetryMaxHelp'),
              keywordListField,
            ]),
          ]),
          h('div', {
            key: 'foot',
            className: 'dsh-mrr-settings-foot',
            role: notice === 'failed' ? 'alert' : 'status',
            'aria-live': 'polite',
            'data-kind': notice === 'saved' ? 'ok' : notice === 'failed' ? 'error' : undefined,
          }, busy
            ? t('settings.saving')
            : notice === 'saved'
              ? t('settings.saved')
              : notice === 'failed'
                ? t('settings.failed')
                : t('settings.autoSave')),
        ]),
      ])
    }

    /**
     * The outbound request behind one keyword-triggered retry, shown verbatim.
     * The request was captured by the Host when the attempt started; nothing
     * is truncated or sampled here, so even a very large prompt, tool catalog
     * or history stays inspectable. The disclosure is collapsed by default so
     * the conversation stays compact; its title still names the matched
     * keyword, retry number, and counts. Expanding shows the full JSON and
     * collapsing only hides it again; nothing is truncated or sampled.
     * @param props - Chat node owner props: the view node, translator.
     */
    function KeywordRequestRow({ node, t }) {
      const data = node?.data
      const request = data?.request
      const available = request !== null && typeof request === 'object'
      const [open, setOpen] = React.useState(false)
      const text = React.useMemo(
        () => (open && available ? JSON.stringify(request, null, 2) : ''),
        [open, available, request],
      )
      if (node?.visibility !== 'visible' || !available) return null
      const keyword = typeof data.keyword === 'string' ? data.keyword : ''
      const retry = typeof data.retry === 'number' ? data.retry : 0
      const maxRetries = typeof data.maxRetries === 'number' ? data.maxRetries : 0
      const messages = Array.isArray(request.messages) ? request.messages.length : 0
      const tools = Array.isArray(request.tools) ? request.tools.length : 0
      const meta = [
        keyword === '' ? '' : t('request.keyword') + ': ' + keyword,
        retry > 0 ? t('request.retry') + ' ' + retry + (maxRetries > 0 ? '/' + maxRetries : '') : '',
        t('request.messages') + ': ' + messages,
        t('request.tools') + ': ' + tools,
      ].filter((part) => part !== '').join(' · ')
      return h('div', { className: 'dsh-mrr-request' }, [
        scopedStyle('style'),
        h(DisclosureRow, {
          key: 'disclosure',
          icon: h('span', { key: 'icon', className: 'dsh-mrr-request-icon' }, '{ }'),
          title: t('request.title') + ' · ' + meta + ' · ' + (open ? t('request.collapse') : t('request.expand')),
          open,
          expandable: true,
          expandOnRowClick: true,
          onToggle: () => setOpen((value) => !value),
          className: 'dsh-mrr-request-disclosure',
        }, open
          ? h(CodeBlock, {
            key: 'code',
            code: text,
            lang: 'json',
            copyLabel: t('request.copy'),
            copiedLabel: t('request.copied'),
            className: 'dsh-mrr-request-code',
          })
          : null),
      ])
    }

    /**
     * The content one attempt had already emitted before it was settled as an
     * uncommitted attempt (failed, aborted, or discarded by a retry). The
     * disclosure is collapsed by default; its title names the payload, counts,
     * and failure state, and expanding shows the complete content. A failed
     * attempt's row remains in the conversation even after a later manual or
     * automatic retry succeeds, because the data comes from the durable
     * `assistant/attempt` stream rather than transient state.
     * @param props - Chat node owner props: the view node, translator.
     */
    function AttemptOutputRow({ node, t }) {
      const data = node?.data
      const output = normalizeAttemptOutput(data?.output)
      const [open, setOpen] = React.useState(false)
      if (node?.visibility !== 'visible' || output === null) return null
      return h('div', { className: 'dsh-mrr-output' }, [
        scopedStyle('style'),
        outputDisclosure({
          output,
          heading: t(data.failed === true ? 'output.failedTitle' : 'output.discardedTitle'),
          t,
          open,
          onToggle: () => setOpen((value) => !value),
        }),
      ])
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }), 'model-request-retry: dictionaries')
      ctx.effect(() => {
        const disposeRetry = ctx.uiConversation.events.register(definition)
        const disposeRequest = ctx.uiConversation.events.register(keywordRequestDefinition)
        const disposeOutput = ctx.uiConversation.events.register(attemptOutputDefinition)
        return () => {
          disposeOutput?.()
          disposeRequest?.()
          disposeRetry?.()
        }
      }, 'model-request-retry: conversation definitions')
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
          loadRequest: (turn) => {
            if (typeof fetch !== 'function') return Promise.resolve(null)
            const url = REQUEST_SNAPSHOT_PATH + '?sessionId=' + encodeURIComponent(sessionId) + '&turn=' + encodeURIComponent(String(turn))
            return fetch(url, { method: 'GET', headers: { accept: 'application/json' }, credentials: 'same-origin' }).then((response) => {
              if (response === null || typeof response !== 'object' || response.ok !== true) return null
              return response.json().then((body) => {
                if (body === null || typeof body !== 'object' || body.ok !== true) return null
                const request = body.request
                return request !== null && typeof request === 'object' ? request : null
              })
            }).catch(() => null)
          },
        }),
      }, RetryRow))
      ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
        name: 'conversation.chat.node',
        key: REQUEST_KIND,
        locale: NS,
      }, KeywordRequestRow))
      ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
        name: 'conversation.chat.node',
        key: OUTPUT_KIND,
        locale: NS,
      }, AttemptOutputRow))
      // Optional live settings card. It appears once the Host exposes the
      // volatile fields through configForms; deployments without them simply
      // do not get the card.
      ctx.inject(['configForms'], (formCtx) => {
        const form = formCtx.configForms.get('model-request-retry')
        formCtx.effect(() => formCtx.configForms.whileServed(['model-request-retry'], () => formCtx.slots.inject('plugins.bundle.config', () => formCtx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-model-request-retry',
          locale: NS,
          inject: () => ({ configForm: form }),
        }, ConfigPanel))), 'model-request-retry: settings card')
      })
    }

    return {
      inject: ['slots', 'sessions', 'uiConversation', 'locale', 'remote', 'remote.commands'],
      apply,
    }
  },
})
