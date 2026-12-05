# Billion Candy

Native `billion-context` (Bili) context compression for authorized Cindy companion main chats and individually enabled tasks. The active conversation model writes summaries to fold earlier context while preserving the original Cindy chat history.

## Getting Started

1. Install and enable **Billion Candy**.
2. For a companion’s main chat, authorize Billion Candy under **Main Chat Plugins**. For an individual task, open its **Task Plugins** menu, choose **Billion Candy** under model request controls, and choose to continue normally on failure.
3. To customize thresholds or retention behavior, edit the `compress` section in `~/.config/billion-context/billion-context.json` (supports `XDG_CONFIG_HOME`). Upstream defaults apply when absent, and changes take effect after the background worker restarts from idle.

## Compatibility

| Route / Scope | Status | Behavior |
| --- | --- | --- |
| Pi / Anthropic Messages | Native compression | The model calls `compress` to queue a summary; it applies on the next freshly authorized request with unchanged history |
| Claude Code / Codex | Native receipt verified | Prepares folding on Anthropic routes with Cindy tool gateway bindings; passes through unchanged on Responses or without tool bindings |
| ACP, SSH, hosted devices, direct Claude subscription | Not intercepted | Requests pass through unchanged |
| Ordinary tasks & independent companion tasks | Per-task opt-in | Applies to tasks that select Billion Candy under Task Plugins |

> Only the native `compress` tool is bound (`decompress`, `search_context`, and `acp_status` are not exposed). Refer to your Cindy chat history whenever you need the full original messages.

## Configuration & Privacy

- **Native configuration only**: Reads only the `compress` section of your Bili config. `providers`, model credentials, remote stores, and `externalSummary` are never read or forwarded, and no duplicate summary model settings are introduced.
- **Original history preserved**: Folding applies only to the context view sent to the model; original messages stay intact in Cindy's chat history and local Bili state.
- **Isolated state & safe fallback**: Local state under `~/.local/share/billion-candy/` is isolated by account, main-chat or task session, protocol, and verified history lineage. Revoking authorization restores the original request path.

## Requirements & Bili Components

- Requires **Cindy 0.1.161** or later.
- Each plugin package bundles one verified Bili component for initial setup and recovery. Plugin updates preserve your active local Bili component and its state.
- Use the plugin settings page to view the active version, check for upstream stable releases, and manage local versions (restore a retained version or delete unused components; the active version is protected).

## Feedback

Report bugs or suggest improvements in the [cindy-bilictx issue tracker](https://github.com/RuisongZhou/cindy-bilictx/issues).
