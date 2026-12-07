# billion-context

Native `billion-context` (Bili) context compression for authorized Cindy companion main chats and individually enabled tasks. The active conversation model writes summaries to fold earlier context while preserving the original Cindy chat history.

## Getting Started

1. Install and enable **billion-context**.
2. For a companion’s main chat, authorize billion-context under **Main Chat Plugins**. For an individual task, open its **Task Plugins** menu, choose **billion-context** under model request controls, and choose to continue normally on failure.
3. To customize thresholds or retention, create `~/.config/billion-candy/compress.jsonc` (supports `XDG_CONFIG_HOME`). For example, use `{"nudgeGrowthTokens": 12000, "preserveRecentMessages": 8}`. The plugin uses upstream defaults if the file is absent and applies changes after the worker restarts.

On the local desktop, after Bili processes a model request in a companion’s main chat, the status bar below the composer shows the latest post-compression context estimate, the Bili window limit, and the session’s cumulative compressed tokens.

Processing time adds up Bili’s local work for the turn. When the turn ends, the bar also displays the input, output, and cache token fields reported to Cindy. Bili parses Codex Responses requests and passes them through unchanged. While reported input usage is unavailable, the bar shows an estimate for the latest request payload. The estimate covers only content carried in the request and excludes history retained by the server. Reported turn usage includes the conversation itself, since Bili uses the active conversation model to write summaries.

## Compatibility

| Route / Scope | Status | Behavior |
| --- | --- | --- |
| Pi / Anthropic Messages | Native compression | The model calls `compress` to queue a summary; it applies on the next freshly authorized request with unchanged history |
| Claude Code / Codex | Native receipt verified | Prepares folding on Anthropic routes with Cindy tool gateway bindings; passes through unchanged on Responses or without tool bindings |
| ACP, SSH, hosted devices, direct Claude subscription | Not intercepted | Requests pass through unchanged |
| Ordinary tasks & independent companion tasks | Per-task opt-in | Applies to tasks that select billion-context under Task Plugins |

> Only the native `compress` tool is bound (`decompress`, `search_context`, and `acp_status` are not exposed). Refer to your Cindy chat history whenever you need the full original messages.

## Configuration & Privacy

- **Separate compression settings**: The plugin accepts supported Bili compression options in its dedicated file. Copy only the options you want to keep. The plugin never opens the standalone Bili configuration or its credential files. The active conversation model writes the summaries.
- **Original history preserved**: Folding applies only to the context view sent to the model; original messages stay intact in Cindy's chat history and local Bili state.
- **Isolated state & safe fallback**: Local state under `~/.local/share/billion-candy/` is isolated by account, main-chat or task session, protocol, and verified history lineage. Revoking authorization restores the original request path.

## Requirements & Bili Components

- Requires **Cindy 0.1.165** or later.
- Each plugin package bundles one verified Bili component for initial setup and recovery. Plugin updates preserve your active local Bili component and its state.
- Select **Check for updates** in the plugin settings. When the package includes the latest stable release, select **Update to v…**. You can restore the previous engine under **Local versions**.

## Feedback

Report bugs or suggest improvements in the [cindy-bilictx issue tracker](https://github.com/RuisongZhou/cindy-bilictx/issues).
