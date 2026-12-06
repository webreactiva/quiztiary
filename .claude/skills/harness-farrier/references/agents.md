# Where each agent reads (late 2026)

This is the one part of the skill that is knowledge rather than procedure. It is kept because agent config changes faster than any model's training data. If a name here looks wrong, check the agent's docs and fix this file.

You do not need a table of language ecosystems. You already know that Go tests end in `_test.go` and that Python uses `pytest`.

| Agent | Instructions | Permissions and config | Extensions |
|---|---|---|---|
| Claude Code | `CLAUDE.md` (root and nested). `CLAUDE.local.md` (do not commit). `@path` alone on its line imports. `.claude/rules/*.md` (with `paths:` = loaded per path) | `.claude/settings.json`: `permissions.allow/deny/ask/defaultMode`, `hooks`, `sandbox`, `env`. `.claude/settings.local.json` is not committed | `.claude/skills/*/SKILL.md`, `.claude/agents/`, `.claude/commands/`, `.mcp.json` at the root |
| Codex | `AGENTS.md` (root and nested) | `.codex/config.toml`: `approval_policy`, `sandbox_mode`, profiles | `.agents/skills/` |
| Cursor | `.cursor/rules/*.mdc` (`globs:`), `AGENTS.md`. `.cursorrules` is legacy | `.cursor/hooks.json`, `.cursor/mcp.json` | `.cursor/BUGBOT.md` (PR review) |
| Gemini CLI | `GEMINI.md` (or whatever `contextFileName` says) | `.gemini/settings.json` | extensions, `mcpServers` |
| GitHub Copilot | `.github/copilot-instructions.md`, `.github/instructions/*.instructions.md`, `AGENTS.md` | — | `.github/agents/`, `.vscode/mcp.json` |
| OpenCode | `AGENTS.md` | `opencode.json` (`permission`) | `.opencode/` |
| Windsurf | `.windsurf/rules/`. `.windsurfrules` is legacy | — | — |
| Cline / Roo | `.clinerules` (file or folder), `.roo/rules` | — | `.roo/mcp.json` |
| Aider | `CONVENTIONS.md` (via `.aider.conf.yml`) | `.aider.conf.yml` | — |
| Junie / Kiro / Amazon Q | `.junie/guidelines.md`, `.kiro/steering/`, `.amazonq/rules/` | — | — |

Signs of config that does nothing:

- Dotted keys (`claude.bash.*`) are VS Code-style settings for another tool. Claude Code does not read them.
- `@AGENTS.md` inside backticks or mid-sentence is not imported.
- MCP servers in `.claude/mcp.json`: Claude Code reads `.mcp.json` at the root.
- Hook events that do not exist (`beforeBashCommand`).
- A git hook in a custom folder that nothing installs (no `core.hooksPath` step, no husky/lefthook install).
