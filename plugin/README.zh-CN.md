# Billion Candy

将上游 `billion-context`（Bili）原生上下文压缩能力接入 Cindy 伙伴主对话和单独启用的任务。由当前对话模型撰写摘要并折叠较早上下文，Cindy 聊天原文保留。

## 快速开始

1. 安装并启用 **Billion Candy**。
2. 伙伴主对话在该伙伴的 **主对话插件** 中授权。独立任务打开任务菜单的 **任务插件**，在「模型请求控制」中选择 **Billion Candy**，失败处理选择「照常运行」。
3. 如需调整触发阈值或保留轮数，编辑原生 Bili 配置文件 `~/.config/billion-context/billion-context.json`（支持 `XDG_CONFIG_HOME`）中的 `compress` 段；未配置时自动采用上游默认值，修改后将在后台进程空闲重启时生效。

## 支持范围

| 通道 / 场景 | 当前状态 | 说明 |
| --- | --- | --- |
| Pi / Anthropic Messages | 已支持原生压缩 | 模型调用 `compress` 提交摘要，在下一次仍获授权且历史未变更的请求中生效 |
| Claude Code / Codex | 已验证原生接收 | 使用 Anthropic 协议且具备 Cindy 工具网关时可准备折叠；Responses 协议或缺少工具绑定时原样放行 |
| ACP、SSH、设备托管、Claude 直连订阅 | 不介入 | 不支持正文接入，请求原样放行 |
| 普通任务、伙伴独立任务 | 逐任务启用 | 只作用于在「任务插件」中选中 Billion Candy 的任务 |

> 当前仅提供原生 `compress` 压缩绑定，暂未接入 `decompress`、`search_context` 与 `acp_status`。如需查阅完整原文，可直接在 Cindy 聊天记录中查看。

## 配置与数据安全

- **复用原生配置，无第二套模型设置**：仅读取原生 Bili 配置文件中的 `compress` 段，不读取或转发 `providers`、模型凭据、远程存储及 `externalSummary` 配置；摘要由当前对话模型直接生成。
- **保留原始历史**：压缩仅作用于发送给模型的上下文视图，完整对话原文始终保留在 Cindy 聊天记录与 Bili 本地状态中。
- **隔离存储与安全降级**：运行状态保存在 `~/.local/share/billion-candy/`，按账号、主对话或任务会话、协议与历史一致性隔离。取消授权后模型请求恢复原样，关闭后的任务可继续发送。

## 运行环境与组件版本

- 需要 **Cindy 0.1.161** 及以上版本。
- 每个插件包随附一个经过验证的 Bili 组件，用于首次初始化与故障恢复；升级插件时会保留当前本地使用的 Bili 组件及其状态。
- 可在插件设置页查看当前组件版本、检查上游稳定版更新，并管理本地保留的版本（恢复历史版本或删除未使用的旧组件，当前使用版本受保护）。

## 反馈

遇到问题或有改进建议，欢迎到 [cindy-bilictx 仓库](https://github.com/RuisongZhou/cindy-bilictx/issues) 提交 Issue。
