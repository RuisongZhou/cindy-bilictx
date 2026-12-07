# billion-context

Native `billion-context` (Bili) context compression for authorized Cindy companion main chats and individually enabled tasks. The active conversation model writes summaries to fold earlier context while preserving the original Cindy chat history.

## Getting Started

1. Install and enable **billion-context**.
2. For a companion’s main chat, authorize billion-context under **Main Chat Plugins**. For an individual task, open its **Task Plugins** menu, choose **billion-context** under model request controls, and choose to continue normally on failure.
3. To customize thresholds or retention, create `~/.config/billion-candy/compress.jsonc` (supports `XDG_CONFIG_HOME`). For example, use `{"nudgeGrowthTokens": 12000, "preserveRecentMessages": 8}`. The plugin uses upstream defaults if the file is absent and applies changes after the worker restarts.

The history permission in the installation prompt allows the plugin to read usage saved by Cindy. A companion’s Main Chat Plugins setting controls whether Bili can receive model requests for compression.

On the local desktop, the context indicator appears when a companion's main chat opens. Open it for the progress ring, window capacity, Bili's processing time, compressed tokens, and the three most recent folds. Saved Codex usage from a single model request can estimate context occupancy. The percentage uses the catalog window and is marked “≈.” A dash indicates unavailable occupancy.

Open Token usage to switch between this turn and session totals. When a companion main chat mounts, the plugin queries up to eight recent messages to restore the usage entry. The popover refreshes recent usage while open and pages through the current chat's assistant replies when viewing Session totals, refreshing the aggregate to reflect edits and deletions. Cindy's history API returns records that include message content. The plugin extracts usage and the identifiers it needs, without forwarding that content to the Node worker or storing it for usage statistics. The cache hit rate is weighted by input tokens. When reported input is unavailable, the turn view can show a labeled estimate of the latest payload, excluding server-retained history.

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

- Plugin settings are split into **Overview**, **Sessions**, **Logs**, and **Versions**. Search Bili sessions by name or ID and filter by live or history. Expand a session to see its context occupancy, compression blocks, recent folds, and available usage. Global usage, cache hit rate, and payback use native-ledger samples attributable to individual requests. Cindy turn totals are available in the companion chat's Token usage popover.
- Requires **Cindy 0.1.165** or later.
- Each plugin package bundles a verified Bili component for initial setup and recovery. The plugin reuses verified local copies with matching Bili source and adapter revisions. After engine initialization or a successful switch, it prunes unreferenced duplicate copies of the active build. Active and rollback components and session state are protected.
- If the active component is older, select **Enable bundled component v…** under **Versions**. The button also upgrades older adapters for the same Bili release and works offline. The switch copies the session state. Restore the previous engine and its original state under **Local versions**. Use **Check for updates** to query the latest upstream stable release.

## Feedback

Report bugs or suggest improvements in the [cindy-bilictx issue tracker](https://github.com/RuisongZhou/cindy-bilictx/issues).
