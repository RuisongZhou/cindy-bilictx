const strings = {
  zh: {
    sections: 'Bili 设置页签',
    overview: '总览',
    sessions: '会话',
    logs: '日志',
    releases: '版本',
    refresh: '刷新',
    activityTitle: '运行详情',
    runtimeScope: '以上为累计数据，更新或重启后保留。',
    stages: (i,r,n,s,a) => `有内容可压缩 ${r} 次 · 提醒模型 ${n} 次 · 收到摘要 ${s} 份 · 已提交折叠 ${a} 次${i !== '0' ? ` · 不完整请求 ${i} 次` : ''}`,
    last: '最近一次',
    ledgerFoldCount: n => `自动压缩 ${n} 次`,
    reasons: {
      incremental:'只收到部分对话，等待完整内容', prewarm:'预热请求', route:'此连接方式不支持', target:'无法确认会话',
      deadline:'时间不够，原样发送', retained:'含单独存放的内容，原样发送', oversized:'内容过大，原样发送', failed:'处理失败，原样发送',
      'no-gateway':'没找到压缩工具，原样发送', 'unsupported-body':'请求格式不支持，原样发送', identity:'无法确认插件实例',
      disabled:'引擎未提供压缩工具', 'no-range':'暂时不用压缩', eligible:'有内容可压缩', nudged:'已提醒模型压缩', compacting:'引擎正在压缩', folded:'已使用压缩内容',
      unconfirmed:'压缩结果未确认，下次重新开始',
    },
    received: '已检查的请求',
    transforms: '整理后发送',
    errors: '失败后原样发送',
    activitySummary: (n, errors) => `${n} 次请求${errors ? ` · ${errors} 次失败` : ''}`,
    welcomeTitle: '三步开始使用',
    welcomeLead: '对话变长后，Bili 会自动压缩较早的内容，减少重复发送。你的聊天记录不会改变。',
    stepEnable: '为伙伴开启',
    stepEnableHint: '打开伙伴设置，在「主对话插件」中开启 billion-context。单个任务可在「任务插件」中选择它。',
    stepChat: '照常聊天',
    stepChatHint: '不用改变习惯。内容足够多时，当前模型会把较早的部分写成摘要。',
    stepCheck: '查看效果',
    stepCheckHint: '点输入框下方的上下文用量，可看占用和压缩记录。节省情况会汇总到这一页。',
    inputTokens: '未缓存输入 Token',
    cacheCreationTokens: '缓存写入 Token',
    byProtocol: '按接口格式',
    protocolEmpty: '暂无数据。',
    protocolUnknown: '未识别格式',
    protocolCounts: (sessions, requests, folds) =>
      `${sessions} 个会话 · ${requests} 次请求${folds === null ? '' : ' · 压缩 ' + folds + ' 次'}`,
    sessionSearch: '搜索会话名称或 ID',
    logSearch: '搜索伙伴、状态或会话 ID',
    noMatches: '没有找到匹配的记录。',
    latestNotes: tag => `${tag} 发布说明`,
    allSessions: '全部会话',
    liveSession: '运行中',
    historySession: '历史',
    sessionState: '会话状态',
    previous: '上一页',
    next: '下一页',
    recentSessions: '近期其他会话',
    nativeSessionsLoading: '正在读取 Bili 会话…',
    nativeSessionsFailed: '无法读取会话，请刷新重试。',
    nativeSessionsEmpty: '没有找到匹配的会话。',
    nativeSessionsNone: '还没有会话。为伙伴开启 billion-context 并聊几句后，会显示在这里。',
    nativeCount: (matched, total) => matched === total ? `共 ${total} 个会话` : `匹配 ${matched} 个，共 ${total} 个`,
    detailLoading: '正在读取会话详情…',
    detailFailed: '无法读取详情，请收起后重试。',
    blocks: '压缩块数',
    activeBlock: '使用中',
    inactiveBlock: '未使用',
    messages: '消息数',
    usageSamples: '近期请求用量',
    requestNumber: '请求序号',
    sessionTokensSaved: '已压缩原文 Token',
    contextUpper: '上下文最多约',
    measuredTitle: '伙伴用量',
    measuredScope: '本机用过本插件的伙伴主对话，包含开启前的历史。',
    measuredLoading: '正在读取用量…',
    measuredFailed: '用量记录不完整，暂不显示合计。',
    measuredEmpty: '还没有主对话用量。',
    measuredCoverage: u => `${u.chats} 个主对话 · ${u.turns} 轮`,
    coverageGaps: ['输入与缓存','输出','费用'],
    globalTitle: '压缩效果',
    globalScope: '按压缩后能核实的实际请求计算。',
    globalUnavailable: '暂时无法读取压缩统计。',
    globalRenderError: '压缩统计显示失败。',
    statisticsUpgrade: '当前组件不支持此统计。前往「版本」启用内置组件。',
    billingNote: '费用按参考价估算，以实际账单为准。',
    global: {
      sessions: '会话总数', requests: '请求总数', gross: '累计节省 Token', net: '净省 Token', payback: '净省费用',
      hit: '缓存命中率', input: '输入 Token', cached: '缓存读取 Token', output: '输出 Token', cost: '预估费用（美元）',
      lifetime: (live, history) => live > 0 ? `${live} 个运行中` : '',
      estimated: '历史估算',
      legacy: value => `含历史会话估算 ${value}`,
      netNote: (repay, summary) => `已扣除重建缓存 ${repay}、写摘要 ${summary}`,
      paybackNote: (saved, spent, paid) => `省下 ${saved}，花费 ${spent}${paid ? '' : '，尚未回本'}`,
    },
    dashboardError: '暂时无法读取 Bili 运行数据。',
    sessionEmpty: '还没有会话记录。',
    logScope: '保留最近 100 条。',
    logEmpty: '还没有日志。伙伴开始聊天后会显示在这里。',
    mainChat: '伙伴主对话',
    task: '任务',
    windowUse: '上下文用量 / 窗口上限',
    requestInput: '请求输入估算',
    compressed: '累计压缩 Token',
    time: '最近处理耗时',
    folds: '近期压缩记录',
    foldCounts: '原文 → 摘要',
    states: {
      received: '已检查', prepared: '已就绪', folded: '已压缩',
      'disabled-by-bili': '压缩已关闭', disabled: '压缩已关闭', 'draft-pending': '上次结果未确认，原样发送',
      'engine-local': '已改用本地引擎', 'engine-bili': '已改用 Bili', 'engine-failed': '没能切换引擎', 'engine-fallback': '本地引擎异常，已恢复 Bili',
      oversized: '内容过大，原样发送', bypassed: '处理失败，原样发送',
      'maintenance-failed': '版本操作失败', 'update-component': '已更新引擎',
      'rollback-component': '已执行版本恢复', 'remove-component': '已移除本地版本',
      'export-local-state': '已准备迁移快照', 'import-local-state': '已导入开发版状态',
      'compaction-completed': '引擎已压缩上下文', 'compaction-ended': '引擎压缩已结束', 'compaction-noop': '无需压缩上下文',
      'compaction-failed': '引擎压缩未完成', 'compaction-unconfirmed': '引擎压缩结果未确认',
    },
    engineTitle: '压缩引擎',
    companionDefault: '新伙伴主对话的默认引擎',
    defaultSaved: '已保存。已有会话的引擎保持不变。',
    defaultFailed: '未能保存默认引擎，请刷新后重试。',
    engineHint: '仅用于已授权且能确认是首轮的新主对话。普通任务和委派任务默认用 Bili。可单独切换下方会话，从下一条消息生效。两个引擎的压缩记录互相独立。',
    engineNames: {bili:'Bili', local:'本地引擎'},
    engineSelect: name => `${name} 的压缩引擎`,
    engineSwitching: '正在检查并切换…',
    engineSwitched: (name, engine) => `${name} 已改用${engine === 'local' ? '本地引擎' : ' Bili'}，发送下一条消息后生效。`,
    engineUnchanged: (name, reason) => `没能切换 ${name}：${reason}仍在使用原来的引擎。`,
    engineFallback: reason => `本地引擎已停用，这个会话已恢复使用 Bili。${reason}`,
    engineReasons: {
      storage:'本地引擎无法读写数据，请检查磁盘空间。', 'storage-unavailable':'当前 Cindy 不提供本地引擎需要的数据库功能。', integrity:'本地引擎的数据不完整，重新选择后会从头开始。',
      'option-messageTimestamps':'压缩配置开启了 messageTimestamps，本地引擎不支持。', probe:'启动检查没有通过。', session:'找不到这个会话，请先发一条消息。', busy:'正在更新版本，请稍后再试。',
      other:'运行时出错。',
    },
    engineSummary: (blocks, tokens) => `已压缩 ${blocks} 段，覆盖约 ${tokens} Token`,
    engineMore: n => `还有 ${n} 个会话，可用上方搜索查找。`,
    localTitle: '本地引擎',
    localScope: '只统计改用本地引擎的会话，与上面的 Bili 数据分开。',
    localMetrics: {sessions:'会话', folds:'压缩段数', folded:'当前覆盖原文 Token', net:'净省 Token', payback:'净省费用'},
    localPending: '覆盖量是估算值。收到压缩后的单次请求用量后，才会计算净省。',
    localMeasured: (n, priced) => `已核实 ${n} 次请求${priced < n ? `，其中 ${n - priced} 次缺少报价，不计算费用` : ''}。`,
    title: 'Bili 引擎',
    check: '检查更新',
    checkingBtn: '检查中…',
    bundled: '随包内置',
    local: '本地版本',
    localVersions: '本地版本管理',
    rollback: '恢复此版本',
    active: '使用中',
    protected: '受保护',
    retained: '可恢复',
    cached: '已缓存',
    damaged: '损坏组件',
    remove: '删除',
    confirmDelete: '确认删除',
    confirmRemove: (version, restorable) => restorable
      ? '删除 ' + version + ' 后将无法再从此处恢复该版本。'
      : '确定删除本地组件 ' + version + '？',
    cancel: '取消',
    removed: '已删除所选本地组件。',
    loading: '正在读取组件版本…',
    unavailable: '无法读取当前版本',
    current: version => `${version} 已是最新稳定版。`,
    enableBundled: version => '启用内置组件 ' + version,
    bundledAvailable: '启用后，可在「本地版本管理」中恢复旧版。',
    migrationTitle: '开发版数据迁移',
    migration: {
      export: '为同一 Cindy 账号的市场版准备当前 Bili 版本、会话和用量的快照。',
      exported: '快照已就绪。在同一账号的市场版打开「版本」页导入。',
      'import-waiting': '如曾使用本地开发版，请先在该副本的「版本」页准备快照。',
      'import-ready': '已找到此账号准备的快照。导入后将继续使用原来的 Bili 版本及状态。',
      imported: '已导入开发版的 Bili 版本、会话和用量。',
    },
    migrationExport: '准备迁移快照',
    migrationImport: '导入开发版状态',
    migrationFailed: '迁移操作未完成，请稍后重试。',
    newer: version => `可启用稳定版 ${version}。`,
    awaitingBundle: version => '上游已发布 ' + version + '。请更新 Cindy 插件包后再切换引擎。',
    updated: version => '已启用 Bili 引擎 v' + version + '。',
    ahead: latest => '当前版本高于上游最新稳定版（' + latest + '）。',
    checkFailed: '无法检查更新，请稍后重试。',
    checkLimited: time => 'GitHub 的查询次数暂时用完了（使用代理时会与他人共用），请' + (time ? '在 ' + time + ' 后' : '稍后') + '重试。当前版本可正常使用。',
    failed: '操作未完成，请稍后重试。',
    reverted: '已恢复所选本地版本。',
    automaticRollback: '新版本启动或运行异常，已自动回退到可用版本。',
    phases: {
      opening: '正在读取组件状态…',
      exporting: '正在准备迁移快照…',
      importing: '正在校验并导入迁移快照…',
      validating: '正在校验组件完整性…',
      probing: '正在验证原生折叠能力…',
      'preparing-state': '正在保存回退检查点…',
      activating: '正在启用新版本…',
      'rolling-back': '正在恢复所选版本…',
    },
  },
  en: {
    sections: 'Bili settings tabs',
    overview: 'Overview',
    sessions: 'Sessions',
    logs: 'Logs',
    releases: 'Versions',
    refresh: 'Refresh',
    activityTitle: 'Activity details',
    received: 'Requests checked',
    transforms: 'Prepared by the plugin',
    errors: 'Failed, sent unchanged',
    activitySummary: (n, errors) => `Requests ${n}${errors ? ` · Failed ${errors}` : ''}`,
    welcomeTitle: 'Get started in three steps',
    welcomeLead: 'As a chat grows, Bili compresses earlier messages so less is sent again. Your chat history never changes.',
    stepEnable: 'Turn it on for a companion',
    stepEnableHint: 'Open the companion’s settings and enable billion-context under Main Chat Plugins. For a single task, choose it under Task Plugins.',
    stepChat: 'Chat as usual',
    stepChatHint: 'Once there is enough content, the current model summarizes the earlier part.',
    stepCheck: 'See the results',
    stepCheckHint: 'Click the context usage below the input box to see usage and past compressions. Savings are collected on this page.',
    inputTokens: 'Uncached input tokens',
    cacheCreationTokens: 'Cache write tokens',
    byProtocol: 'By API format',
    protocolEmpty: 'No data yet.',
    protocolUnknown: 'Unknown format',
    protocolCounts: (sessions, requests, folds) =>
      `${sessions} sessions · ${requests} requests${folds === null ? '' : ' · ' + folds + ' compressions'}`,
    sessionSearch: 'Search session names or IDs',
    logSearch: 'Search companions, statuses or session IDs',
    noMatches: 'No records match the filter.',
    latestNotes: tag => `${tag} release notes`,
    allSessions: 'All sessions',
    liveSession: 'Live',
    historySession: 'History',
    sessionState: 'Session state',
    previous: 'Previous',
    next: 'Next',
    recentSessions: 'Other recent sessions',
    nativeSessionsLoading: 'Reading Bili sessions…',
    nativeSessionsFailed: 'Bili history is unavailable. Refresh to retry.',
    nativeSessionsEmpty: 'No matching sessions.',
    nativeSessionsNone: 'No sessions yet. Turn on billion-context for a companion and chat a little to see it here.',
    nativeCount: (matched, total) => matched === total ? `Sessions ${total}` : `${matched} of ${total} sessions`,
    detailLoading: 'Reading session details…',
    detailFailed: 'Details are unavailable. Close and reopen to retry.',
    blocks: 'Compression block count',
    activeBlock: 'Active',
    inactiveBlock: 'Inactive',
    messages: 'Messages',
    usageSamples: 'Recent request usage',
    requestNumber: 'Request no.',
    sessionTokensSaved: 'Compressed source tokens',
    contextUpper: 'Context upper bound',
    runtimeScope: 'These totals are kept across updates and restarts.',
    stages: (i,r,n,s,a) => `Had content to compress ${r} · Model reminded ${n} · Summaries received ${s} · Folds committed ${a}${i !== '0' ? ` · Partial requests ${i}` : ''}`,
    last: 'Latest result',
    ledgerFoldCount: n => `Compressions ${n}`,
    reasons: {
      incremental:'Partial request, waiting for the full chat', prewarm:'Warmup', route:'Unsupported connection', target:'Unresolved session',
      deadline:'Not enough time, sent unchanged', retained:'Content stored separately, sent unchanged', oversized:'Too large, sent unchanged', failed:'Failed, sent unchanged',
      'no-gateway':'Compression tool not found, sent unchanged', 'unsupported-body':'Unsupported format, sent unchanged', identity:'Unknown plugin instance',
      disabled:'Compression tool unavailable', 'no-range':'Nothing to compress yet', eligible:'Content can be compressed', nudged:'Model reminded to compress', compacting:'Engine is compacting', folded:'Compressed content used',
      unconfirmed:'Compression unconfirmed, starting over next time',
    },
    measuredTitle: 'Companion usage',
    measuredScope: 'Companion chats on this computer that have used this plugin, including earlier turns.',
    measuredLoading: 'Loading usage…',
    measuredFailed: 'Totals are hidden because usage records are incomplete.',
    measuredEmpty: 'No companion usage yet.',
    measuredCoverage: u => `Chats ${u.chats} · Turns ${u.turns}`,
    coverageGaps: ['Input and cache','Output','Cost'],
    globalTitle: 'Compression results',
    globalScope: 'Based on verified requests sent after compression.',
    globalUnavailable: 'Compression statistics are unavailable.',
    globalRenderError: 'Could not display compression statistics.',
    statisticsUpgrade: 'This component lacks these statistics. Open Versions to enable the bundled component.',
    billingNote: 'Costs are estimates based on reference rates. Check your bill for actual charges.',
    global: {
      sessions: 'Sessions', requests: 'Requests', gross: 'Total tokens saved', net: 'Net tokens saved',
      payback: 'Net cost savings', hit: 'Cache hit rate', input: 'Input tokens',
      cached: 'Cache read tokens', output: 'Output tokens', cost: 'Estimated cost (USD)',
      lifetime: (live, history) => live > 0 ? `${live} live` : '',
      estimated: 'Historical estimate',
      legacy: value => `Includes ${value} estimated for older sessions`,
      netNote: (repay, summary) => `After ${repay} for cache rebuilds and ${summary} for summaries`,
      paybackNote: (saved, spent, paid) => `Saved ${saved}, spent ${spent}${paid ? '' : ', not paid back yet'}`,
    },
    dashboardError: 'Bili activity is currently unavailable.',
    sessionEmpty: 'No sessions recorded yet.',
    logScope: 'Only the last 100 events are kept.',
    logEmpty: 'No events yet. They appear here once a companion starts chatting.',
    mainChat: 'Companion main chat',
    task: 'Task',
    windowUse: 'Context usage / window limit',
    requestInput: 'Estimated request input',
    compressed: 'Total compressed tokens',
    time: 'Latest processing time',
    folds: 'Recent folds',
    foldCounts: 'Original → summary',
    states: {
      received: 'Checked', prepared: 'Ready', folded: 'Compressed',
      'disabled-by-bili': 'Compression disabled', disabled: 'Compression disabled', 'draft-pending': 'Last result unconfirmed, sent unchanged',
      'engine-local': 'Switched to the local engine', 'engine-bili': 'Switched to Bili', 'engine-failed': 'Engine not switched', 'engine-fallback': 'Local engine failed, back on Bili',
      oversized: 'Too large, sent unchanged',
      bypassed: 'Failed, sent unchanged', 'maintenance-failed': 'Version operation failed',
      'update-component': 'Engine updated', 'rollback-component': 'Version restore requested', 'remove-component': 'Local version removed',
      'export-local-state': 'Migration snapshot prepared', 'import-local-state': 'Development data imported',
      'compaction-completed': 'Engine compacted the context', 'compaction-ended': 'Engine compaction ended', 'compaction-noop': 'Nothing to compact',
      'compaction-failed': 'Engine compaction failed', 'compaction-unconfirmed': 'Engine compaction result unconfirmed',
    },
    engineTitle: 'Compression engine',
    companionDefault: 'Default engine for new companion main chats',
    defaultSaved: 'Saved. Existing sessions keep their engines.',
    defaultFailed: 'Could not save the default. Refresh and try again.',
    engineHint: 'Applies to authorized main chats with a verified first turn. Regular and delegated tasks default to Bili. Changes to sessions below take effect on the next message. Each engine keeps separate compressed content.',
    engineNames: {bili:'Bili', local:'Local engine'},
    engineSelect: name => `Compression engine for ${name}`,
    engineSwitching: 'Checking and switching…',
    engineSwitched: (name, engine) => `${name} now uses ${engine === 'local' ? 'the local engine' : 'Bili'}, starting with your next message.`,
    engineUnchanged: (name, reason) => `${name} could not be switched. ${reason} The previous engine stays in use.`,
    engineFallback: reason => `The local engine was turned off and this session is back on Bili. ${reason}`,
    engineReasons: {
      storage:'The local engine cannot read or write its data. Check the free disk space.', 'storage-unavailable':'This version of Cindy lacks the database support the local engine needs.', integrity:'The local engine’s data is incomplete. Selecting it again starts afresh.',
      'option-messageTimestamps':'Your compression settings enable messageTimestamps, which the local engine does not support.', probe:'The startup check failed.', session:'This session was not found. Send a message in it first.', busy:'A version change is in progress. Try again shortly.',
      other:'It ran into an error.',
    },
    engineSummary: (blocks, tokens) => `Compressed sections ${blocks} · about ${tokens} tokens covered`,
    engineMore: n => `${n} more sessions. Use the search box to find them.`,
    localTitle: 'Local engine',
    localScope: 'Covers only sessions that use the local engine, separate from the Bili figures above.',
    localMetrics: {sessions:'Local sessions', folds:'Compressed sections', folded:'Source tokens now covered', net:'Net tokens saved locally', payback:'Local net cost savings'},
    localPending: 'Covered tokens are an estimate. Net savings appear after usage for a single compressed request arrives.',
    localMeasured: (n, priced) => `Verified requests ${n}${priced < n ? ` · missing rates for ${n - priced}, so no cost is shown` : ''}.`,
    title: 'Bili Engine',
    check: 'Check for updates',
    checkingBtn: 'Checking…',
    bundled: 'Bundled',
    local: 'Local',
    localVersions: 'Local versions',
    rollback: 'Restore',
    active: 'Active',
    protected: 'Protected',
    retained: 'Restorable',
    cached: 'Cached',
    damaged: 'Damaged component',
    remove: 'Delete',
    confirmDelete: 'Confirm delete',
    confirmRemove: (version, restorable) => restorable
      ? 'Deleting ' + version + ' removes it as a restore option.'
      : 'Delete local component ' + version + '?',
    cancel: 'Cancel',
    removed: 'Deleted the selected local component.',
    loading: 'Reading component version…',
    unavailable: 'Version unavailable',
    current: version => `${version} is the latest stable release.`,
    enableBundled: version => 'Enable bundled component ' + version,
    bundledAvailable: 'After switching, you can restore the previous version under Local versions.',
    migrationTitle: 'Development data migration',
    migration: {
      export: 'Prepare a snapshot of your current Bili version, sessions, and usage for the marketplace copy under this Cindy account.',
      exported: 'Snapshot ready. Open Versions in the marketplace copy under this account to import it.',
      'import-waiting': 'If you used the local development copy, prepare a snapshot from its Versions tab.',
      'import-ready': 'A snapshot prepared under this account is ready. Import it to keep your original Bili version and state.',
      imported: 'Imported the Bili version, sessions, and usage from the development copy.',
    },
    migrationExport: 'Prepare snapshot',
    migrationImport: 'Import development data',
    migrationFailed: 'The migration did not complete. Please try again.',
    newer: version => `Stable release ${version} is ready to enable.`,
    awaitingBundle: version => 'Upstream ' + version + ' is available. Update the Cindy plugin package to switch to this engine version.',
    updated: version => 'Bili Engine v' + version + ' is now active.',
    ahead: latest => 'Current version is newer than the latest stable release (' + latest + ').',
    checkFailed: 'Could not check for updates. Please try again.',
    checkLimited: time => 'GitHub has reached its lookup limit for this network, which is shared when you use a proxy. Try again ' + (time ? 'after ' + time : 'later') + '. Your current version still works.',
    failed: 'Operation did not complete. Please try again.',
    reverted: 'Restored the selected local version.',
    automaticRollback: 'The newer component failed to start or run. A working version was restored.',
    phases: {
      opening: 'Reading component status…',
      exporting: 'Preparing the migration snapshot…',
      importing: 'Verifying and importing the snapshot…',
      validating: 'Checking component integrity…',
      probing: 'Verifying native folding…',
      'preparing-state': 'Saving rollback checkpoint…',
      activating: 'Enabling new version…',
      'rolling-back': 'Restoring selected version…',
    },
  },
};

