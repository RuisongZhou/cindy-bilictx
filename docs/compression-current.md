# 现有压缩链路与边界

适用基线为插件 `0.4.2` 与 [上游锁文件](../upstream.lock.json)中的 `v0.1.219`（`9c4e7d4b4`）。第 1 至 3 节描述原生 Bili 路径，第 4 节说明改用本地引擎的会话有哪些不同。设计依据见[本地内核设计](compression-engine.md)。本文中的路径指源码，`plugin/node/` 是构建产物。

**一次折叠跨两个模型请求。** 请求 A 给模型一组可用引用，当前模型通过 Cindy 网关提交摘要，插件只回复 `pending`。请求 B 必须重新获得授权、带完整历史且 A 的前缀仍一致，插件才会尝试提交并构造折叠视图。Cindy 原聊天不被改写。工具返回、生成压缩块、提交改写请求和模型实际消费请求是不同的事件。

## 1. 从请求 A 追到请求 B

| 时点 | 源码入口 | 数据与判断 |
| --- | --- | --- |
| A 到达 | [plugin/main.js](../plugin/main.js) 的 `will-model-request` 分发与 `handle` | 只处理 `payload`。检查路由、期限、授权目标、请求形态和可用网关。伙伴主聊与单独启用的任务分开处理。通过 `runtime/open` 确认账号和运行代次。 |
| A 送入 Node | [worker.cjs](../src/native/worker.cjs) 的 `bridge/upload`、`bridge/prepare`，[bili-adapter.cjs](../src/native/bili-adapter.cjs) 的 `prepare` | 主进程每片发送最多 40,000 字符，含元数据的桥接上限为 4,394,304 字符。Worker 校验目标后按会话选择引擎。Bili 适配器调 `receive` 探测协议，取原始消息序列，先算指纹，再做网关别名和标签转换。 |
| 绑定会话 | [worker.cjs](../src/native/worker.cjs) 的 `scopeKey`，[bili-adapter.cjs](../src/native/bili-adapter.cjs) 的 `fingerprints` | 用账号迁移谱系、目标类型及身份、Cindy 会话和协议确定范围。`anchors/<scope>.json` 存历史代次、指纹序列和网关名。旧序列是新序列的完整前缀才复用代次，否则生成新代次。`binding` 由范围和代次推导。 |
| A 生成建议 | [engine.mjs](../src/native/engine.mjs) 的 `createNativeEngine().prepare` | 解析配置和模型窗口，按协议调用上游 `prepare*`。Bili 在会话锁内应用已有折叠、计算范围和提醒，`rememberPluginMessages` 保留工具执行所需的视图。 |
| A 发回宿主 | [bili-adapter.cjs](../src/native/bili-adapter.cjs) 的 `rename*`、`restoreGoogleCalls`、`moveReplyRefs`，再回到 `handle` | 恢复实际工具声明与历史调用，将助手引用移到后续用户消息。刷新状态并保存锚点。主进程提交一次 `transform` 或 `allow`。仅最新请求的有效视图可进入 `views`。 |
| 模型提交 | [ghost.json](../plugin/ghost.json) 的 `compress` 与 [main.js](../plugin/main.js) 的 `tool-call` | 会话由宿主提供。视图有效期 60 秒，`content` 是最多 128,000 字符的字符串。`view.pending` 仅保留一份 `{content,binding,count}`，`count` 是原请求历史项数。此时 `applied:false`，无新折叠。 |
| B 重新校验 | [main.js](../plugin/main.js) 的 `routeChanged`、`handle` 与 [bili-adapter.cjs](../src/native/bili-adapter.cjs) 的 `prepare` | 校验目标、路由、协议、时效与当前网关，再核对历史前缀、`binding` 和旧项数。只对匹配的上次视图调用 `api.rpc('tools/call', …)`，经 `handlePluginTool` 执行 `compress`。先处理 A 的摘要，再准备 B。 |
| B 输出与统计 | [engine.mjs](../src/native/engine.mjs) 的 `prepare`、`settleUsage` 与 [main.js](../plugin/main.js) 的 `preparedReason`、`checkReceipt` | 返回折叠后的请求、活跃块数、候选范围、提醒及用量快照。`blocksCreated` 优先于回执文字。已有折叠不代表本轮新增。单请求归属明确的用量才进入结算。 |

