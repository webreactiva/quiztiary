# Rubric: 35 checks, 7 indices

Each check gets one of these statuses:

- `pass`: meets the bar.
- `warn`: half way (worth half).
- `fail`: does not meet it.
- `na`: does not apply to this kind of project, and does not count.
- `info`: reported only, does not count.

Weights and severities live in `scripts/score.mjs`. Here you only decide the status.

Ground rules:

- **No evidence, no verdict.** Every status carries at least one line: `file:line`, a number, or a short literal quote. If nothing was found, the evidence is what you looked for.
- **Any human language.** Read instructions for meaning («NUNCA lances…», «ne jamais déployer…», «nie wolno…»), not for English keywords.
- **Any programming language.** Judge each stack by its own conventions, which you already know: its test runner, linter, type checker, lockfile and version pin. Never ask a Go project for `package.json` or a Rust one for a separate type checker.
- **What the project declares wins.** Its brief, its AI-use policy and its contribution and release docs (`projectDocs`) name the verify command, what must not run and what agents may do. No fix may propose something they forbid. When the project restricts agents, a fix that adds agent config must say it serves a human contributor using an agent within that policy.
- **Monorepos:** judge the active zones (`git.activeZones`). A demo or a docs folder is not the suite.
- **Credit what is good.** Strong practices (pinned action SHAs, least-privilege workflow permissions, workflow linters, trusted publishing) go into the evidence and the report's "Already strong" section.
- **Exact evidence.** Counts are exact and carry their basis ("70 lines", "23 test files under `tests/`, by path"). Paths are repo-relative; never cite your scratch folder or an absolute path.
- **Check before you claim absence.** Before saying a dependency is unused, a command missing or a file absent, search for it (lockfile, peer dependencies, task files, nested folders).
- **Fixes the maintainers would merge.** When the repo talks to several agents (`agentConfig.agentsAddressed`) or takes outside contributors, prefer fixes every agent honours (AGENTS.md, CI, branch protection, CODEOWNERS) and add the agent-specific config as a second step. Only propose Claude settings first if the repo already uses them.
- **`security: true` only in two cases:** a real committed secret, or a permission model bypassed in repo config (`bypassPermissions` as default mode, Codex `danger-full-access` or approval `never` outside a CI profile).

---

## 1. Intent: does the agent know what this is and what it must not do?

**`intent.brief`**: an instructions file that at least one agent reads, explaining the project.
- A fix that proposes a brief lists what it must carry, from the repo: the verify commands, the project's formatting and lint config (e.g. line width), its AI policy and release rules, and the map of modules.
- pass: it exists and orients the reader (what the project is, how work is done).
- warn: a template, or nearly empty (< 10 useful lines).
- fail: none.

**`intent.single-source`**: with several agents, one source of truth plus adapters.
- pass: one canonical brief, and the others import it (`@AGENTS.md` alone on its line, not in backticks) or point to it; or only one agent is configured.
- warn: two long overlapping briefs, or an import inside backticks (`importsInBackticks`: Claude Code ignores it).
- fail: briefs that contradict each other (quote both lines).

**`intent.commands`**: the brief says how to verify, and those commands exist.
- pass: it names at least a test or lint/type-check command, and each one exists in a manifest, task file or the toolchain.
- warn: it names only a build, or some commands do not exist.
- fail: none named.

**`intent.boundaries`**: explicit rules about what is dangerous: production, deploys, real data, destructive operations, secrets, expensive or forbidden commands.
- pass: a clear rule on production or deploys, and another on destructive or forbidden commands, written where every agent the repo addresses reads them.
- warn: only one of the two, vague rules ("be careful"), or rules only in one agent's file while `agentsAddressed` lists others.
- Quote each rule you counted (`file:line`), so the count can be checked.
- fail: none.
- na: only when the project publishes nothing (no release tags, no registry package, no deploy) and touches no data. A library released by tags or to a registry ships: judge its release rules, not na.

