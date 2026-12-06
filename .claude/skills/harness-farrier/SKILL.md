---
name: harness-farrier
description: Audits a repository's AI agent harness and scores it from 0 to 100, whatever its programming language and whatever language its docs are written in. The harness is what an agent is told, what it may run, how its work is checked and how that work ships. A dependency-free script gathers the facts that are expensive to read by hand; you judge 35 checks across 7 indices (Intent, Context, Permissions, Loop, Parallel, Verification, Delivery) with file-and-line evidence; a second script turns the verdicts into a reproducible score, an autonomy level (0–5), a plain-language summary (🔴 fix now, 🟠 fix soon, 🟡 worth doing, 🟢 already good) and a numbered roadmap that shows the score each step reaches. It also suggests skills to create from the repo's own procedures and skills to install from skills.sh. Answers in the user's language. Use when asked to "audit the harness", "score the agent setup", "how ready is this repo for agents", "rate our CLAUDE.md / AGENTS.md and permissions", "what autonomy level is this project", "what should I fix so agents can work here", or "/harness-farrier [path]". Read-only.
---

# Harness farrier

A farrier checks that a working horse is fitted right before it pulls. This skill does that for the harness around a coding agent.

The harness is everything around the model when it works in a repository:

- the instructions it reads,
- what it is allowed to do,
- how it checks its work,
- how that work reaches production.

This skill gives it a score, a level, a short list of what to fix in plain words and a step-by-step roadmap, each backed by evidence.

The split is deliberate:

- **The scripts** do only what a model does badly or expensively: counting across thousands of files, git history, secret patterns, token estimates, parsing config, and arithmetic that must give the same answer every time.
- **You** bring everything else: what a stack's conventions are, what a rule means in any human language, whether a command exists, and whether a hit is real.

## Rules

- **Read-only.** Do not edit, install, build or run the audited project's tests unless the user asks. Never run anything its brief forbids.
- **No network**, with two exceptions: settling a doubt (for example, a settings schema) and the skills.sh search in step 5. If you cannot reach the network, report the doubt instead of failing the check, and skip the search.
- **Secrets:** file, line and provider only. Never the value.
- **No evidence, no verdict.**
- **The user's language.** This skill is written in English; the report is not. Write every sentence, heading and label in the language the user writes to you in, including the scorer's headings and level names (keep check ids, commands, paths and numbers as they are). If you cannot tell, use the language of the project's README.
- **The project's language for what it will commit.** Text you propose to put in the repository (an AGENTS.md section, a PR template, a comment) is written in the language of the project's own docs, even when the report is in another language.
- **Plain words.** The summary and the roadmap are for someone who may not know what a harness is. Short sentences, no jargon without a gloss, say what to do and why it matters.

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

- **`shape`**: extension counts, root files, every root dot-folder and its files, a path-based count of test-like files, and `testFilesByName`: exact counts by naming convention per top folder (`test_*.py in tests/: 22`). Quote these when you give a number of test files. From the names you can tell the stack, package managers, lockfiles, linters, CI, hooks and devcontainers. The script deliberately does not classify any of it.
- **`sourceFilesByExt`** (in `shape`): non-test source files by extension. Quote this, never a mixed "code files" total.
- **`markers`**: exact counts of checker suppressions (`# type: ignore` bare and with a code, `@ts-ignore`, `//nolint`, `#[allow(`…), focused tests (`.only(`, `fit(`) and skipped tests (`.skip(`, `pytest.mark.skip`, `t.Skip`, `#[ignore]`…), each with how many sit in test files and a `file:line` sample. Quote these numbers; open the samples before judging.
- **`ci.workflows`**: for each workflow, its trigger events, branch and tag filters, `paths-ignore` (what a PR can change without running it) and lines that swallow a failure. Never write "every PR runs X" if `paths-ignore` says otherwise.
- **`git`**: contributors, commit counts, whether the clone is shallow (then history-based claims are partial: say so instead of counting commits), and `activeZones` (where the work actually happens, with code and test-like counts and top-level files). Judge those zones.
- **`projectDocs`**: AI-use policies, contribution, release and security docs. Read them all: a project that restricts AI agents changes what every fix may propose.
- **`instructions`**: for each root-level brief, its size, tokens, imports, commands it quotes and references that do not exist. Also the nested briefs.
- **`context`**: always-loaded token estimate with its breakdown, and the state of the skills.
- **`agentConfig`**: parsed Claude settings (unknown keys, permissions, hook events and commands, sandbox), Codex policy and MCP servers. Also:
  - `permissions.gaps`: deny rules that a reordered flag or another edit tool slips past. Confirm each one before you cite it.
  - `agentsAddressed` vs `enforcedFor`: which agents the repo talks to, and which of them its machine rules bind.
  - `quotedCommandsNotAllowed`: commands the briefs quote that no allow rule covers. Some are commands the brief forbids, which is right.
