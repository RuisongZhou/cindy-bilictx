# billion-context

将上游 `billion-context`（Bili）原生上下文压缩能力接入 Cindy 伙伴主对话和单独启用的任务。由当前对话模型撰写摘要并折叠较早上下文，Cindy 聊天原文保留。

## 快速开始

1. 安装并启用 **billion-context**。
2. 伙伴主对话在该伙伴的 **主对话插件** 中授权。独立任务打开任务菜单的 **任务插件**，在「模型请求控制」中选择 **billion-context**，失败处理选择「照常运行」。
3. 如需调整压缩阈值或保留轮数，在 `~/.config/billion-candy/compress.jsonc` 中直接填写，例如 `{"nudgeGrowthTokens": 12000, "preserveRecentMessages": 8}`。支持 `XDG_CONFIG_HOME`。未配置时使用上游默认值，修改后在后台进程重启时生效。

本机桌面的伙伴主对话经 Bili 处理模型请求后，输入框下方会显示最近一次压缩后上下文的 token 用量估算、Bili 窗口上限以及本会话累计已压缩的 token 数。

处理耗时累计本轮 Bili 在本机处理模型请求的时间。一轮结束后，状态栏也会显示模型经 Cindy 上报的输入、输出和缓存 token 用量。Codex 的 Responses 请求由 Bili 解析后原样放行。等候上报或缺少实测输入用量时，状态栏会标注最近一次请求正文的输入 token 估算。这个估算只覆盖本次请求带来的内容，服务端续接的历史不计入。Bili 复用当前对话模型撰写摘要，整轮实测用量包含正常对话。

## 支持范围

| 通道 / 场景 | 当前状态 | 说明 |
| --- | --- | --- |
| Pi / Anthropic Messages | 已支持原生压缩 | 模型调用 `compress` 提交摘要，在下一次仍获授权且历史未变更的请求中生效 |
| Claude Code / Codex | 已验证原生接收 | 使用 Anthropic 协议且具备 Cindy 工具网关时可准备折叠；Responses 协议或缺少工具绑定时原样放行 |
| ACP、SSH、设备托管、Claude 直连订阅 | 不介入 | 不支持正文接入，请求原样放行 |
| 普通任务、伙伴独立任务 | 逐任务启用 | 只作用于在「任务插件」中选中 billion-context 的任务 |

> 当前仅提供原生 `compress` 压缩绑定，暂未接入 `decompress`、`search_context` 与 `acp_status`。如需查阅完整原文，可直接在 Cindy 聊天记录中查看。

## 配置与数据安全

- **独立压缩配置**：只接受支持的 Bili 压缩选项。需要沿用旧设置时，请手动复制所需字段。插件不会打开独立 Bili 的 `billion-context.json` 或凭据文件。摘要由当前对话模型生成。
- **保留原始历史**：压缩仅作用于发送给模型的上下文视图，完整对话原文始终保留在 Cindy 聊天记录与 Bili 本地状态中。
- **隔离存储与安全降级**：运行状态保存在 `~/.local/share/billion-candy/`，按账号、主对话或任务会话、协议与历史一致性隔离。取消授权后模型请求恢复原样，关闭后的任务可继续发送。

## 运行环境与组件版本

- 需要 **Cindy 0.1.165** 及以上版本。
- 每个插件包随附一个经过验证的 Bili 组件，用于首次初始化与故障恢复；升级插件时会保留当前本地使用的 Bili 组件及其状态。
- 在插件设置页点击「检查更新」。插件包已包含最新稳定版时，可点击「更新到 v…」。旧引擎可在「本地版本管理」中恢复。

## 反馈

遇到问题或有改进建议，欢迎到 [cindy-bilictx 仓库](https://github.com/RuisongZhou/cindy-bilictx/issues) 提交 Issue。
