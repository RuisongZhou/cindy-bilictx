# Billion Candy 0.1.12

Native Bili integration for explicitly authorized companion main chats. Original Cindy history is preserved. No extra summary model, global task grant, provider credential forwarding or automatic upstream update.

Pi/Anthropic native compress is verified. Claude Code and Codex native receipt is verified; Responses and missing registered tool bindings pass through without folding. ACP, SSH, hosted devices and direct Claude subscription routes have no supported payload entry. Independent companion tasks are excluded.

The current model writes the summary. A compress tool call returns pending; only the next freshly authorized unchanged-history request can apply it. Only compress is bound; decompress, search_context and acp_status are unavailable.

Native settings: ~/.config/billion-context/billion-context.json (XDG_CONFIG_HOME supported), compress section only. Native defaults apply when absent. Changes load after the worker restarts. Providers, credentials, remote stores and externalSummary are excluded. No duplicate model configuration is exposed.

Private state under ~/.local/share/billion-candy/ is isolated by an account-partitioned opaque KV key, companion, canonical session, protocol and validated history lineage. Atomic checked history anchors invalidate stale folds. This adapter does not claim an unavailable host-native generation id.

Revocation, retained/oversized input, deadline failures and errors preserve the original request. Bili keeps local state; Cindy keeps the original chat.

Requires Cindy 0.1.161 or later. Each plugin build includes one verified Bili component. Plugin updates keep the active local Bili version and its state. The included component is used for first-time setup and recovery. Settings shows the active version and offers an upstream version check and rollback when available.