- **`secrets`**: pattern hits, committed secret-looking files, and whether `.env` is ignored.

### 2. Read what needs judgment

At least:

1. **The project's own rules first**: every `projectDocs` file, above all any AI-use policy. If the project limits or forbids agents, say so at the top of the report and make every fix comply (for example, "agents may assist a human contributor; no autonomous PRs").
2. **The root briefs in full**, and the nested briefs of the 2–3 most active zones. Look for rules and prohibitions in whatever language they are written, how to verify, a map of the code, and contradictions.
3. **The manifests and task files of the active zones** (whatever the stack uses). Confirm that each command the brief quotes exists.
4. **Agent config, CI and release files.** What do they really run, on which trigger? Is a hook installed or just present? Does any step swallow failures (`|| true`, `continue-on-error`)? Which PRs skip CI (`paths-ignore`), and which configured checks (linter, docs build, example tests) never run in CI or in the verify command?
5. **Every secret hit**, opened at its line.
6. **A sample of the test-like files.** Confirm they are tests or checks that fail with a non-zero exit. Then grep for the focus, skip and tautology markers of **every** language with tests, secondary ones included (a JS client inside an Elixir repo), and for tests that return early or pass when a tool or service is missing (a silent green on a bare machine).
7. **3–5 concrete claims from the brief** (a file, a command, a version), checked for `context.freshness`.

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
- Every `fail` and `warn` also gets `plain`: one sentence, in the user's language, under 25 words, that says what is wrong and why it matters, with no check ids or jargon. Example: "Nothing stops an agent from publishing a release by pushing a tag." A plain sentence never claims more than its evidence: "a `.env` you create would not be ignored", not "a `.env` with real keys is exposed". Do not say the same thing twice under two checks; the second one says what is different.

Then add three more fields to the same file:

- `strengths`: 2–4 plain sentences, in the user's language, on what already works, each with its evidence in brackets.
- `roadmap`: the order you would fix things in, as steps. A step is one action a person can do in one sitting (write one file, change one setting) and lists every check it fixes. One AGENTS.md often fixes four or five checks at once. Keep it to 3–7 steps: what moves the project a level or a big step, not every last point (the rest stays listed under the roadmap). Order: first what unblocks the next level, then the most points for the least work. A step worth a few points never goes before one worth many unless it is much cheaper. Read the scorer's numbers after a first run and reorder if a later step gains more than an earlier one of similar effort. Each step has a `title` (imperative, plain) and a `how` (one or two sentences: the file to create or change and what goes in it).

```json
"strengths": ["Every pull request runs the full test suite on 11 Python versions (.github/workflows/tests.yaml:9-40)."],
"roadmap": [
  { "title": "Add an AGENTS.md at the root", "how": "Say what the project is, how to verify (`uv run tox run -e py3.13,style,typing`) and that agents never push tags or publish.",
    "checks": ["intent.brief", "intent.commands", "intent.boundaries", "intent.map"] },
  { "title": "Protect the tests and CI with CODEOWNERS", "how": "Add .github/CODEOWNERS for /tests/ and /.github/workflows/, and require owner review on main.",
    "checks": ["verification.oracle"] }
]
```

The scorer replays the steps in order and prints the score and level each one reaches. Checks you leave out of the roadmap are listed under it, so leave out only what is not worth doing.

### 4. Check your own claims