const STATE_TONES = {
  folded: 'badge-success',
  'update-component': 'badge-success',
  'rollback-component': 'badge-success',
  'export-local-state': 'badge-success',
  'import-local-state': 'badge-success',
  prepared: 'badge-info',
  received: 'badge-info',
  oversized: 'badge-warning',
  'disabled-by-bili': 'badge-warning',
  bypassed: 'badge-danger',
  'maintenance-failed': 'badge-danger',
  'remove-component': 'badge-neutral',
  'engine-local': 'badge-success',
  'engine-bili': 'badge-success',
  'engine-failed': 'badge-danger',
  'engine-fallback': 'badge-warning',
  'draft-pending': 'badge-warning',
  disabled: 'badge-warning',
  'compaction-completed': 'badge-success',
  'compaction-failed': 'badge-danger',
  'compaction-unconfirmed': 'badge-warning',
};

// Routine checks stay quiet so results and problems stand out in the log.
const QUIET_REASONS = new Set(['no-range', 'eligible', 'prewarm', 'incremental', 'no-gateway']);

const channel = new BroadcastChannel('billion-candy');
const pending = new Map();
let renderMaintenance = () => {};

channel.onmessage = ({ data }) => {
  if (data?.from !== 'brain') return;
  if (data.type === 'maintenance-state') renderMaintenance(data.maintenance);
  if (!data.maintenance?.active) pending.get(data.reqId)?.(data);
};

