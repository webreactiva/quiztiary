---
name: harness-score
description: Scores a repository's AI agent harness from 0 to 100, whatever its programming language and whatever language its instructions are written in. The harness is what an agent is told, what it may run, how its work is checked and how that work ships. A dependency-free script gathers the facts that are expensive to read by hand. You judge 35 checks across 7 indices (Intent, Context, Permissions, Loop, Parallel, Verification, Delivery) with file-and-line evidence. A second script turns the verdicts into a reproducible score, an autonomy level (0–5) and a fix-first list. Use when asked to "score the harness", "audit the agent setup", "how ready is this repo for agents", "rate our CLAUDE.md / AGENTS.md and permissions", "what autonomy level is this project", or "/harness-score [path]". Read-only.
---

# Harness score

The harness is everything around the model when it works in a repository:

- the instructions it reads,
- what it is allowed to do,
- how it checks its work,
- how that work reaches production.

This skill gives it a score, a level and a ranked list of fixes, each backed by evidence.

The split is deliberate:

- **The scripts** do only what a model does badly or expensively: counting across thousands of files, git history, secret patterns, token estimates, parsing config, and arithmetic that must give the same answer every time.
- **You** bring everything else: what a stack's conventions are, what a rule means in any human language, whether a command exists, and whether a hit is real.

## Rules

- **Read-only.** Do not edit, install, build or run the audited project's tests unless the user asks. Never run anything its brief forbids.
- **No network** unless needed to settle a doubt (for example, a settings schema). If you cannot settle it, report the doubt instead of failing the check.
- **Secrets:** file, line and provider only. Never the value.
- **No evidence, no verdict.**
- Write the report in the user's language.

## Steps

### 1. Collect

`<skill>` is this skill's base directory. `<repo>` is the path to audit (default: the working directory).

```bash
node <skill>/scripts/collect.mjs <repo> --out <scratch>/harness-facts.json
```

- It takes a few seconds and uses only `git` and file reads.
- Outside git it walks the directory; say so in the report.
- Without `node`, gather the same facts with `git ls-files`, `git grep` and `git log`, and say so in the report.

What the facts give you:

- **`shape`**: extension counts, root files, every root dot-folder and its files, and a path-based count of test-like files. From the names you can tell the stack, package managers, lockfiles, linters, CI, hooks and devcontainers. The script deliberately does not classify any of it.
- **`git`**: contributors, commit counts, and `activeZones` (where the work actually happens, with code and test-like counts and top-level files). Judge those zones.
- **`instructions`**: for each root-level brief, its size, tokens, imports, commands it quotes and references that do not exist. Also the nested briefs.
- **`context`**: always-loaded token estimate with its breakdown, and the state of the skills.
- **`agentConfig`**: parsed Claude settings (unknown keys, permissions, hook events and commands, sandbox), Codex policy and MCP servers.
- **`secrets`**: pattern hits, committed secret-looking files, and whether `.env` is ignored.

### 2. Read what needs judgment

At least:

1. **The root briefs in full**, and the nested briefs of the 2–3 most active zones. Look for rules and prohibitions in whatever language they are written, how to verify, a map of the code, and contradictions.
2. **The manifests and task files of the active zones** (whatever the stack uses). Confirm that each command the brief quotes exists.
3. **Agent config and CI files.** What do they really run, on which trigger? Is a hook installed or just present?
4. **Every secret hit**, opened at its line.
5. **A sample of the test-like files.** Confirm they are tests or checks that fail with a non-zero exit. Then grep for the focus, skip and tautology markers of the detected languages.
6. **3–5 concrete claims from the brief** (a file, a command, a version), checked for `context.freshness`.

`references/agents.md` says where each agent reads its instructions and config. It is the only knowledge table here, because that information changes faster than training data.

### 3. Give all 35 verdicts

Follow `references/rubric.md`. Write `<scratch>/harness-verdicts.json`:

```json
{
  "repo": "name",
  "checks": [
    { "id": "permissions.valid-config", "status": "fail",
      "evidence": [".claude/settings.json: keys claude.bash.workingDirectory, claude.hooks.beforeBashCommand are not Claude Code settings; the rm guard never runs"],
      "fix": "Replace them with permissions.deny [\"Bash(rm -rf:*)\", \"Bash(sudo:*)\"] and a real PreToolUse hook." },
    { "id": "permissions.secrets", "status": "pass", "evidence": ["No credential patterns in tracked files; .env is ignored"] }
  ]
}
```

- All 35 ids are required. The scorer rejects the file if one is missing or if an id is unknown.
- `status` is `pass`, `warn`, `fail`, `na` or `info`. Justify every `na` in its evidence; never use it to hide a failure.
- Set `security: true` only where the rubric says.
- Every `fix` must be concrete and come from the evidence: real paths and commands, nothing the brief forbids, and never "create" a file that already exists.

### 4. Score

```bash
node <skill>/scripts/score.mjs <scratch>/harness-verdicts.json --md
```

Without `--md` it prints JSON. The scorer applies:

- index weights,
- pass = 100 %, warn = 50 %, fail = 0,
- a penalty for failed criticals (−5 each, −15 for a security blocker, −20 at most),
- level thresholds (25/45/63/78/90) and their caps,
- the impact of each fix and the priority order.

**Never compute or adjust the score by hand.** If it looks wrong, revisit the verdicts.

### 5. Report

Start with the scorer's markdown, then add:

- **What matters most**, in 3–5 sentences. Lead with any protection that looks real but is not: invalid config, a hook that never runs, a quoted command that does not exist.
- **Doubts**: verdicts that rest on something you could not confirm.
- **Limits**: not a git repo, no node, no access to remote CI results or branch protection.

Save the report to a file only if asked. If the user wants the fixes made, follow the priority order and run the skill again afterwards to show before and after.

## Indices and levels

| Index | Weight | Question |
|---|---|---|
| Intent | 16 | Does the agent know what this is and what it must not do? |
| Context | 12 | What does knowing it cost, and is it current? |
| Permissions | 16 | What can it run and reach, and is that enforced? |
| Loop | 16 | Can it check its own work, fast? |
| Parallel | 8 | Can several agents work without colliding? |
| Verification | 18 | What proof can it not fake? |
| Delivery | 14 | How does verified work ship safely? |

| Level | Name | Lowest score | What holds it back |
|---|---|---|---|
| 0 | By hand | 0 | — |
| 1 | Autocomplete | 25 | no brief and no verify loop → stays at 1 |
| 2 | Pairing | 45 | no brief, tests or CI, or a security blocker → stays at 2 |
| 3 | You review every diff | 63 | weak indices or no CI on PRs → stays at 3 |
| 4 | You hand off whole tasks | 78 | unprotected oracle, Parallel < 70, Delivery < 80… → stays at 4 |
| 5 | Factory | 90 | — |

## Files

- `scripts/collect.mjs`: facts. No dependencies, no network, knows no ecosystem.
- `scripts/score.mjs`: weights, score, caps, impact and priorities. The source of truth for weights.
- `references/rubric.md`: the bar for each check.
- `references/agents.md`: where each agent reads.
