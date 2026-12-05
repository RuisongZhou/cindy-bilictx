# Billion Candy 0.1.12

沿用 Cindy 逐伙伴「主对话插件」授权，默认不处理普通任务，保留聊天与原生历史。不另外调用摘要模型，不转交 Cindy 的模型凭据。

## 当前支持

- Pi / Anthropic Messages：真实 billion-context 原生 compress；模型撰写摘要，下一次仍获授权且原文未变的请求提交。原生工具返回 pending 时不代表已经折叠。
- Claude Code、Codex：已验证 Bili 原生接收。Anthropic 且已声明 Cindy 工具网关时可准备折叠；Responses 及没有工具绑定的路线只接收、原样放行，不宣称完整压缩已适配。
- ACP、SSH、设备托管、Claude 直连订阅：不支持正文接入。伙伴独立任务不参与。

## 配置与隐私

授权在 Cindy 每位伙伴的原生能力界面完成，插件不另造授权。此包不更改既有伙伴授权。

读取原生 Bili 配置 ~/.config/billion-context/billion-context.json 的 compress 段；XDG_CONFIG_HOME 生效。未设置时使用上游默认值。更改后在 worker 空闲重启时加载。不复制 providers、凭据、远程存储或 externalSummary；摘要由当前对话模型生成。插件页没有第二套模型或摘要参数。

状态保存在 ~/.local/share/billion-candy/ 下，由账号隔离 KV 的随机键、伙伴、canonical 会话、协议及已验证历史谱系隔离。历史指纹与代际元数据原子写入；历史修订或校验失败重新准备，不复用旧摘要。未伪称拥有宿主未公开的原生 generation id。

撤权后不再派发或应用折叠；错误、超过处理时限、外置/过大正文均原样放行。MCP 工具只暂存建议，不能凭一次工具调用读取或执行已撤权正文。压缩后原文仍保存在 Cindy 原生聊天历史及 Bili 的本地状态。

只提供原生 compress 绑定；decompress、search_context、acp_status 未接入。需要原文时查看原生聊天记录，不能假设模型具备这些工具。

## 依赖

需要 Cindy 0.1.161 或更高版本。每个插件包只含一个已验证的 Bili 组件。插件更新后继续使用当前本地组件及其状态。随附组件用于首次启动和故障恢复。设置页显示当前版本，提供上游版本检查和可用时的回退操作。