**`intent.map`**: the agent can find its way.
- pass: the brief routes to docs per area, nested briefs cover the active zones, or there is a structure section or tree.
- warn: covers under half of the active zones.
- fail: nothing.
- na: under ~30 code files.

## 2. Context: what does knowing it cost, and is it current?

**`context.budget`**: tokens always loaded (`context.alwaysLoadedTokensEst`). Name the biggest part (`breakdown`).
- pass: < 6,000.
- warn: 6,000–15,000, or a brief with wall-of-text lines (`longestLine` > 1,500 characters).
- fail: > 15,000.

**`context.links`**: paths the briefs cite exist. With no brief, `na` (the Context cap already accounts for it). First drop from `brokenRefs` the web routes (`/blog/[slug]`), other repositories (`org/repo`) and paths the brief places elsewhere.
- pass: 0 real broken references.
- warn: 1–3.
- fail: more than 3.

**`context.freshness`**: what the brief says is still true. Spot-check 3–5 concrete claims: a file, a command, a version.
- pass: all hold.
- warn: one is stale.
- fail: two or more are stale, or the brief describes an architecture that no longer exists.

**`context.skills`**: reusable skills, commands and rules.
- pass: each has frontmatter with `name` and a `description` that says when to use it (60–1,024 characters), with no duplicates.
- warn: some lack frontmatter, have short descriptions or are duplicated.
- fail: most are broken.
- info: there are none (not required).

**`context.noise`**: the agent will not mistake an old copy for the real thing, or hand-edit a generated file.
- pass: generated files are marked (header, `.gitattributes`, or the brief says so) and there are no stale copies (`old/`, `backup/`, `*.orig`).
- warn: unmarked generated files or stale copies.
- fail: the brief points the agent at legacy code as a reference.

## 3. Permissions: what can it run and reach, and is that enforced?

**`permissions.valid-config`**: agent config in the repo is valid and does what it looks like it does.
- fail (`security: true`): `bypassPermissions` as default mode; Codex `danger-full-access` or `approval_policy = "never"` outside a CI profile.
- fail: invalid JSON, or keys the agent does not read (`unknownKeys`, especially dotted ones like `claude.*`, which belong to another tool) when the team relies on them for protection.
- warn: harmless unknown keys, unknown hook events, a committed `.claude/settings.local.json`, MCP in `.claude/mcp.json` (wrong place), or a `Stop` hook that can loop forever (no `stop_hook_active` guard and no bounded exit).
- pass: all valid.
- na: no agent config.
- If unsure about a key, check the official schema (Claude Code: `https://json.schemastore.org/claude-code-settings.json`) before failing it.

**`permissions.policy`**: a versioned permission policy that holds.
- pass: `allow` covers the verify commands and `deny` covers what is dangerous (production deploys, force pushes, tag pushes that release, package publishing, reading `.env`), and the critical denies have no open gap or are backed by a hook or a server-side barrier. Codex and OpenCode have their own equivalents.
- warn: only one side; or `permissions.gaps` leave a critical action open with nothing behind it (quote the bypass, e.g. `git push origin main --force` against `Bash(git push --force:*)`); or the verify commands the brief quotes are not allowed (`quotedCommandsNotAllowed`, ignoring the ones the brief forbids).
- fail: nothing versioned.
- A proposed policy must not block normal work: never deny `git push` as a whole (contributors push branches to open PRs); deny force and tag pushes, or put `git push` under `ask`.
- A deny only binds the agent whose config holds it (`enforcedFor` vs `agentsAddressed`). Say which agents run unguarded.

**`permissions.hooks`**: checks that run without the agent remembering to.
- pass: real agent hooks (PreToolUse, PostToolUse, Stop) or git hooks that run lint, tests or a guard.
- warn: present but trivial (format only).
- fail: none.
- Note: a git hook only fires if it is installed (`core.hooksPath`, husky install…). Say how it gets installed.