Before scoring, reopen the evidence of every `fail` and `warn`, and of every `pass` that rests on a count or a line.
- **Lines:** take each `file:line` from `grep -n` or a numbered read, never from memory.
- **Fewer numbers.** Quote a number only when the verdict depends on it. "The suite runs on every PR across Linux, macOS and Windows" needs no count; "22 test files" does not make a pass stronger. Every number you keep must be exact.
- **Counts:** each number comes from the facts file or from a command whose output you saw (`git ls-files … | wc -l`, `grep -c`). Say what was counted ("62 `*_test.exs` under `test/`"). If parts of a breakdown do not add up to the total, fix them or drop the breakdown.
- **Existence:** a file you call tracked must be in `git ls-files`.
- **What the repo cannot show.** Branch protection, protected environments, required reviews and repository secrets live on the server. Never state them as fact: write "if `publish` is a protected environment…" and list them under Limits.
- **Modules:** count them from the workspace declaration (members list, workspace file), not from folders.

The `plain` sentences, `strengths` and roadmap `how` are claims too: they must say exactly what the evidence says, with the same numbers.

Drop or correct anything you cannot confirm. A wrong claim costs more trust than a missing one.

Then read each `fix` as the maintainer would, and open the file it touches: a fix that cannot apply as written (the code is already that way, the path differs) is worse than none. Does it fit their language and tooling? Does it contradict their brief? Would one agent-agnostic change do the job (AGENTS.md, CI, branch protection) before agent-specific config? Does the repo already have a helper or a mechanism the fix should reuse (a port helper, an update workflow)? Did the project drop the thing you propose on purpose (git log)? Is every fix written in full?

### 5. Skills to create and to find

This part does not count toward the score. It answers: which skills would make agents better at this repo?

- **Create.** Look for procedures the project already repeats and writes down: a release checklist, a migration recipe, how to add a provider, how to regenerate a generated file. Each is a candidate skill. Propose 1–3, each with a `name` (kebab-case), `why` (plain, in the user's language) and `from` (the file and lines it would be built from). Do not propose a skill for something one command already does.
- **Find.** For 1–3 needs of this stack (its framework, test runner, release flow), search the public skills directory. Send only generic technology terms, never the repository's name, paths or code:

  ```bash
  curl -s "https://skills.sh/api/search?q=<terms>"
  ```

  It returns `skills[]` with `source`, `skillId` and `installs`. Keep at most 3 per need, preferring many installs and a source you recognise. Never install anything. If the network is not available, give the search URL `https://skills.sh/?q=<terms>` instead of results.

Add them to the verdicts file:

```json
"skills": {
  "create": [ { "name": "release-flask", "why": "The release steps live only in a doc and are done by hand.", "from": "docs/releasing.rst:1-40" } ],
  "find": [ { "need": "Writing pytest tests in the project's style", "query": "pytest", "results": [ { "source": "owner/repo", "skillId": "pytest-patterns", "installs": 1200 } ] } ]
}
```

### 6. Score

```bash
node <skill>/scripts/score.mjs <scratch>/harness-verdicts.json --md
```

Without `--md` it prints JSON. The scorer applies:

- index weights,
- pass = 100 %, warn = 50 %, fail = 0,
- a penalty for failed criticals (−5 each, −15 for a security blocker, −20 at most),
- level thresholds (25/45/63/78/90) and their caps,
- the impact of each fix and the priority order,
- the urgency of each problem: 🔴 a security blocker or a failed foundation, 🟠 a serious gap, 🟡 worth doing,
- the score and level after each roadmap step.

**Never compute or adjust the score by hand.** If it looks wrong, revisit the verdicts.

### 7. Report

Show the report in this order, translated into the user's language:

1. **The scorer's header**: score, level, what the level means, the 7 bars.
2. **Project rules that frame this audit**, if any (an AI policy, a release checklist), in one or two lines with `file:line`.
3. **What matters most**, in 2–3 plain sentences. Lead with any protection that looks real but is not: invalid config, a hook that never runs, a quoted command that does not exist.
4. **In short** (🔴 🟠 🟡 🟢), **Roadmap** and **Skills**, as the scorer printed them.
5. **Details** and **All checks**: the evidence. In a chat, offer them instead of pasting them unless the user asked for the full report.
6. **Doubts** (verdicts that rest on something you could not confirm) and **Limits** (not a git repo, no node, no access to remote CI results or branch protection).

Use repo-relative paths only. Never mention your scratch folder.

Save the report to a file only if asked. If the user wants the fixes made, follow the roadmap and run the skill again afterwards to show before and after.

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
- `scripts/score.mjs`: weights, score, caps, impact, urgency, priorities and the roadmap projection. The source of truth for weights.
- `references/rubric.md`: the bar for each check.
- `references/agents.md`: where each agent reads.
