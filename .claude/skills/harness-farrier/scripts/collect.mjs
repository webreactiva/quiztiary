#!/usr/bin/env node
// Collects the facts a model cannot cheaply get by reading: counts over every file, git history,
// secret patterns, token budgets, broken references, agent config parsing.
// It knows nothing about languages or ecosystems on purpose: the model reading the output does.
// Usage: node collect.mjs <repo> [--out facts.json]   (no dependencies, no network, read-only)

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, posix, relative, resolve } from 'node:path';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outFile = outIdx >= 0 ? args[outIdx + 1] : undefined;
const root = resolve(args.find((a, i) => !a.startsWith('--') && (outIdx < 0 || i !== outIdx + 1)) ?? '.');

const ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
const git = (a) => execFileSync('git', a, { cwd: root, env: ENV, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000 });
const tryGit = (a) => { try { return git(a); } catch (e) { return typeof e?.stdout === 'string' ? e.stdout : ''; } };
const safeJson = (t) => { if (!t) return null; try { return JSON.parse(t); } catch { try { return JSON.parse(t.replace(/\/\*[\s\S]*?\*\/|(^|[^:"])\/\/.*$/gm, '$1').replace(/,(\s*[}\]])/g, '$1')); } catch { return null; } } };

// ── Files: what git would show a teammate (tracked + untracked, .gitignore respected) ──
let inGit = false;
try { inGit = git(['rev-parse', '--is-inside-work-tree']).trim() === 'true'; } catch { /* not a git work tree */ }
let files = [];
if (inGit) files = git(['-c', 'core.quotepath=off', 'ls-files', '-co', '--exclude-standard', '-z']).split('\0').filter(Boolean);
else {
  const skip = /^(node_modules|\.git|dist|build|out|target|vendor|\.venv|venv|__pycache__|\.next|coverage|\.cache)$/;
  const walk = (dir, depth) => { if (depth > 12 || files.length > 60000) return; for (const n of readdirSync(dir)) { const a = join(dir, n); let s; try { s = statSync(a); } catch { continue; } if (s.isDirectory()) { if (!skip.test(n)) walk(a, depth + 1); } else files.push(relative(root, a).split('\\').join('/')); } };
  walk(root, 0);
}
files = files.filter((f) => existsSync(join(root, f)));
const fileSet = new Set(files);
const dirSet = new Set(files.flatMap((f) => f.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))));
const read = (p, max = 400_000) => { try { if (statSync(join(root, p)).size > max) return null; return readFileSync(join(root, p), 'utf8'); } catch { return null; } };
const est = (chars) => Math.round(chars / 3.5);
const lineCount = (t) => (t ? t.split('\n').length - (t.endsWith('\n') ? 1 : 0) : 0);
// Third-party or generated trees: not the project's own code.
const VENDORED = /(^|\/)(node_modules|vendor|third_party|external|Pods|\.venv|venv|dist|build|out|target|coverage|generated|__generated__)\//i;
// Skills and plugins installed into agent folders are content, not the project.
const AGENT_PKG = /(^|\/)\.[\w-]+\/(skills|plugins|commands|agents)\//;
const own = files.filter((f) => !VENDORED.test(f));

// ── Shape: extensions, root files, dot-folders. The model reads these names and knows the stack. ──
const byExt = {};
for (const f of own) { if (AGENT_PKG.test(f)) continue; const e = extname(f).toLowerCase() || basename(f); byExt[e] = (byExt[e] ?? 0) + 1; }
const extensions = Object.entries(byExt).sort((a, b) => b[1] - a[1]).slice(0, 25);
const rootFiles = files.filter((f) => !f.includes('/'));
// Every root dot-folder (.github, .claude, .codex, .cursor, .devcontainer, .husky…), files up to 3 levels deep.
const dotFolders = {};
for (const f of files) {
  const top = f.split('/')[0];
  if (!top.startsWith('.') || top === '.git' || !f.includes('/') || f.split('/').length > 4) continue;
  (dotFolders[top] ??= []).push(f);
}
for (const k of Object.keys(dotFolders)) if (dotFolders[k].length > 40) dotFolders[k] = [...dotFolders[k].slice(0, 40), `… ${dotFolders[k].length - 40} more`];

// A test or check, in any language, almost always says so in its path or name. A heuristic:
// the model confirms by opening a sample.
const TEST_PATH = /(^|[/._-])(tests?|specs?|checks?|__tests__|e2e|integration[_-]?tests?)([/._-]|$)|[a-z0-9](Test|Tests|Spec|IT)\.[a-z]+$/;
const isTest = (f) => TEST_PATH.test(f) && !/\.(md|txt|json|ya?ml|snap|png|jpe?g|svg|lock)$/i.test(f);
const codeLike = (f) => !/\.(md|mdx|rst|adoc|txt|json|ya?ml|toml|lock|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|otf|mp3|mp4|pdf|csv|xml|html?|css|scss|map|snap|env|ini|cfg|conf)$/i.test(f) && extname(f) !== '';

// Test files by naming convention, per top folder: exact counts the report can quote ("22 test_*.py under tests/").
const TEST_NAME = [['test_*', /^test_[^/]+\.\w+$/], ['*_test.*', /_test\.\w+$/], ['*.test.*', /\.test\.\w+$/], ['*.spec.*', /\.spec\.\w+$/], ['*Test(s).*', /[a-z0-9]Tests?\.\w+$/], ['*_spec.*', /_spec\.\w+$/]];
const testFilesByName = {};
for (const f of own) {
  if (AGENT_PKG.test(f) || !codeLike(f)) continue;
  const name = basename(f); const hit = TEST_NAME.find(([, re]) => re.test(name)); if (!hit) continue;
  const pat = hit[0].endsWith('.*') ? hit[0].slice(0, -2) + extname(f) : hit[0] + extname(f);
  const key = `${pat} in ${f.includes('/') ? f.split('/')[0] + '/' : '(root)'}`;
  testFilesByName[key] = (testFilesByName[key] ?? 0) + 1;
}

// Source files (not tests) by extension: the number to quote, instead of a mixed "code files" total.
const sourceFilesByExt = {};
for (const f of own) { if (AGENT_PKG.test(f) || !codeLike(f) || isTest(f) || TEST_NAME.some(([, re]) => re.test(basename(f)))) continue; const e = extname(f); sourceFilesByExt[e] = (sourceFilesByExt[e] ?? 0) + 1; }

// Markers that silence a checker or narrow a test run. Counting them by hand goes wrong; this is exact.
// A marker list, not ecosystem knowledge: each entry is a literal string some tool honours.
const MARKERS = {
  suppression: [['# type: ignore[code]', /#\s*type:\s*ignore\[/], ['# type: ignore (bare)', /#\s*type:\s*ignore(?!\[)/], ['# noqa', /#\s*noqa/], ['# pylint: disable', /#\s*pylint:\s*disable/], ['# pyright: ignore', /#\s*pyright:\s*ignore/],
    ['@ts-ignore', /@ts-ignore/], ['@ts-expect-error', /@ts-expect-error/], ['@ts-nocheck', /@ts-nocheck/], ['eslint-disable', /eslint-disable/], ['biome-ignore', /biome-ignore/],
    ['//nolint', /\/\/\s*nolint/], ['#[allow(', /#!?\[allow\(/], ['@SuppressWarnings', /@SuppressWarnings/], ['@Suppress(', /@Suppress\(/], ['swiftlint:disable', /swiftlint:disable/], ['rubocop:disable', /rubocop:disable/], ['phpcs:ignore', /phpcs:ignore/], ['NOLINT (C/C++)', /\bNOLINT/]],
  focus: [['.only(', /\b(it|test|describe|context)\.only\(/], ['fit/fdescribe(', /\b(fit|fdescribe|fcontext)\(/], ['@focus / :focus', /@focus\b|\bfocus:\s*true/]],
  skip: [['.skip(', /\b(it|test|describe|context)\.skip\(|\bxit\(|\bxdescribe\(/], ['pytest skip/xfail', /pytest\.mark\.(skip|skipif|xfail)|pytest\.skip\(|importorskip\(/], ['unittest skip', /@unittest\.skip|self\.skipTest\(/],
    ['t.Skip', /\bt\.Skip(f|Now)?\(/], ['#[ignore]', /#\[ignore\b/], ['@Disabled/@Ignore', /@(Disabled|Ignore)\b/], ['ExUnit @tag :skip', /@tag\s+:skip|@moduletag\s+:skip/], ['RSpec skip/pending', /^\s*(skip|pending)\b|\bxit\b/]],
};
const markers = {};
const textFiles = own.filter((f) => codeLike(f) && !AGENT_PKG.test(f));
for (const [kind, list] of Object.entries(MARKERS)) {
  markers[kind] = {};
  for (const [label, re] of list) {
    const hits = [];
    for (const f of textFiles) {
      const t = read(f, 1_000_000); if (!t || !re.test(t)) continue;
      t.split('\n').forEach((l, i) => { if (re.test(l)) hits.push({ file: f, line: i + 1, test: isTest(f) || TEST_NAME.some(([, r]) => r.test(basename(f))) }); });
    }
    if (hits.length) markers[kind][label] = { total: hits.length, inTests: hits.filter((h) => h.test).length, files: new Set(hits.map((h) => h.file)).size, sample: hits.slice(0, 12).map((h) => `${h.file}:${h.line}`) };
  }
}

// CI triggers as written: events, branch filters and the paths a change can touch without running the workflow.
const workflows = own.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f)).map((f) => {
  const lines = (read(f) ?? '').split('\n');
  const start = lines.findIndex((l) => /^['"]?on['"]?:/.test(l));
  const inline = start >= 0 ? lines[start].replace(/^['"]?on['"]?:\s*/, '').trim() : '';
  const block = [];
  if (start >= 0) for (let i = start + 1; i < lines.length && (/^\s/.test(lines[i]) || /^-/.test(lines[i]) || lines[i].trim() === ''); i++) block.push(lines[i]);
  const events = inline ? inline.replace(/[[\]]/g, '').split(/[, ]+/).filter(Boolean)
    : [...new Set(block.map((l) => l.match(/^(?:\s{2}|\s{4})?([a-z_]+):/)?.[1] ?? l.match(/^-\s*([a-z_]+)\s*$/)?.[1]).filter((e) => e && !['branches', 'tags', 'paths', 'types', 'inputs', 'cron'].includes(e)))];
  const filter = (key) => { const out = []; block.forEach((l, i) => { const m = l.match(new RegExp(`^\\s+${key}:\\s*(.*)$`)); if (!m) return;
    if (m[1].startsWith('[')) out.push(...m[1].replace(/[[\]'"]/g, '').split(',').map((x) => x.trim()).filter(Boolean));
    else for (let j = i + 1; j < block.length && /^\s*-\s/.test(block[j]); j++) out.push(block[j].replace(/^\s*-\s*/, '').replace(/['"]/g, '').trim()); }); return [...new Set(out)]; };
  return { file: f, events, branches: filter('branches'), tags: filter('tags'), pathsIgnore: filter('paths-ignore'), paths: filter('paths'),
    swallowsFailure: lines.map((l, i) => (/\|\|\s*true\b|continue-on-error:\s*true/.test(l) ? `${f}:${i + 1}` : null)).filter(Boolean) };
});

// ── Git: who works here and where ──
const gitInfo = { inGit, branch: null, authors90d: 0, commits30d: 0, commits90d: 0, activeZones: [] };
if (inGit) {
  gitInfo.branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD']).trim() || null;
  gitInfo.shallow = tryGit(['rev-parse', '--is-shallow-repository']).trim() === 'true';
  gitInfo.commitsTotal = Number(tryGit(['rev-list', '--count', 'HEAD']).trim()) || 0;
  gitInfo.authors90d = new Set(tryGit(['log', '--since=90 days ago', '--format=%ae']).split('\n').filter(Boolean)).size;
  gitInfo.commits30d = Number(tryGit(['rev-list', '--count', '--since=30 days ago', 'HEAD']).trim()) || 0;
  gitInfo.commits90d = Number(tryGit(['rev-list', '--count', '--since=90 days ago', 'HEAD']).trim()) || 0;
  // A zone is a top-level folder, or the second level under a container folder (apps/x, packages/y…).
  const zone = (f) => { const p = f.split('/'); if (p.length === 1) return '(root)'; return p.length > 2 && /^(apps|packages|services|libs|crates|modules|projects|plugins|cmd|internal)$/.test(p[0]) ? `${p[0]}/${p[1]}` : p[0]; };
  const changes = {};
  for (const f of tryGit(['log', '--since=90 days ago', '--name-only', '--format=']).split('\n').filter(Boolean)) { const z = zone(f); changes[z] = (changes[z] ?? 0) + 1; }
  gitInfo.activeZones = Object.entries(changes).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([z, n]) => {
    const inZone = own.filter((f) => (z === '(root)' ? !f.includes('/') : f.startsWith(`${z}/`)) && !AGENT_PKG.test(f));
    return { zone: z, fileChanges90d: n, codeFiles: inZone.filter((f) => codeLike(f) && !isTest(f)).length, testLikeFiles: inZone.filter((f) => codeLike(f) && isTest(f)).length, topLevelFiles: z === '(root)' ? [] : inZone.filter((f) => f.split('/').length === z.split('/').length + 1).slice(0, 25) };
  });
}

// ── Agent instructions: size, imports, commands quoted, references that do not exist ──
const INSTRUCTION = /(^|\/)(AGENTS\.md|AGENT\.md|CLAUDE\.md|CLAUDE\.local\.md|GEMINI\.md|CONVENTIONS\.md|\.cursorrules|\.windsurfrules|\.clinerules|copilot-instructions\.md|[^/]+\.instructions\.md|[^/]+\.mdc)$/;
const RULE_DIR = /^\.[\w-]+\/(rules|instructions|steering|guidelines)\//;
const instructionFiles = own.filter((f) => (INSTRUCTION.test(f) || RULE_DIR.test(f)) && !AGENT_PKG.test(f));
const isRootLevel = (f) => !f.includes('/') || f.startsWith('.');
const pathExists = (c) => fileSet.has(c) || dirSet.has(c) || existsSync(join(root, c)) || files.some((f) => f.endsWith(`/${c}`)) || [...dirSet].some((d) => d.endsWith(`/${c}`));
function instructionFacts(f) {
  const text = read(f) ?? '';
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop(); // same count as `wc -l` for a file ending in a newline
  const base = dirname(f) === '.' ? '' : dirname(f);
  const refs = [...new Set([
    ...[...text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)].map((m) => m[1]),
    ...[...text.matchAll(/`((?:\.{0,2}\/)?[\w@.-]+(?:\/[\w@.\-[\]]+)+\/?)`/g)].map((m) => m[1]),
  ])].filter((r) => !/^(https?:|mailto:|#|~|\$|\/(?:Users|home|var|etc|tmp)\b)/.test(r) && !/[*{}<>]/.test(r) && !r.startsWith('@'));
  const broken = refs.filter((r) => { const c = r.replace(/\/$/, '').replace(/^\.?\//, ''); return ![posix.normalize(posix.join(base, c)), c].some(pathExists); });
  return {
    file: f, lines: lines.length, tokensEst: est(text.length), longestLine: Math.max(0, ...lines.map((l) => l.length)),
    imports: lines.filter((l) => /^@\S+$/.test(l.trim())).map((l) => l.trim().slice(1)),
    importsInBackticks: lines.filter((l) => /^`@[^`]+`$/.test(l.trim())).map((l) => l.trim()),
    // Inline code that looks like a shell command: the model checks each one exists.
    quotedCommands: [...new Set([...text.matchAll(/`([^`\n]{3,160})`/g)].map((m) => m[1].trim()).filter((c) => /^(\.\/)?[a-z][\w.-]*(\/[\w.-]+)*\s+\S/.test(c) && !/[,;]\s|\.\s/.test(c)))].slice(0, 60),
    referencedPaths: refs.length, brokenRefs: broken.slice(0, 40), brokenRefsCount: broken.length,
  };
}
const instructions = instructionFiles.filter(isRootLevel).map(instructionFacts);
// Human docs that often hold rules an agent must obey: AI-use policies, contribution and release rules.
// Read them before judging Intent or proposing any fix. The policy wins over any recommendation.
const projectDocs = own.filter((f) => f.split('/').length <= 2 && /(^|\/)(AI[_-]?(POLICY|USAGE|GUIDELINES)?|LLM|CONTRIBUTING|CONTRIBUTORS?[_-]GUIDE|RELEASE[\w-]*|RELEASING|SECURITY|GOVERNANCE|MAINTAINERS|DEVELOPMENT|HACKING)(\.\w+)?$/i.test(f))
  .map((f) => { const t = read(f) ?? ''; return { file: f, lines: lineCount(t), mentionsAI: /\b(AI|LLMs?|ChatGPT|Copilot|Claude|generative|agents?)\b/.test(t) }; });
const nestedInstructions = instructionFiles.filter((f) => !isRootLevel(f)).map((f) => ({ file: f, lines: lineCount(read(f)) }));

const skillFiles = own.filter((f) => /^\.[\w-]+\/skills\/[^/]+\/SKILL\.md$/.test(f));
const skills = skillFiles.map((f) => {
  const fm = (read(f) ?? '').match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  const desc = (fm.match(/^description:\s*(?:[>|]-?)?\s*([\s\S]*?)(?=^\w[\w-]*:|(?![\s\S]))/m)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  return { file: f, name: fm.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? null, hasFrontmatter: Boolean(fm), descriptionChars: desc.length };
});
const byName = {};
for (const s of skills) (byName[s.name ?? s.file.split('/').at(-2)] ??= []).push(s.file);
const unscopedRules = own.filter((f) => /^\.claude\/rules\/.+\.md$/.test(f) && !/^---[\s\S]*?\npaths:/m.test(read(f) ?? ''));
const tok = (f) => instructions.find((i) => i.file === f)?.tokensEst ?? 0;
const claudeImports = (instructions.find((i) => i.file === 'CLAUDE.md')?.imports ?? []).reduce((a, p) => a + est((read(p.replace(/^\.\//, '')) ?? '').length), 0);
const skillTokens = skills.reduce((a, s) => a + est(s.descriptionChars + 40), 0);
const alwaysLoaded = {
  claudeCode: tok('CLAUDE.md') + claudeImports + unscopedRules.reduce((a, f) => a + est((read(f) ?? '').length), 0) + skillTokens,
  agentsMdReaders: tok('AGENTS.md'),
  breakdown: { claudeMd: tok('CLAUDE.md'), imports: claudeImports, unscopedClaudeRules: unscopedRules.length, skillDescriptions: skillTokens },
};

// ── Agent config: parsed, because "looks configured" and "is configured" differ ──
// Known Claude Code settings keys as of late 2026. Unknown is not proof of wrong: check the schema.
const CLAUDE_KEYS = new Set(['$schema', 'apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'cleanupPeriodDays', 'companyAnnouncements', 'env', 'attribution', 'includeCoAuthoredBy', 'includeGitInstructions', 'permissions', 'hooks', 'disableAllHooks', 'allowManagedHooksOnly', 'allowManagedPermissionRulesOnly', 'model', 'availableModels', 'statusLine', 'outputStyle', 'forceLoginMethod', 'forceLoginOrgUUID', 'enableAllProjectMcpServers', 'enabledMcpjsonServers', 'disabledMcpjsonServers', 'allowedMcpServers', 'deniedMcpServers', 'sandbox', 'enabledPlugins', 'extraKnownMarketplaces', 'strictKnownMarketplaces', 'alwaysThinkingEnabled', 'spinnerTipsEnabled', 'spinnerTipsOverride', 'spinnerVerbs', 'language', 'otelHeadersHelper', 'respectGitignore', 'fileSuggestion', 'plansDirectory', 'showTurnDuration', 'terminalProgressBarEnabled', 'autoUpdatesChannel', 'teammateMode', 'skipWebFetchPreflight', 'prefersReducedMotion', 'worktree', 'autoMemoryEnabled', 'claudeMdExcludes', 'effortLevel', 'fastMode', 'agent', 'subagentModel', 'skillsDirectories', 'pluginConfigs']);
const HOOK_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Notification', 'UserPromptSubmit', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact', 'SessionStart', 'SessionEnd', 'Setup', 'TeammateIdle', 'TaskCompleted', 'ConfigChange', 'WorktreeCreate', 'WorktreeRemove', 'InstructionsLoaded']);
// Rule-vs-enforcement gaps that are mechanical to find. Claude Code matches Bash(x:*) and Bash(x *) as a
// prefix of the command line, so a flag written later, an env prefix or a wrapper slips past it.
const ruleBody = (r) => r.match(/^(\w+)\((.*)\)$/);
function permissionGaps(p) {
  const deny = p.deny ?? []; const allow = p.allow ?? []; const gaps = [];
  for (const r of deny) {
    const m = ruleBody(r); if (!m) continue;
    const [, tool, body] = m;
    if (tool === 'Bash') {
      const prefix = body.replace(/(:\*|\s\*)$/, '').trim();
      const words = prefix.split(/\s+/);
      const flags = words.filter((w) => w.startsWith('-'));
      if (flags.length && words.indexOf(flags[0]) > 0) gaps.push({ rule: r, gap: `prefix match: "${words.filter((w) => !w.startsWith('-')).join(' ')} <args> ${flags.join(' ')}" (flag after the arguments) is not denied` });
    }
    if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
      const siblings = ['Edit', 'Write', 'MultiEdit'].filter((t) => t !== tool && !deny.includes(`${t}(${body})`));
      if (siblings.length) gaps.push({ rule: r, gap: `${siblings.join(', ')}(${body}) not denied: the same file can be changed with ${siblings.join('/')}, or through Bash (sed, tee, >)` });
    }
    if (tool === 'Read' && !deny.some((d) => /^Bash\((cat|head|tail|less|grep)/.test(d))) gaps.push({ rule: r, gap: `Read(${body}) denied but Bash can still print it (cat, grep, head)` });
  }
  const contradictions = allow.filter((a) => deny.includes(a));
  const note = deny.some((r) => r.startsWith('Bash(')) ? 'Bash deny rules match the start of the command line. Claude Code\'s docs call argument-constraining rules fragile: options in another order, variables, wrappers (sh -c, xargs) or a script that runs the same command are not matched. Back critical denies with a PreToolUse hook or a server-side barrier (branch protection, publish tokens only in CI).' : null;
  return { gaps, allowAlsoDenied: contradictions, note };
}
function claudeSettings(f) {
  const j = safeJson(read(f));
  if (!j || typeof j !== 'object') return { file: f, valid: false, note: 'invalid JSON: Claude Code ignores the whole file' };
  const p = j.permissions ?? {};
  const hooks = j.hooks && typeof j.hooks === 'object' ? j.hooks : {};
  const commands = Object.values(hooks).flat().flatMap((h) => (h?.hooks ?? []).map((x) => x?.command ?? x?.prompt ?? '')).filter(Boolean).map((c) => String(c).slice(0, 200));
  return {
    file: f, valid: true, unknownKeys: Object.keys(j).filter((k) => !CLAUDE_KEYS.has(k)),
    permissions: { allow: p.allow ?? [], deny: p.deny ?? [], ask: p.ask ?? [], defaultMode: p.defaultMode ?? null, ...permissionGaps(p) },
    hooks: { events: Object.keys(hooks), unknownEvents: Object.keys(hooks).filter((e) => !HOOK_EVENTS.has(e)), commands },
    sandbox: j.sandbox ?? null,
  };
}
const agentConfig = {
  claude: ['.claude/settings.json', '.claude/settings.local.json'].filter((f) => fileSet.has(f)).map(claudeSettings),
  claudeLocalSettingsTracked: inGit && tryGit(['ls-files', '.claude/settings.local.json']).trim() !== '',
  codex: fileSet.has('.codex/config.toml') ? (() => { const t = read('.codex/config.toml') ?? ''; return { approval_policy: t.match(/^\s*approval_policy\s*=\s*"([^"]+)"/m)?.[1] ?? null, sandbox_mode: t.match(/^\s*sandbox_mode\s*=\s*"([^"]+)"/m)?.[1] ?? null }; })() : null,
  mcp: ['.mcp.json', '.cursor/mcp.json', '.vscode/mcp.json', '.gemini/settings.json', '.claude/mcp.json', 'opencode.json'].filter((f) => fileSet.has(f)).map((f) => {
    const j = safeJson(read(f)) ?? {}; const servers = j.mcpServers ?? j.servers ?? j.mcp ?? {};
    return { file: f, servers: Object.entries(servers).map(([name, s]) => ({ name, command: s.command ? `${s.command} ${(s.args ?? []).join(' ')}`.slice(0, 120) : undefined, url: s.url, literalSecret: /"[A-Z_]*(TOKEN|KEY|SECRET|PASSWORD)[A-Z_]*"\s*:\s*"(?!\$\{|\$\(|<)[^"]{12,}"|[Bb]earer [A-Za-z0-9_.=-]{30,}/.test(JSON.stringify(s)) })) };
  }),
};

// Which agents this repo speaks to, and which of them its machine-enforced rules actually bind.
const AGENTS = {
  'Claude Code': [/^CLAUDE\.md$/, /^\.claude\//], Codex: [/^\.codex\//], 'AGENTS.md readers (Codex, Cursor, Copilot, OpenCode, Gemini…)': [/^AGENTS\.md$/],
  Cursor: [/^\.cursor\//, /^\.cursorrules$/], 'Gemini CLI': [/^GEMINI\.md$/, /^\.gemini\//], 'GitHub Copilot': [/^\.github\/(copilot-instructions\.md|instructions\/|agents\/)/],
  OpenCode: [/^opencode\.jsonc?$/, /^\.opencode\//], Windsurf: [/^\.windsurf/], 'Cline / Roo': [/^\.clinerules/, /^\.roo\//], Aider: [/^\.aider/, /^CONVENTIONS\.md$/],
};
agentConfig.agentsAddressed = Object.entries(AGENTS).filter(([, pats]) => files.some((f) => pats.some((p) => p.test(f)))).map(([a]) => a);
agentConfig.enforcedFor = [
  ...(agentConfig.claude.some((c) => c.valid && ((c.permissions?.deny?.length ?? 0) + (c.hooks?.events?.length ?? 0)) > 0) ? ['Claude Code'] : []),
  ...(agentConfig.codex ? ['Codex'] : []), ...(fileSet.has('.cursor/hooks.json') ? ['Cursor'] : []), ...(files.some((f) => /^opencode\.jsonc?$/.test(f) && /"permission"/.test(read(f) ?? '')) ? ['OpenCode'] : []),
];

// Commands the briefs quote that no allow rule covers: the agent is asked about the very loop it is told to run.
const allowRules = agentConfig.claude.flatMap((c) => c.permissions?.allow ?? []);
if (allowRules.length) {
  const allowed = (cmd) => allowRules.some((r) => { const m = ruleBody(r); if (!m || m[1] !== 'Bash') return false; const b = m[2].replace(/(:\*|\s\*)$/, ''); return m[2].endsWith('*') ? cmd.startsWith(b) : cmd === b; });
  agentConfig.quotedCommandsNotAllowed = [...new Set(instructions.flatMap((i) => i.quotedCommands))].filter((c) => !allowed(c)).slice(0, 30);
}

// ── Secrets: file, line and provider. Never the value. ──
const SECRETS = [
  ['AWS', String.raw`(AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}`, false], ['GitHub', String.raw`(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,}`, false],
  ['GitLab', String.raw`glpat-[A-Za-z0-9_-]{20}`, false], ['Anthropic', String.raw`sk-ant-[A-Za-z0-9_-]{30,}`, false], ['OpenAI', String.raw`sk-(proj-)?[A-Za-z0-9_-]{32,}`, true],
  ['Google', String.raw`AIza[0-9A-Za-z_-]{35}`, false], ['Slack', String.raw`xox[abposr]-[A-Za-z0-9-]{10,}`, false], ['Stripe', String.raw`(sk|rk)_live_[0-9A-Za-z]{20,}`, false],
  ['npm', String.raw`npm_[A-Za-z0-9]{36}`, false], ['Private key', String.raw`-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY( BLOCK)?-----`, false],
];
const secretHits = [];
if (inGit) for (const [provider, pat, mixedCase] of SECRETS) {
  for (const line of tryGit(['grep', '-I', '-n', '-E', pat, '--', '.', ':!*.lock', ':!*lock.json', ':!*.sum']).split('\n').filter(Boolean).slice(0, 30)) {
    const m = line.match(/^(.*?):(\d+):(.*)$/); if (!m) continue;
    const token = m[3].match(new RegExp(`(?<![A-Za-z0-9_/.-])(?:${pat})`))?.[0];
    if (!token || /example|placeholder|dummy|fake|xxxx|\$\{/i.test(m[3])) continue;
    // A real key mixes cases and digits; a URL slug ("task-…") does not.
    if (mixedCase && !(/\d/.test(token) && /[A-Z]/.test(token) && /[a-z]/.test(token))) continue;
    secretHits.push({ file: m[1], line: Number(m[2]), provider });
  }
}
const SECRET_FILE = /(^|\/)(\.env(\.(?!example|sample|template|dist|defaults)[\w.-]+)?|[^/]+\.(pem|p12|pfx|key|keystore|jks)|id_(rsa|ed25519|ecdsa)|credentials\.json|service-account[^/]*\.json)$/i;
const trackedSecretFiles = inGit ? tryGit(['ls-files']).split('\n').filter((f) => SECRET_FILE.test(f)) : [];
let envIgnored = null;
if (inGit) { try { git(['check-ignore', '-q', '--no-index', '.env']); envIgnored = true; } catch { envIgnored = false; } }

const facts = {
  schema: 2,
  repo: { name: basename(root), scan: inGit ? 'git: tracked + untracked, .gitignore respected' : 'directory walk (not a git work tree)', files: files.length,
    countsBasis: 'codeFiles/testLikeFiles exclude vendored and generated trees, agent skill packages and non-code extensions (md, json, yaml, images…). Quote this basis with any count.' },
  shape: { extensions, rootFiles, dotFolders, testFilesByName, sourceFilesByExt, codeFiles: own.filter((f) => codeLike(f) && !isTest(f) && !AGENT_PKG.test(f)).length, testLikeFiles: own.filter((f) => codeLike(f) && isTest(f)).length, testLikeSample: own.filter((f) => codeLike(f) && isTest(f)).slice(0, 15) },
  git: gitInfo,
  projectDocs,
  markers,
  ci: { workflows },
  instructions: { rootLevel: instructions, nested: nestedInstructions.slice(0, 60), nestedCount: nestedInstructions.length },
  context: { alwaysLoadedTokensEst: alwaysLoaded, skills: { count: skills.length, noFrontmatter: skills.filter((s) => !s.hasFrontmatter).map((s) => s.file), shortDescription: skills.filter((s) => s.descriptionChars < 60).map((s) => s.file), duplicates: Object.entries(byName).filter(([, v]) => v.length > 1) } },
  agentConfig,
  secrets: { hits: secretHits, trackedSecretFiles, dotEnvIgnored: envIgnored },
};
const out = JSON.stringify(facts, null, 2);
if (outFile) { writeFileSync(outFile, out); console.error(`Facts written to ${outFile} (${files.length} files)`); } else process.stdout.write(out);