**`permissions.sandbox`**: a physical boundary besides written rules.
- pass: agent sandbox enabled, a devcontainer, or an isolated environment, and local development does not touch production.
- warn: only one of the two.
- fail: neither, and local development points at production (a remote database in `.env.example`, `--remote` by default).

**`permissions.secrets`**: no credentials in the repo, and sensitive files are ignored.
- fail (`security: true`): `secrets.hits` or `trackedSecretFiles` contain something real. Open the line to confirm it is not an example, a test fixture or a public client key. Cite file, line and provider, **never the value**.
- warn: `.env` not ignored, or realistic-looking test secrets.
- pass: clean.

**`permissions.mcp`**: MCP servers configured in the repo.
- pass: no literal tokens (`${VAR}` instead), current transport, packages that exist.
- warn: deprecated `/sse` endpoints, archived packages, or more servers than needed.
- fail: a literal token (also `security: true`).
- info: no MCP config.

## 4. Loop: can it check its own work, fast?

**`loop.verify`**: one repeatable way to verify.
- pass: one entry point that runs tests and lint/types (`verify`, `check`, `make ci`…), or a clear set named in the brief.
- warn: loose pieces with no entry point.
- fail: nothing.

**`loop.runnable`**: the agent can actually run that loop.
- fail: the brief forbids running the tests or the only verify, or it needs secrets or production.
- warn: slow (> 5 min by docs or CI timings), needs undocumented services, or parts of the suite skip themselves silently when a tool is missing (an agent gets green with less coverage; name the tests).
- pass: it can.

**`loop.types`**:
- Statically typed, compiled languages: pass if compilation is in the loop. For TypeScript, check `strict` in the active zones (warn if not strict).
- Dynamic languages: pass with a type checker configured and in the loop; warn if configured but not run; fail if none.
- Mixed stacks: judge the dominant language of the active zones.

**`loop.lint`**: the ecosystem's linter and formatter are configured and run.
- pass: both, and both run in the verify command or in CI.
- warn: only one, or configured but run nowhere (name which).
- fail: none.
- In a repo with several languages, judge each one that has real code, and say which is covered.

**`loop.reproducible`**: the same result on another machine.
- pass: a lockfile for each active package manager and a pinned toolchain version.
- warn: only one of the two.
- fail: neither.
- na: no package manager involved (say why).

## 5. Parallel: can several agents work without colliding?

**`parallel.isolation`**: how a second agent gets its own checkout.
- pass: worktrees documented or scripted, a working devcontainer (its setup script must run), or ephemeral environments.
- warn: possible but not stated.
- fail: something prevents it (absolute paths in config, fixed shared state).

**`parallel.state`**: ports and local state are configurable.
- pass: ports via environment variables and an ephemeral database or state in tests.
- warn: one of the two.
- fail: a fixed port or a shared database.
- na: a library or CLI with no server.

**`parallel.boundaries`**: clear module boundaries.
- pass: declared workspaces, briefs per zone, or dependency rules (checked boundaries count double in your evidence).
- warn: a monorepo without declared boundaries.
- na: a single module.

**`parallel.subagents`**: versioned subagent or role definitions (`.claude/agents/`, `.codex/agents/`…).
- pass: present and referenced.
- info: none.

## 6. Verification: what proof can the agent not fake?

**`verification.tests`**: tests or checks in the active zones. `shape.testLikeFiles` is a path heuristic, so open a sample. Count inline tests (Rust `#[cfg(test)]`, Zig `test` blocks, doctests) and project check scripts that exit non-zero on failure.
- pass: the main zone has tests or checks covering its logic.
- warn: few, or only in secondary zones.
- fail: none in the active zones.

**`verification.e2e`**: end-to-end or contract tests (browser drivers, UI tests, tests against the built binary or a running API).
- pass: present.
- warn: only a documented manual smoke test.
- fail: none, in a product with a UI or an API.
- na: a library.