例子：A 提供 80 条历史，模型提交覆盖 `m00004` 至 `m00024` 的摘要。B 多了工具调用及回执，前 80 项仍一致即可继续校验。如果第 12 项被编辑，即使总条数相同也要换代。引用编号与协议数组下标没有一一对应的保证，一条消息可能包含多个内容块。

### 请求识别的几个例外

- Anthropic / Chat 对消息和内容块中的 `cache_control` 做归一化，兼容 Claude 字符串与单文本块的切换及旧指纹。Responses 和 Google 分别按 `input`、`contents` 的原始项计算指纹。同文不同位置的消息不应去重。
- Pi、Claude Code 延迟工具、Codex `exec`、Grok 和 Gemini SDK 的声明方式不同。`main.js` 验证网关身份，`bili-adapter.cjs` 在私有副本中将本插件的调用映射给 Bili，出站时还原。两个引擎共用 [gateway.cjs](../src/native/gateway.cjs) 说明各引擎该怎样调用网关。不能执行历史中的 JS，也不能截获同名外部工具。
- `previous_response_id`、`conversation` 等增量请求和预热直接放行。缺正文、网关不明或时间不足时不做普通折叠。放行时本轮发送原请求，旧视图失效。后续匹配的完整历史仍能复用已确认的折叠。
- JSON 超过 1,048,576 字符时宿主可能外置长字符串。目标授权通过后，`completeRequest` 只用当次事件声明并实际引用的句柄读 `lifecycle/original`，每页 20,000 字符，至多 6 个并发读取。校验长度、偏移、预览和末页，再核对授权。分页落在 UTF-16 代理对之间时，宿主会向两侧补全字符。只在两页重叠的代理对完全相同时去重。两套引擎都用完整原文比对历史、估算和归档，不跨请求缓存句柄。
- 缺页、截断、失效或可疑占位符记为 `retained`，时间不足记为 `deadline`。插件对还原输入和最终输出均采用 4,194,304 个 JSON 字符的上限，超过记为 `oversized`。临近上限时，新增提示也可能导致放行。
- 手动「压缩上下文」调用宿主 `control_session/compact`。Claude 摘要请求可在历史匹配时沿用已有折叠，不接收新摘要、不注入提醒、不推进锚点。Codex 原生压缩请求放行。宿主重写历史后按新代次处理。
- 跨设备显示用量或发起宿主压缩不代表执行端能读取模型请求。远端供模且本端没有正文时保持 `remote-model`，不从状态栏读数推断可折叠范围。

## 2. 状态分别存在哪里

| 数据 | 归属及寿命 | 容易误判的地方 |
| --- | --- | --- |
| 授权视图、待提交摘要、路由和最新请求 | `main.js` 的 `views`、`latestPayloads` 等内存表 | 进程重启或组件运行代次变化后不可重放。持久化诊断不能恢复工具权限。 |
| 历史前缀、私有目录和账号隔离 | [worker.cjs](../src/native/worker.cjs)、[bili-adapter.cjs](../src/native/bili-adapter.cjs)、[owner-migration.cjs](../src/native/owner-migration.cjs)、[component-store.cjs](../src/native/component-store.cjs) | 账号根目录和组件状态代次各有边界。锚点只证明历史关系，不包含可执行摘要。 |
| 原文、引用、折叠块、提醒状态 | [engine-runner.cjs](../src/native/engine-runner.cjs) 隔离的上游 Bili 会话 | `runtimeConfig` 显式选 `storage.unified='legacy'`，会话在私有 `data/billion-context/sessions` 下。`api.flush()` 与单独写锚点不是跨文件事务。 |
| 搜索及恢复 | [bili-adapter.cjs](../src/native/bili-adapter.cjs) 的 `retrieve`，[page.cjs](../src/native/page.cjs) | 从可信范围重新算绑定。搜索输出最多 8,000 字符，恢复每页 10,000 字符，支持 `find/offset`。上游完整导出落入私有临时文件，读取后删除。工具不展开原块。 |
| 用量、成本和诊断 | [economics.mjs](../src/native/economics.mjs)、[engine.mjs](../src/native/engine.mjs) 的 `createDiagnostics` | 依赖上游缓存记录、价格和会话查询。窗口估算、累计折叠量、计费输入、缓存抵扣是不同口径，切换内核需要覆盖只读查询和结算。 |