async function ask(type, timeoutMs = 15000, id, query) {
  const reqId = crypto.randomUUID();
  let timeout;
  let retry;
  try {
    await fetch('/wake');
    return await new Promise((resolve, reject) => {
      pending.set(reqId, resolve);
      const send = () => channel.postMessage({ from: 'settings', type, reqId, id, query });
      retry = setInterval(send, 1000);
      timeout = setTimeout(reject, timeoutMs);
      send();
    });
  } finally {
    clearTimeout(timeout);
    clearInterval(retry);
    pending.delete(reqId);
  }
}

async function init() {
  const app = await fetch('/app-context').then(response => response.json()).catch(() => null);
  const locale = String(app?.context?.uiLocale ?? app?.context?.locale ?? '');
  const isZh = locale.toLowerCase().startsWith('zh');
  document.documentElement.lang = isZh ? 'zh-CN' : 'en';
  const labels = isZh ? strings.zh : strings.en;

  for (const element of document.querySelectorAll('[data-label]')) {
    element.textContent = labels[element.dataset.label];
  }
  document.querySelector('[role="tablist"]').setAttribute('aria-label', labels.sections);

  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const refresh = document.querySelector('#refresh');
  refresh.title = labels.refresh;
  refresh.setAttribute('aria-label', labels.refresh);
  const dashboardError = document.querySelector('#dashboard-error');
  const sessionList = document.querySelector('#session-list');
  const eventList = document.querySelector('#event-list');
  const eventCard = document.querySelector('#event-card');
  const sessionSearch = document.querySelector('#session-search');
  const logSearch = document.querySelector('#log-search');
  const sessionEmpty = document.querySelector('#session-empty');
  const logEmpty = document.querySelector('#log-empty');
  const overviewVersion = document.querySelector('#overview-version');
  const number = new Intl.NumberFormat(document.documentElement.lang);
  const date = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'short', timeStyle: 'medium' });
  const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
  const cents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const fractions = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
  // Small amounts need the extra digits. Larger ones read better without them.
  const dollars = { format: value => (Math.abs(value) >= 1 ? cents : fractions).format(value) };
  const percent = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 1 });
  const globalMetrics = document.querySelector('#global-metrics');
  const globalError = document.querySelector('#global-error');
  const nativeList = document.querySelector('#native-session-list');
  const nativeInfo = document.querySelector('#native-sessions-info');
  const stateFilter = document.querySelector('#session-state');
  const pageNav = document.querySelector('#session-pages');
  const prev = document.querySelector('#session-prev');
  const next = document.querySelector('#session-next');
  const recentGroup = document.querySelector('#recent-sessions');
  let dashboardLoading = false;
  let globalLoading = false;
  let nativePage = 1;
  let nativeRevision = 0;
  let nativeAvailable = false;
  let nativeReading = false;
  let queuedSearch;
  let needsStatisticsUpgrade = false;
  let searchTimer;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  const clock = new Intl.DateTimeFormat(document.documentElement.lang, { hour: '2-digit', minute: '2-digit' });
  const day = new Intl.DateTimeFormat(document.documentElement.lang, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  function time(at, className) {
    const when = new Date(at), now = new Date();
    const text = when.toDateString() === now.toDateString() ? clock.format(at)
      : when.getFullYear() === now.getFullYear() ? day.format(at) : date.format(at);
    const node = element('time', text, className);
    node.title = date.format(at);
    node.dateTime = new Date(at).toISOString();
    return node;
  }

  function duration(ms) {
    return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
  }

  function meterBar(pct, tone = '') {
    const track = element('div', undefined, 'meter-track');
    const fill = element('span', undefined, 'meter-fill');
    fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (tone) fill.dataset.tone = tone;
    track.append(fill);
    return track;
  }

  function metric(label, value, note, className) {
    const entry = element('div', undefined, className);
    entry.append(element('dt', label), element('dd', value));
    if (note) entry.append(element('dd', note, 'metric-note'));
    return entry;
  }

  function globalTile(label, value, { notes = [], span = '', hero = '', meterPct = null, meterTone = '' } = {}) {
    const cls = ['gm-tile', span, hero].filter(Boolean).join(' ');
    const entry = element('div', undefined, cls);
    entry.append(element('dt', label), element('dd', value));
    if (Number.isFinite(meterPct)) {
      entry.append(meterBar(meterPct, meterTone));
    }
    const cleanNotes = notes.filter(Boolean);
    if (cleanNotes.length === 1) {
      entry.append(element('dd', cleanNotes[0], 'metric-note'));
    } else if (cleanNotes.length > 1) {
      const box = element('dd', undefined, 'metric-note gm-note-list');
      for (const line of cleanNotes) {
        box.append(element('span', line, 'gm-note-line'));
      }
      entry.append(box);
    }
    return entry;
  }

  function savingsPill(original, summary) {
    if (!Number.isFinite(original) || original <= 0 || !Number.isFinite(summary) || summary >= original) return null;
    const pct = Math.round((1 - summary / original) * 100);
    return pct > 0 ? element('span', `−${pct}%`, 'save-pill') : null;
  }

  function renderGlobal(o) {
    const g = labels.global;
    const amount = value => Number.isFinite(value) ? compact.format(value) : '—';
    const usd = value => Number.isFinite(value) ? '≈ ' + dollars.format(value) : '';
    const live = o?.live;
    const total = o?.sessions;
    const payback = o?.paybackUsdTotal;
    const receipts = o?.foldReceipts;
    const priced = o?.pricedFoldReceipts;
    const coverage = receipts > 0 ? (isZh ? `已核实 ${receipts} 次请求` : `Verified requests ${receipts}`) : '';
    const waiting = receipts === 0 ? (isZh ? '等待压缩后的单次请求回执' : 'Waiting for a verified post-fold receipt') : '';
    const missingPrice = receipts > priced ? (isZh ? `${receipts-priced} 次缺少报价，暂不结算` : `Missing rates for ${receipts-priced} requests`) : '';
    const balance = payback ? payback.saved - payback.spent : null;
    const legacyNote = o?.savedEstimated > 0 && o.savedEstimated < o.grossSavedTotal
      ? g.legacy(amount(o.savedEstimated)) : o?.savedEstimated > 0 ? g.estimated : '';
    const paybackHero = payback ? (balance >= 0 ? 'is-hero-success' : 'is-hero-warning') : 'is-hero-accent';

    globalMetrics.replaceChildren(
      globalTile(g.payback, usd(balance) || '—', {
        span: 'is-half',
        hero: paybackHero,
        notes: [payback ? g.paybackNote(usd(payback.saved), usd(payback.spent), balance >= 0) : missingPrice || waiting, coverage],
      }),
      globalTile(g.net, amount(o?.hasFoldData ? o.netSavedTotal : null), {
        span: 'is-half',
        hero: o?.hasFoldData ? 'is-hero-accent' : '',
        notes: o?.hasFoldData ? [Number.isFinite(o.measuredGross) && o.measuredGross !== o.grossSavedTotal ? (isZh ? '已核实省下 ' : 'Verified savings ') + amount(o.measuredGross) : '',
          g.netNote(amount(o.repayTotal), amount(o.summaryCostTotal))] : [],
      }),
      globalTile(g.gross, amount(o?.hasFoldData || o?.savedEstimated > 0 ? o.grossSavedTotal : null), {
        notes: [legacyNote],
      }),
      globalTile(g.sessions, amount(total), {
        notes: [Number.isFinite(live) && Number.isFinite(total) ? g.lifetime(amount(live), amount(total - live)) : ''],
      }),
      globalTile(g.requests, amount(o?.requests), {
        notes: Number.isFinite(o?.foldsTotal) ? [labels.ledgerFoldCount(number.format(o.foldsTotal))] : [] }),
    );
  }

  let measuredLoading = false;
  async function refreshMeasured() {
    if (measuredLoading) return;
    measuredLoading = true;
    const status = document.querySelector('#measured-status');
    const metrics = document.querySelector('#measured-metrics');
    status.textContent = labels.measuredLoading;
    metrics.replaceChildren();
    try {
      const reply = await ask('measured-overview',60000);
      if (!reply.ok || !reply.usage) throw Error('No usage');
      const u = reply.usage;
      if (!u.turns) { status.textContent = labels.measuredEmpty; return; }
      const g = labels.global;
      const rate = u.cacheInput > 0 ? 100 * u.cacheHits / u.cacheInput : null;
      const amount = n => Number.isFinite(n) ? compact.format(n) : '—';
      metrics.replaceChildren(
        globalTile(g.hit, rate === null ? '—' : percent.format(rate)+'%', {
          span:'is-half',hero:'is-hero-accent',meterPct:rate,
        }),
        globalTile(g.cost, u.pricedTurns ? '≈ '+dollars.format(u.costUsd) : '—', {span:'is-half'}),
        globalTile(g.input, amount(u.cacheTurns ? u.cacheInput : null), {
          notes: [u.cacheWrites > 0 ? labels.cacheCreationTokens + ' ' + amount(u.cacheWrites) : ''],
        }),
        globalTile(g.cached, amount(u.cacheTurns ? u.cacheHits : null)),
        globalTile(g.output, amount(u.output)),
      );
      const coverage = [labels.measuredCoverage(u)];
      [u.cacheTurns,u.outputTurns,u.pricedTurns].forEach((count,index) => {
        if (count < u.turns) {
          const name = labels.coverageGaps[index];
          coverage.push(isZh ? `${name}覆盖 ${count} 轮` : `${name} recorded for ${count} turns`);
        }
      });
      status.textContent = coverage.join(' · ');
    } catch {
      status.textContent = labels.measuredFailed;
    } finally {
      measuredLoading = false;
    }
  }

  async function refreshGlobal() {
    void refreshMeasured();
    if (globalLoading) return;
    globalLoading = true;
    globalError.hidden = true;
    let received = false;
    try {
      const result = await ask('native-overview');
      if (!result.ok || !result.overview) throw Error('Global statistics unavailable');
      received = true;
      renderGlobal(result.overview);
    } catch {
      globalError.textContent = received ? labels.globalRenderError
        : needsStatisticsUpgrade ? labels.statisticsUpgrade : labels.globalUnavailable;
      globalError.hidden = false;
    } finally {
      globalLoading = false;
    }
  }
  renderGlobal(null);

  function filterRows(input, list, empty, placeholder) {
    const value = input.value.trim().toLowerCase();
    let matches = 0;
    let available = 0;
    for (const row of list.children) {
      const recent = list === sessionList;
      const show = !recent || (stateFilter.value !== 'history' && !(nativeAvailable && row.dataset.nativeSession));
      row.hidden = !show || !row.dataset.search.includes(value);
      if (show) available++;
      if (!row.hidden) matches++;
    }
    if (list === sessionList) recentGroup.hidden = available === 0;
    if (list === eventList) eventCard.hidden = matches === 0;
    empty.hidden = matches > 0;
    empty.textContent = available ? labels.noMatches : placeholder;
  }

  for (const [input, list, empty, placeholder, label] of [
    [sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty, labels.sessionSearch],
    [logSearch, eventList, logEmpty, labels.logEmpty, labels.logSearch],
  ]) {
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => filterRows(input, list, empty, placeholder));
  }
  stateFilter.setAttribute('aria-label', labels.sessionState);

  function renderSessionDetail(panel, session) {
    const metrics = element('dl', undefined, 'metric-grid');
    const context = session.context;
    if (Number.isFinite(context?.tokens)) {
      const limit = session.contextWindow > 0
        ? ` / ${compact.format(session.contextWindow)} (${Math.round(context.tokens / session.contextWindow * 100)}%)` : '';
      const prefix = context.kind === 'usage' ? '' : '≈';
      const contextLabel = context.kind === 'upper' ? labels.contextUpper : labels.windowUse;
      metrics.append(metric(contextLabel, prefix + compact.format(context.tokens) + limit, undefined, session.contextWindow > 0 ? 'is-span-2' : undefined));
    }
    for (const [label, value] of [
      [labels.global.requests, session.requests], [labels.blocks, session.blocks],
      [labels.sessionTokensSaved, session.tokensSaved], [labels.global.input, session.inputTokens || null],
      [labels.global.cached, session.cacheHitPct != null ? session.cachedTokens : null],
      [labels.global.output, session.outputTokens || null], [labels.global.gross, session.grossSaved],
      [labels.global.net, session.netSaved],
    ]) {
      if (Number.isFinite(value)) metrics.append(metric(label, number.format(value)));
    }
    if (Number.isFinite(session.cacheHitPct)) metrics.append(metric(labels.global.hit, percent.format(session.cacheHitPct) + '%'));
    if (Number.isFinite(session.paybackUsd)) metrics.append(metric(labels.global.payback, '≈ ' + dollars.format(session.paybackUsd)));
    if (Number.isFinite(session.costUsd)) metrics.append(metric(labels.global.cost, '≈ ' + dollars.format(session.costUsd)));
    panel.replaceChildren(metrics);

    if (session.compressionBlocks?.length) {
      const list = element('ul', undefined, 'fold-list');
      for (const b of session.compressionBlocks) {
        const row = element('li');
        const left = element('span', undefined, 'fold-left');
        if (Number.isFinite(b.createdAt) && b.createdAt > 0) left.append(time(b.createdAt, 'fold-time'));
        left.append(
          element('span', `T${b.tier}`, 'mini-chip'),
          element('span', b.active ? labels.activeBlock : labels.inactiveBlock,
            b.active ? 'badge badge-success' : 'badge badge-neutral'),
          element('span', `${labels.messages} ${number.format(b.effectiveMessageCount)}`, 'session-meta'),
        );
        const right = element('span', undefined, 'fold-right');
        right.append(`${compact.format(b.compressedTokens)} → ${compact.format(b.summaryTokens)}`);
        const pill = savingsPill(b.compressedTokens, b.summaryTokens);
        if (pill) right.append(pill);
        row.append(left, right);
        list.append(row);
      }
      panel.append(element('h3', labels.foldCounts, 'card-title fold-title'), list);
    }

    if (session.folds?.length) {
      const list = element('ul', undefined, 'fold-list');
      for (const f of session.folds) {
        const row = element('li');
        const left = element('span', undefined, 'fold-left');
        if (Number.isFinite(f.at) && f.at > 0) left.append(time(f.at, 'fold-time'));
        left.append(
          element('span', `#${f.seq}`, 'mini-chip'),
          element('span', `${labels.global.gross} ${compact.format(f.savedSoFar)}`, 'session-meta'),
        );
        const right = element('span', undefined, 'fold-right');
        right.append(`${compact.format(f.originalTokens)} → ${compact.format(f.summaryTokens)}`);
        const pill = savingsPill(f.originalTokens, f.summaryTokens);
        if (pill) right.append(pill);
        row.append(left, right);
        list.append(row);
      }
      panel.append(element('h3', labels.folds + ' · ' + labels.foldCounts, 'card-title fold-title'), list);
    }

    if (session.usageSamples?.length) {
      const table = element('table', undefined, 'request-usage');
      table.append(element('caption', labels.usageSamples, 'card-title fold-title'));
      const head = element('thead');
      const columns = element('tr');
      for (const label of [labels.requestNumber,labels.global.input,labels.global.cached,labels.global.output]) {
        const th = element('th',label);
        th.scope = 'col';
        columns.append(th);
      }
      head.append(columns);
      const rows = element('tbody');
      for (const sample of session.usageSamples) {
        const row = element('tr');
        const th = element('th', '#' + sample.seq);
        th.scope = 'row';
        if (Number.isFinite(sample.at) && sample.at > 0) th.append(time(sample.at, 'fold-time'));
        row.append(th);
        for (const count of [sample.input,sample.cached,sample.output]) {
          const cell = element('td',Number.isFinite(count) ? compact.format(count) : '—');
          if (Number.isFinite(count)) cell.title = number.format(count);
          row.append(cell);
        }
        rows.append(row);
      }
      table.append(head,rows);
      panel.append(table);
    }
  }

  function contextBarNode(tokens, windowLimit, prefix = '≈') {
    if (!Number.isFinite(tokens)) return null;
    const bar = element('div', undefined, 'session-context-bar');
    const hasLimit = windowLimit > 0;
    const pct = hasLimit ? Math.min(100, Math.round(tokens / windowLimit * 100)) : null;
    if (pct !== null) {
      const tone = pct > 90 ? 'danger' : pct > 70 ? 'warning' : '';
      bar.append(meterBar(pct, tone));
    }
    const text = hasLimit
      ? `${prefix}${compact.format(tokens)} / ${compact.format(windowLimit)} (${pct}%)`
      : `${prefix}${compact.format(tokens)} tok`;
    bar.append(element('span', text, 'session-context-text'));
    return bar;
  }

  function nativeSessionRow(session) {
    const row = element('details', undefined, 'card session-card');
    const summary = element('summary');
    const tail = session.id.slice(-10);
    const label = session.label === 'Cindy authorized companion' ? '' : session.label;

    const head = element('div', undefined, 'session-head');
    const titleGroup = element('div', undefined, 'session-title-group');
    titleGroup.append(
      element('span', label || tail, 'session-name'),
      element('span', session.live ? labels.liveSession : labels.historySession,
        session.live ? 'badge badge-success badge-live' : 'badge badge-neutral'),
    );
    const chevron = element('span', undefined, 'chevron');
    chevron.setAttribute('aria-hidden', 'true');
    head.append(titleGroup, chevron);
    summary.append(head);

    const sub = element('div', undefined, 'session-sub');
    if (session.model) sub.append(element('span', session.model, 'mini-chip'));
    if (session.protocol) sub.append(element('span', session.protocol, 'mini-chip'));
    const at = Date.parse(session.lastSeen);
    if (Number.isFinite(at)) sub.append(time(at));
    if (sub.childNodes.length) summary.append(sub);

    const ctxBar = contextBarNode(session.context?.tokens, session.contextWindow, session.context?.kind === 'usage' ? '' : '≈');
    if (ctxBar) summary.append(ctxBar);

    const body = element('div', undefined, 'session-body');
    const idBar = element('p', undefined, 'session-id-bar');
    idBar.append(element('span', 'ID', 'session-id-tag'), session.id);
    const content = element('div');
    body.append(idBar, content);
    row.append(summary, body);

    let loading = false;
    let ready = false;
    row.addEventListener('toggle', async () => {
      if (!row.open || loading || ready) return;
      loading = true;
      content.replaceChildren(element('p', labels.detailLoading, 'info-hint'));
      try {
        const reply = await ask('native-session-detail', 15000, session.id);
        if (!reply.ok || !reply.result) throw Error('Session detail unavailable');
        renderSessionDetail(content, reply.result);
        ready = true;
      } catch {
        content.replaceChildren(element('p', labels.detailFailed, 'info-hint'));
      } finally {
        loading = false;
      }
    });
    return row;
  }

  async function refreshNativeSessions() {
    const revision = ++nativeRevision;
    prev.disabled = next.disabled = true;
    nativeInfo.textContent = labels.nativeSessionsLoading;
    queuedSearch = { revision, query: { q: sessionSearch.value, state: stateFilter.value, page: nativePage } };
    if (nativeReading) return;
    nativeReading = true;
    while (queuedSearch) {
      const { revision, query } = queuedSearch;
      queuedSearch = undefined;
      if (revision === nativeRevision) await loadNativeSessions(revision, query);
    }
    nativeReading = false;
  }

  async function loadNativeSessions(revision, query) {
    try {
      const { ok, result } = await ask('native-sessions', 60000, undefined, query);
      if (revision !== nativeRevision) return;
      if (!ok || !result) throw Error('Session page unavailable');
      nativeAvailable = true;
      const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
      if (nativePage > pages) {
        nativePage = pages;
        return refreshNativeSessions();
      }
      nativeList.replaceChildren(...result.sessions.map(nativeSessionRow));
      nativeInfo.textContent = result.total
        ? labels.nativeCount(number.format(result.total), number.format(result.unfilteredTotal))
        : result.unfilteredTotal ? labels.nativeSessionsEmpty : labels.nativeSessionsNone;
      pageNav.hidden = pages <= 1;
      document.querySelector('#session-page').textContent = `${number.format(nativePage)} / ${number.format(pages)}`;
      prev.disabled = nativePage <= 1;
      next.disabled = nativePage >= pages;
    } catch {
      if (revision !== nativeRevision) return;
      nativeAvailable = false;
      nativeList.replaceChildren();
      pageNav.hidden = true;
      nativeInfo.textContent = needsStatisticsUpgrade ? labels.statisticsUpgrade : labels.nativeSessionsFailed;
    }
    filterRows(sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty);
  }

  sessionSearch.addEventListener('input', () => {
    nativePage = 1;
    nativeRevision++;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(refreshNativeSessions, 180);
  });
  stateFilter.addEventListener('change', () => {
    nativePage = 1;
    clearTimeout(searchTimer);
    filterRows(sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty);
    void refreshNativeSessions();
  });
  prev.addEventListener('click', () => { nativePage--; void refreshNativeSessions(); });
  next.addEventListener('click', () => { nativePage++; void refreshNativeSessions(); });

  // The default is independent of each saved session choice.
  const engineList = document.querySelector('#engine-list');
  const engineNotice = document.querySelector('#engine-notice');
  const defaultSelect = document.querySelector('#companion-default');
  let savedDefault, savingDefault = false, defaultRevision = 0;
  defaultSelect.append(...['local','bili'].map(engine => {
    const option = element('option', labels.engineNames[engine]);
    option.value = engine;
    return option;
  }));
  defaultSelect.addEventListener('change', async () => {
    const engine = defaultSelect.value;
    defaultSelect.disabled = savingDefault = true;
    const reply = await ask('companion-default', 30000, undefined, {engine}).catch(() => null);
    const ok = reply?.ok && reply.engine === engine;
    if (ok) savedDefault = engine;
    defaultSelect.value = savedDefault;
    defaultSelect.disabled = savingDefault = false;
    defaultRevision++;
    showEngineNotice(ok ? labels.defaultSaved : labels.defaultFailed, ok ? 'success' : 'error');
  });
  const engineRows = 8;
  let engineChats = [], engineStates = {}, switching = false;
  const engineReason = code => labels.engineReasons[code] ?? labels.engineReasons.other;
  function showEngineNotice(text, tone) {
    engineNotice.textContent = text;
    engineNotice.dataset.tone = tone;
    engineNotice.hidden = !text;
  }
  async function switchEngine(session, name, select) {
    const engine = select.value, before = engineStates[session.id];
    switching = true;
    showEngineNotice(labels.engineSwitching, 'info');
    renderEngines();
    try {
      const reply = await ask('select-engine', 65000, session.id, { engine });
      engineStates = { ...engineStates, [session.id]: { ...before, engine: reply.engine ?? before?.engine ?? 'bili', fallback: undefined } };
      if (reply.ok) showEngineNotice(labels.engineSwitched(name, reply.engine), 'success');
      else showEngineNotice(labels.engineUnchanged(name, engineReason(reply.error)), 'error');
    } catch {
      showEngineNotice(labels.engineUnchanged(name, engineReason('other')), 'error');
    }
    switching = false;
    renderEngines();
  }
  function renderEngines() {
    const term = sessionSearch.value.trim().toLowerCase();
    const found = engineChats.filter(session => [session.label, session.id, session.model].some(value => value?.toLowerCase().includes(term)));
    document.querySelector('#engine-choice').hidden = false;
    engineList.replaceChildren(...found.slice(0, engineRows).map(session => {
      const row = element('li');
      const name = session.label || session.id.slice(0, 12), state = engineStates[session.id];
      const title = element('div', undefined, 'session-title-group');
      title.append(element('span', name, 'session-name'), element('span', session.kind === 'bot' ? labels.mainChat : labels.task,
        session.kind === 'bot' ? 'badge badge-info' : 'badge badge-neutral'));
      const select = element('select', undefined, 'filter filter-select');
      select.setAttribute('aria-label', labels.engineSelect(name));
      select.append(...['bili', 'local'].map(engine => {
        const option = element('option', labels.engineNames[engine]);
        option.value = engine;
        return option;
      }));
      select.value = state?.engine ?? 'bili';
      select.disabled = switching;
      select.addEventListener('change', () => void switchEngine(session, name, select));
      row.append(title, select);
      if (state?.fallback) {
        const note = element('span', labels.engineFallback(engineReason(state.fallback.reason)), 'session-meta');
        note.dataset.tone = 'warning';
        row.append(note);
      } else if (state?.engine === 'local' && state.summary?.blocks) {
        row.append(element('span', labels.engineSummary(number.format(state.summary.blocks), compact.format(state.summary.compressedTokens)), 'session-meta'));
      }
      return row;
    }));
    const more = document.querySelector('#engine-more');
    more.hidden = found.length <= engineRows;
    more.textContent = labels.engineMore(number.format(found.length - engineRows));
  }
  sessionSearch.addEventListener('input', renderEngines);
  async function refreshEngines() {
    const revision = defaultRevision;
    const reply = await ask('engines', 30000).catch(() => null);
    if (revision === defaultRevision && !savingDefault && ['local','bili'].includes(reply?.companionDefault)) {
      defaultSelect.value = savedDefault = reply.companionDefault;
      defaultSelect.disabled = false;
    }
    if (!reply?.engines || switching) return;
    engineStates = reply.engines.sessions;
    renderEngines();
    renderLocal(reply.engines.overview);
  }

  // Local figures never mix with Bili's ledger. Savings need a real receipt.
  function renderLocal(o) {
    const card = document.querySelector('#local-card');
    card.hidden = !o?.sessions;
    if (card.hidden) return;
    const g = labels.localMetrics, amount = value => Number.isFinite(value) ? compact.format(value) : '—';
    const balance = o.savedUsd - o.spentUsd;
    document.querySelector('#local-metrics').replaceChildren(
      globalTile(g.net, amount(o.net), { span: 'is-half', hero: Number.isFinite(o.net) ? 'is-hero-accent' : '' }),
      globalTile(g.payback, Number.isFinite(balance) ? '≈ ' + dollars.format(balance) : '—', { span: 'is-half' }),
      globalTile(g.folded, '≈ ' + amount(o.foldedTokens)),
      globalTile(g.folds, amount(o.folds)),
      globalTile(g.sessions, amount(o.sessions)),
    );
    document.querySelector('#local-status').textContent = o.receipts ? labels.localMeasured(o.receipts, o.priced) : labels.localPending;
  }

  function renderDashboard(data) {
    const warning = document.querySelector('#history-warning');
    warning.hidden = data.stats.historyAvailable !== false;
    warning.textContent = isZh ? '历史读写失败，累计数据可能不完整。原有记录仍保留。'
      : 'Activity history is unavailable. Totals may be incomplete. Existing records are retained.';
    for (const count of document.querySelectorAll('[data-count]')) {
      const value = data.stats[count.dataset.count];
      count.textContent = Number.isFinite(value) ? number.format(value) : '—';
    }
    const errCell = document.querySelector('[data-error-cell]');
    if (errCell) errCell.classList.toggle('is-danger', Number.isFinite(data.stats.errors) && data.stats.errors > 0);
    const {stages, lastReason, received, errors} = data.stats;
    document.querySelector('#activity-summary').textContent = Number.isFinite(received)
      ? labels.activitySummary(number.format(received), errors > 0 ? number.format(errors) : '') : '';
    // Until Bili has seen a chat, explain how to turn it on instead of showing zeros.
    const unused = received === 0 && !data.sessions.length && data.stats.historyAvailable !== false;
    document.querySelector('#welcome').hidden = !unused;
    for (const id of ['#results-card', '#usage-card', '#diagnostics']) document.querySelector(id).hidden = unused;
    document.querySelector('#compression-stages').textContent = stages ? labels.stages(
      number.format(stages.incremental), number.format(stages.rangesOffered),
      stages.unreported ? '—' : number.format(stages.nudges),
      number.format(stages.submitted), number.format(stages.applied)) : '';
    document.querySelector('#latest-reason').textContent = labels.reasons[lastReason]
      ? labels.last + ' · ' + labels.reasons[lastReason] : '';

    engineChats = data.sessions;
    renderEngines();

    if (data.stats.engineVersion) {
      overviewVersion.textContent = 'Bili v' + data.stats.engineVersion;
      overviewVersion.hidden = false;
    }
    const protocols = data.protocols ?? [];
    document.querySelector('#protocol-list').replaceChildren(...protocols.map(protocol => {
      const row = element('li', undefined, 'protocol-row');
      const folds = Number.isFinite(protocol.folds) ? number.format(protocol.folds) : null;
      row.append(
        element('span', protocol.format || labels.protocolUnknown, 'proto-tag'),
        element('span', labels.protocolCounts(number.format(protocol.sessions), number.format(protocol.requests), folds), 'session-meta'),
      );
      return row;
    }));
    document.querySelector('#protocol-empty').hidden = protocols.length > 0;

    const open = new Set([...sessionList.querySelectorAll('details[open]')].map(node => node.dataset.session));
    sessionList.replaceChildren(...data.sessions.map(session => {
      const details = element('details', undefined, 'card session-card');
      details.dataset.session = session.id;
      if (session.nativeSessionId) details.dataset.nativeSession = session.nativeSessionId;
      details.open = open.has(session.id);

      const summary = element('summary');
      const kind = session.kind === 'bot' ? labels.mainChat : labels.task;
      const title = session.label || session.id.slice(0, 12);
      details.dataset.search = [title, session.id, session.model, session.format, kind].filter(Boolean).join(' ').toLowerCase();

      const head = element('div', undefined, 'session-head');
      const titleGroup = element('div', undefined, 'session-title-group');
      titleGroup.append(
        element('span', title, 'session-name'),
        element('span', kind, session.kind === 'bot' ? 'badge badge-info' : 'badge badge-neutral'),
      );
      if (session.state && labels.states[session.state]) {
        titleGroup.append(element('span', labels.states[session.state], 'badge ' + (STATE_TONES[session.state] ?? 'badge-neutral')));
      }
      const chevron = element('span', undefined, 'chevron');
      chevron.setAttribute('aria-hidden', 'true');
      head.append(titleGroup, chevron);
      summary.append(head);

      const sub = element('div', undefined, 'session-sub');
      if (session.model) sub.append(element('span', session.model, 'mini-chip'));
      if (session.format) sub.append(element('span', session.format, 'mini-chip'));
      if (session.engine === 'local') sub.append(element('span', labels.engineNames.local, 'mini-chip'));
      sub.append(time(session.at));
      summary.append(sub);

      const view = session.context;
      if (view) {
        const bar = contextBarNode(view.windowTokens, view.windowLimit, '≈');
        if (bar) summary.append(bar);
      }

      const body = element('div', undefined, 'session-body');
      const metrics = element('dl', undefined, 'metric-grid');
      metrics.append(metric(labels.global.requests, number.format(session.requests)));
      if (Number.isFinite(session.processingMs)) metrics.append(metric(labels.time, duration(session.processingMs)));
      if (view) {
        const limit = view.windowLimit > 0
          ? ` / ${compact.format(view.windowLimit)} (${Math.round(view.windowTokens / view.windowLimit * 100)}%)`
          : '';
        metrics.append(metric(labels.windowUse, '≈' + compact.format(view.windowTokens) + limit));
        metrics.append(metric(labels.compressed, number.format(view.compressedTokens)));
        if (Number.isFinite(view.foldCount)) metrics.append(metric(labels.blocks, number.format(view.foldCount)));
      } else if (Number.isFinite(session.inputTokens)) {
        metrics.append(metric(labels.requestInput, '≈' + number.format(session.inputTokens)));
      }
      const usageNames = {inputTokens:labels.inputTokens,cacheReadTokens:labels.global.cached,
        cacheCreationTokens:labels.cacheCreationTokens,outputTokens:labels.global.output};
      for (const [field, value] of Object.entries(session.usage ?? {})) {
        if (usageNames[field]) metrics.append(metric(usageNames[field], number.format(value)));
      }
      body.append(metrics);
      if (view?.recentFolds?.length) {
        const heading = element('h3', labels.folds + ' · ' + labels.foldCounts, 'card-title fold-title');
        const folds = element('ul', undefined, 'fold-list');
        for (const fold of view.recentFolds) {
          const item = element('li');
          const left = element('span', undefined, 'fold-left');
          left.append(time(fold.at, 'fold-time'));
          const right = element('span', undefined, 'fold-right');
          right.append(`${compact.format(fold.originalTokens)} → ${compact.format(fold.summaryTokens)}`);
          const pill = savingsPill(fold.originalTokens, fold.summaryTokens);
          if (pill) right.append(pill);
          item.append(left, right);
          folds.append(item);
        }
        body.append(heading, folds);
      }
      details.append(summary, body);
      return details;
    }));
    filterRows(sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty);

    const names = new Map(data.sessions.map(session => [session.id, session.label]));
    eventList.replaceChildren(...data.events.map(event => {
      const row = element('li', undefined, 'event-row');
      const stateLabel = labels.reasons[event.reason] ?? labels.states[event.state] ?? event.state;
      const sessionName = event.sessionId && (names.get(event.sessionId) || event.sessionId.slice(0, 12));
      const main = element('span', undefined, 'event-main');
      main.append(element('span', stateLabel, 'badge ' + (QUIET_REASONS.has(event.reason) ? 'badge-neutral' : STATE_TONES[event.state] ?? 'badge-neutral')));
      if (sessionName) main.append(element('span', sessionName, 'event-session'));
      if (event.format) main.append(element('span', event.format, 'mini-chip'));
      if (Number.isFinite(event.processingMs)) main.append(element('span', duration(event.processingMs), 'mini-chip'));

      row.dataset.search = [stateLabel, sessionName, event.format, event.sessionId, event.state].filter(Boolean).join(' ').toLowerCase();
      row.append(main, time(event.at));
      return row;
    }));
    filterRows(logSearch, eventList, logEmpty, labels.logEmpty);
  }

  async function refreshDashboard() {
    if (tabs[0].getAttribute('aria-selected') === 'true') void refreshGlobal();
    if (tabs[1].getAttribute('aria-selected') === 'true') void refreshNativeSessions();
    if (dashboardLoading) return;
    dashboardLoading = true;
    void refreshEngines();
    refresh.disabled = true;
    refresh.classList.add('is-spinning');
    dashboardError.hidden = true;
    try {
      const result = await ask('dashboard');
      if (!result.ok) throw Error('Dashboard unavailable');
      renderDashboard(result);
    } catch {
      dashboardError.textContent = labels.dashboardError;
      dashboardError.hidden = refresh.hidden;
    } finally {
      dashboardLoading = false;
      refresh.disabled = false;
      refresh.classList.remove('is-spinning');
    }
  }

  function selectTab(tab, focus = false) {
    for (const item of tabs) {
      const selected = item === tab;
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      document.getElementById(item.getAttribute('aria-controls')).hidden = !selected;
    }
    if (focus) tab.focus();
    refresh.hidden = tab.id === 'tab-releases';
    dashboardError.hidden = true;
    if (!refresh.hidden) void refreshDashboard();
    else void run(() => ask('maintenance-status', 65000));
  }

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', event => {
      const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
        Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      selectTab(tabs[next], true);
    });
  }
  refresh.addEventListener('click', refreshDashboard);
  selectTab(tabs[0]);

  const statusDot = document.querySelector('#status-dot');
  const active = document.querySelector('#active-version');
  const sourceBadge = document.querySelector('#version-source');
  const notice = document.querySelector('#operation');
  const progress = document.querySelector('#progress');
  const check = document.querySelector('#check');
  const update = document.querySelector('#update');
  const updateDot = document.querySelector('#bundled-update-dot');
  const updateHint = document.querySelector('#bundled-update');
  const versionTab = document.querySelector('#tab-releases');
  const migration = document.querySelector('#migration');
  const migrationMessage = document.querySelector('#migration-message');
  const migrationAction = document.querySelector('#migration-action');
  const versions = document.querySelector('#versions');
  const versionCount = document.querySelector('#version-count');
  const versionList = document.querySelector('#version-list');
  const releaseDetails = document.querySelector('#release-details');
  const releaseHeading = document.querySelector('#release-heading');
  const releaseDate = document.querySelector('#release-date');
  const releaseNotes = document.querySelector('#release-notes');

  let component = null;
  let maintenanceActive = false;
  let migrationCommand;
  let busy = false;

  const setNotice = (text, tone = 'info') => {
    if (!text) {
      notice.hidden = true;
      notice.textContent = '';
      notice.removeAttribute('data-tone');
      return;
    }
    notice.hidden = false;
    notice.textContent = text;
    notice.dataset.tone = tone;
  };

  const setActiveDisplay = current => {
    if (current?.version) {
      overviewVersion.textContent = 'Bili v' + current.version;
      overviewVersion.hidden = false;
      statusDot.dataset.state = 'ready';
      active.textContent = 'v' + current.version;
      active.classList.remove('is-placeholder');
      sourceBadge.hidden = false;
      sourceBadge.textContent = current.bundled ? labels.bundled : labels.local;
    } else {
      statusDot.dataset.state = 'error';
      overviewVersion.hidden = true;
      active.textContent = labels.unavailable;
      active.classList.add('is-placeholder');
      sourceBadge.hidden = true;
    }
  };

  statusDot.dataset.state = 'loading';
  active.textContent = labels.loading;
  active.classList.add('is-placeholder');

  const setButtonsDisabled = disabled => {
    check.disabled = disabled;
    update.disabled = disabled || update.hidden;
    migrationAction.disabled = disabled || !migrationCommand;
    for (const button of versionList.querySelectorAll('button')) {
      button.disabled = disabled;
    }
  };

  renderMaintenance = state => {
    if (!state) return;
    component = state.component;
    maintenanceActive = state.active;
    progress.hidden = !state.active;
    update.hidden = !component?.bundledUpdate;
    updateDot.hidden = updateHint.hidden = update.hidden;
    if (!update.hidden) {
      const version = 'v' + component.bundledVersion;
      update.textContent = labels.enableBundled(version);
      updateHint.textContent = labels.bundledAvailable;
      versionTab.setAttribute('aria-label', labels.releases + ' · ' + update.textContent);
    } else versionTab.removeAttribute('aria-label');
    const migrationState = state.migration;
    migration.hidden = !labels.migration[migrationState];
    migrationMessage.textContent = labels.migration[migrationState] ?? '';
    migrationCommand = migrationState === 'export' ? 'export-local-state' :
      migrationState === 'import-ready' ? 'import-local-state' : undefined;
    migrationAction.hidden = !migrationCommand;
    migrationAction.textContent = migrationState === 'export' ? labels.migrationExport : labels.migrationImport;
    needsStatisticsUpgrade = Boolean(component?.bundledUpdate && !component.diagnostics);
    if (needsStatisticsUpgrade && globalError.textContent === labels.globalUnavailable)
      globalError.textContent = labels.statisticsUpgrade;
    if (needsStatisticsUpgrade && !nativeAvailable && nativeInfo.textContent === labels.nativeSessionsFailed)
      nativeInfo.textContent = labels.statisticsUpgrade;
    setButtonsDisabled(busy || state.active);

    if (state.active) {
      statusDot.dataset.state = 'loading';
      setNotice(labels.phases[state.phase] ?? labels.loading, 'info');
      return;
    }

    setActiveDisplay(component);
    renderVersions(state.versions ?? []);

    if (state.error) {
      setNotice(state.error === 'MIGRATION_OPERATION_FAILED' ? labels.migrationFailed : labels.failed, 'error');
    } else if (state.phase === 'updated') {
      setNotice(labels.updated(component.version), 'success');
    } else if (state.phase === 'removed') {
      setNotice(labels.removed, 'success');
    } else if (component?.lastRollback === 'MANUAL_ROLLBACK') {
      setNotice(labels.reverted, 'success');
    } else if (component?.lastRollback) {
      setNotice(labels.automaticRollback, 'warning');
    } else {
      setNotice('');
    }
  };

  function makeButton(label, className, onClick) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.textContent = label;
    element.disabled = busy;
    element.addEventListener('click', onClick);
    return element;
  }

  function renderVersions(items) {
    versions.hidden = items.length === 0;
    versionCount.textContent = String(items.length);

    const duplicateVersions = new Set(
      items
        .filter((item, index) => item.version && items.findIndex(other => other.version === item.version) !== index)
        .map(item => item.version)
    );

    versionList.replaceChildren(...items.map(item => {
      const li = document.createElement('li');
      li.className = item.active ? 'version-item is-active' : 'version-item';

      const row = document.createElement('div');
      row.className = 'version-row';

      const info = document.createElement('div');
      info.className = 'version-info';

      const name = item.version ? 'v' + item.version : item.id.slice(0, 8);
      const display = item.version && duplicateVersions.has(item.version) ? name + ' · ' + item.id.slice(0, 8) : name;

      const labelEl = document.createElement('span');
      labelEl.className = item.version ? 'version-label' : 'version-label is-damaged';
      labelEl.textContent = display;

      const badge = document.createElement('span');
      if (item.active) {
        badge.className = 'badge badge-success badge-live';
        badge.textContent = labels.active;
      } else if (!item.version) {
        badge.className = 'badge badge-danger';
        badge.textContent = labels.damaged;
      } else if (item.restorable) {
        badge.className = 'badge badge-info';
        badge.textContent = labels.retained;
      } else {
        badge.className = 'badge badge-neutral';
        badge.textContent = labels.cached;
      }

      info.append(labelEl, badge);

      const actions = document.createElement('div');
      actions.className = 'version-actions';

      row.append(info, actions);
      li.append(row);

      let confirmBar = null;
      const closeConfirm = () => {
        confirmBar?.remove();
        confirmBar = null;
      };

      const renderActions = () => {
        closeConfirm();
        actions.replaceChildren();
        if (item.active) {
          const hint = document.createElement('span');
          hint.className = 'protected-hint';
          hint.textContent = labels.protected;
          actions.append(hint);
          return;
        }
        if (item.restorable) {
          actions.append(makeButton(labels.rollback, 'btn btn-sm btn-secondary', () =>
            run(() => ask('rollback-component', 65000, item.id))
          ));
        }
        const deleteBtn = makeButton(labels.remove, 'btn btn-sm btn-ghost-danger', () => {
          if (confirmBar) return;
          confirmBar = document.createElement('div');
          confirmBar.className = 'confirm-bar';

          const message = document.createElement('span');
          message.className = 'confirm-text';
          message.textContent = labels.confirmRemove(display, item.restorable);

          const confirmActions = document.createElement('div');
          confirmActions.className = 'confirm-actions';

          const cancelBtn = makeButton(labels.cancel, 'btn btn-sm btn-secondary', () => {
            closeConfirm();
            deleteBtn.focus();
          });
          const confirmBtn = makeButton(labels.confirmDelete, 'btn btn-sm btn-danger', () =>
            run(() => ask('remove-component', 65000, item.id))
          );

          confirmActions.append(cancelBtn, confirmBtn);
          confirmBar.append(message, confirmActions);
          li.append(confirmBar);
          cancelBtn.focus();
        });
        actions.append(deleteBtn);
      };

      renderActions();
      return li;
    }));
  }

  async function run(action, { checking = false } = {}) {
    if (busy || maintenanceActive) return;
    busy = true;
    setButtonsDisabled(true);
    if (checking) check.textContent = labels.checkingBtn;
    try {
      await action();
    } catch {
      progress.hidden = true;
      setActiveDisplay(component);
      setNotice(labels.failed, 'error');
    } finally {
      busy = false;
      check.textContent = labels.check;
      setButtonsDisabled(maintenanceActive);
    }
  }

  check.addEventListener('click', () => run(async () => {
    releaseDetails.hidden = true;
    const state = await ask('maintenance-status', 65000);
    if (!state.ok) return;
    progress.hidden = false;
    setNotice('');
    try {
      const result = await ask('check-upstream');
      if (result.ok && result.notes) {
        releaseHeading.textContent = labels.latestNotes(result.tag);
        releaseNotes.textContent = result.notes;
        const published = Date.parse(result.publishedAt);
        releaseDate.hidden = !Number.isFinite(published);
        if (!releaseDate.hidden) releaseDate.textContent = date.format(published);
        releaseDetails.hidden = false;
      }
      if (result.limited) {
        setNotice(labels.checkLimited(result.retryAt && clock.format(result.retryAt)), 'info');
      } else if (!result.ok) {
        setNotice(labels.checkFailed, 'error');
      } else if (result.installable) {
        setNotice(labels.newer(result.tag), 'info');
      } else if (result.tag === 'v' + component?.version) {
        setNotice(labels.current(result.tag), 'success');
      } else if (result.updateAvailable) {
        setNotice(labels.awaitingBundle(result.tag), 'info');
      } else {
        setNotice(labels.ahead(result.tag), 'info');
      }
    } catch {
      setNotice(labels.checkFailed, 'error');
    } finally {
      progress.hidden = true;
    }
  }, { checking: true }));

  update.addEventListener('click', () => {
    if (component?.bundledUpdate) void run(() => ask('update-component', 65000, 'v' + component.bundledVersion));
  });
  migrationAction.addEventListener('click', () => {
    if (migrationCommand) void run(() => ask(migrationCommand, 65000));
  });

  void run(() => ask('maintenance-status', 65000));
}

void init();