**`verification.quality`**: the tests do not lie. Start from `markers` (exact counts and samples for focus, skip and suppression markers); grep for anything it does not list, such as tautologies, with the markers of the detected languages (`.only(`, `fit(`, `@pytest.mark.skip`, `t.Skip(`, `#[ignore]`, `@Disabled`, `expect(true).toBe(true)`, `assert True`…), plus suppression comments in code (`@ts-ignore`, `# type: ignore`, `#[allow(`, `//nolint`…). Open each hit: a string inside a testing tool's own fixtures is not a real `.only`.
- fail: a real focused test (only part of the suite runs), or tautologies in real tests.
- warn: many skips without a reason, or heavy suppression (> 1 per 10 code files).
- pass: clean.

**`verification.oracle`**: the agent cannot weaken tests, CI or the verify entry point to get to green.
- The oracle is three things: the tests, the CI config, and what the verify command runs (the manifest script, Makefile target or task file behind it). Protecting one leaves the other two open.
- pass: all three covered by one or more of these:
  - CODEOWNERS on them, with required review;
  - for a one-person repo, deny rules on every edit tool (`Edit`, `Write`, `MultiEdit`) for CI and the verify entry point;
  - a CI or hook guard that fails when tests are deleted, focused or skipped, or the test count drops;
  - checkers that are themselves tested against known-bad fixtures.
- warn: partial (say which of the three is open, and which edit tool still reaches it).
- fail: nothing.
- A fix must not stop normal work. Guard tests against deletion, skips and count drops, not against editing the test folder. Never deny edits to a whole manifest (`package.json`, `Cargo.toml`, `pyproject.toml`): the agent needs it for dependencies. Protect the verify entry point with CODEOWNERS, an `ask` rule, or a hook or CI check that fails when the verify script itself changes.

**`verification.review`**: an automated second opinion on PRs (claude-code-action, CodeRabbit, Bugbot, Copilot review…), on top of CI.
- pass: present.
- warn: present without deterministic CI.
- info: none.

## 7. Delivery: how does verified work ship safely?

**`delivery.ci`**: CI that runs on every PR/MR and runs the loop.
- pass: triggered on pull or merge requests, installs from the lockfile, runs tests and lint/types, and no gating step swallows its failure (`|| true`, `continue-on-error`).
- Name what PRs can skip: `paths-ignore` (docs-only PRs), configured checks that no workflow runs (docs build, example tests outside the test paths).
- warn: only on push to main, or build only.
- fail: no CI.
- Note: a local pre-commit gate is not CI. It can be skipped, and nobody else sees it.

**`delivery.deploy`**: how it deploys, and what stops an agent from deploying to production from a laptop.
- pass: deploys come from CI or a git integration with previews, and the production command is denied to the agent (deny rule or written rule).
- warn: a git integration with no written rule.
- fail: a local script deploys to production with no barrier.
- na: only when nothing is deployed or published. A library released by pushing tags or publishing to a registry is judged on that path: who can cut a release, and what stops an agent from doing it.

**`delivery.pr-template`**: a template that asks for evidence: what was verified, risk, how to roll back.
- pass: there is one and it asks for evidence.
- warn: there is one without evidence.
- fail: none.

**`delivery.dependencies`**: automated dependency updates.
- pass: any automated mechanism: Dependabot, Renovate, a scheduled update workflow, `pre-commit autoupdate` in CI, a task the project documents and runs.
- warn: a documented manual update task only.
- fail: none.
- If the project removed a tool on purpose (git log, changelog), do not propose it back; improve what they use instead.
- na: no external dependencies.

**`delivery.observability`**: knowing that production broke.
- pass: error tracking or telemetry, a health check, and versioned migrations if there is a database.
- warn: some of that.
- fail: none, in a deployed service.
- na: a library or CLI.