[compression-config.cjs](../src/native/compression-config.cjs) 从 `$XDG_CONFIG_HOME/billion-candy/compress.jsonc`（默认 `~/.config` 下）读取**扁平**字段白名单。插件不接收供应商表、模型凭据或外部摘要模型。显式窗口优先，缺失时采用 Cindy 可信窗口，均缺失时按 200K 调度但不显示推测百分比。未显式设置 `emergencyThresholdPercent` 时，适配器将截断阈值调高以避免估算导致过早裁剪。

## 3. 上游耦合点与替换边界

| 耦合点 | 更换内核时的影响 |
| --- | --- |
| [scripts/build.mjs](../scripts/build.mjs)、[scripts/component.mjs](../scripts/component.mjs) | 构建校验子模块提交，再把锁定的 Server、kernel 和适配层打包。当前组件为 `apiVersion=1`、`stateSchema=1`、`adapterVersion=9`。 |
| [component-manager.cjs](../src/native/component-manager.cjs) 的 `inspect`、`probe`、`activate`、`rollback` | 校验仓库、标签、文件和许可证，运行原生压缩探针，按组件及状态代次切换。自研包不能冒充 Bili 发行版，也不能复制 Bili 的状态当作新格式。 |
| [engine.mjs](../src/native/engine.mjs) 的 `receive/prepare/rpc` | 直接导入四个 `prepare-*` 文件，调用上游插件工具并保留可提交会话。参考版 [runLane](https://github.com/ranxianglei/billion-context/blob/8faf5d9ba6f651ca534fa37c7ebbd86aaf077224/src/server/lane-run.ts) 统一了四条通路，原文件已移除。 |
| 存储与响应生命周期 | 参考版 [knobs.ts](https://github.com/ranxianglei/billion-context/blob/8faf5d9ba6f651ca534fa37c7ebbd86aaf077224/src/knobs.ts) 移除纯 JSON `legacy`，默认开启 Egress。插件没有同等的响应记录与锚点回传能力。仅关 Egress 仍解决不了入口和存储差异。 |

**切分位置**在 Worker 的 `bridge/prepare` 内、调用原生 `api.receive` 之前。外侧负责授权、超时和传输，内侧由两种引擎各自负责协议解析、候选、提交、折叠和持久化。读回、统计和版本选择走同一个引擎绑定。

## 4. 本地引擎的会话有什么不同

| 环节 | 源码入口 | 与 Bili 路径的差别 |
| --- | --- | --- |
| 选择引擎 | [engine-router.cjs](../src/native/engine-router.cjs) | 选择存在账号目录的 `local/selection.json`，手动选择优先。新伙伴主对话首次收到完整请求时，若无既有选择和活动记录，历史确认只有一条 10 分钟内的用户消息，则使用账号 KV 中的主聊默认值（初始为本地）。历史读取最多等待 500 毫秒，记录不完整、无法验证或本地自检失败时走 Bili。普通和委派任务不参与自动选择。`runtime/open` 带上会话身份，常规本地请求不启动 Bili。待迁移的会话需要打开原生组件核对来源。
| 旧会话迁移 | [来源校验](../src/native/handoff.cjs)、[本地映射](../src/compression/handoff.mjs) | 手动切换时记录来源指纹，下一次匹配的完整请求核对有效摘要和原文。只在本地没有匹配活动块时导入。沿用本地确认事务，原生文件不作为本地写入目标。 |
| 处理请求 | [local-runner.mjs](../src/native/local-runner.mjs)、[engine.mjs](../src/compression/engine.mjs) 的 `prepare` | 在独立 Worker 线程中运行。返回值只含新增和改动的项，其余用原请求的下标区间表示，由 `main.js` 的 `applyPatch` 还原。两套引擎的准备结果超过 1,000,000 字节时，通过 `bridge/download` 按请求 ID 和连续偏移每页读取最多 150,000 字符，至多保留 5 秒。 |
| 大请求核验 | 当前任务的 `status.localRewrite` | 已授权且有效的本地视图中，`readback` 显示字段数、实际读取页数和耗时，`elapsedMs` 与 `budgetMs` 分别为处理至裁决发送返回的时间及开始时的剩余预算。媒体原件逐项比对后，`mediaCheck` 仅返回保留的媒体单元数和折叠的工具媒体结果数。均为插件侧观测，不能证明模型服务实际收到的内容。 |
| 截图退出历史 | [engine.mjs](../src/compression/engine.mjs)、[store.mjs](../src/compression/store.mjs) | 本地引擎在外置长字段前记录已确认短历史的摘要值和长度。回到短历史时，只认最后一代中完整匹配的那个版本，逐项复核指纹、路由、策略、引擎选择与折叠范围。期间若新增折叠便失效。确认时只移除多余尾部的索引，不移除任何归档原文，不执行长视图的待提交摘要。Codex 和 Bili 仍按各自的历史规则处理缩短请求。 |
| 确认 | [main.js](../plugin/main.js) 的 `confirmFold`、`bridge/confirm` | 裁决送出后才提交快照，提交成功后才发布视图和计入折叠次数。回执丢失时重问一次，由数据库返回第一次的结果。仍无结果则撤销视图，记为 `unconfirmed`。 |
| 格式预检 | [submission.mjs](../src/compression/submission.mjs) 的 `inspectSubmission`、`bridge/inspect` | 本地引擎在回复 `pending` 前检查整批格式，无法使用时当场返回 `invalid` 和原因。正文只进入 Worker 内存。Bili 路径仍在下一次请求时校验。 |
| 提交摘要 | [submission.mjs](../src/compression/submission.mjs)、[fold.mjs](../src/compression/fold.mjs) | 一个视图只接受一批。有效期是 `[0,60000)` 毫秒，Bili 路径在工具入口仍接受恰好 60,000 毫秒。 |
| Codex 增量 | [main.js](../plugin/main.js) 的 `observeCodexDelta` | 工具授权仍按 60 秒检查。已接收的摘要遇到同路由增量可以在内存等候完整回放，最长从原视图起算 15 分钟。 |
| Codex 服务器压缩 | [codex.mjs](../src/compression/codex.mjs)、[retrieve.mjs](../src/compression/retrieve.mjs) | 按保留的用户消息核对来源，只读检索至多 3 代旧块。旧块不参与新历史的改写和计费统计。 |
| 存储 | [store.mjs](../src/compression/store.mjs) | 每个账号一份 `local/v1/state.sqlite`，用 Node 内置的 `node:sqlite`。只存被折叠部分的原文。工具截图只保存随附文本和图片不可读提示，查看图片需回到原会话。同一范围第 5 个及更早的历史代次，连续 7 天未使用时清理。 |
| 出错 | [engine-router.cjs](../src/native/engine-router.cjs) 的 `guard` | 当次原样放行。存储、完整性、启动错误立即恢复 Bili，单次处理错误连续 3 次后恢复。损坏的目录改名为 `damaged-*`，再次选择时重新建库。 |

引用编号按历史中的顺序连续分配，任何可单独判断的片段都有编号。Bili 路径里的编号与片段划分由上游决定，两者不能混用。
