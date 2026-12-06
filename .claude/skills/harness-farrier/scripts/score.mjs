#!/usr/bin/env node
// harness-farrier scorer: turns rubric verdicts into the score, the level, a plain-language summary and a roadmap.
// Usage: node score.mjs verdicts.json [--md]
// Weights, severities, caps and the roadmap projection live here, so the same verdicts always give the same report.
//
// Input (verdicts.json):
// {
//   "repo": "name",
//   "checks": [ { "id": "permissions.policy", "status": "pass|warn|fail|na|info", "evidence": ["file:line …"],
//                 "fix": "concrete change", "plain": "one plain sentence: what is wrong and why it matters",
//                 "security": false } ],                         // all 35 ids, required
//   "strengths": ["plain sentence with evidence"],               // 2–4, optional
//   "roadmap":   [ { "title": "Add an AGENTS.md", "how": "what to write or run", "checks": ["intent.brief", …] } ],
//                                                                // optional: steps that fix several checks at once
//   "skills": { "create": [ { "name", "why", "from" } ],
//               "find":   [ { "need", "query", "results": [ { "source", "skillId", "installs" } ] } ] }   // optional
// }

import { readFileSync } from 'node:fs';

const INDICES = [
  { id: 'intent', name: 'Intent', weight: 16 },
  { id: 'context', name: 'Context', weight: 12 },
  { id: 'permissions', name: 'Permissions', weight: 16 },
  { id: 'loop', name: 'Loop', weight: 16 },
  { id: 'parallel', name: 'Parallel', weight: 8 },
  { id: 'verification', name: 'Verification', weight: 18 },
  { id: 'delivery', name: 'Delivery', weight: 14 },
];

// id: [weight inside its index, severity when it fails]
const CHECKS = {
  'intent.brief': [4, 'critical'], 'intent.single-source': [2, 'medium'], 'intent.commands': [3, 'high'], 'intent.boundaries': [3, 'high'], 'intent.map': [3, 'medium'],
  'context.budget': [3, 'medium'], 'context.links': [3, 'medium'], 'context.freshness': [2, 'medium'], 'context.skills': [2, 'low'], 'context.noise': [2, 'low'],
  'permissions.valid-config': [4, 'high'], 'permissions.policy': [4, 'high'], 'permissions.hooks': [3, 'medium'], 'permissions.sandbox': [2, 'medium'], 'permissions.secrets': [4, 'high'], 'permissions.mcp': [2, 'medium'],
  'loop.verify': [5, 'critical'], 'loop.runnable': [3, 'high'], 'loop.types': [3, 'medium'], 'loop.lint': [3, 'medium'], 'loop.reproducible': [2, 'medium'],
  'parallel.isolation': [3, 'medium'], 'parallel.state': [2, 'low'], 'parallel.boundaries': [2, 'low'], 'parallel.subagents': [1, 'low'],
  'verification.tests': [6, 'critical'], 'verification.e2e': [3, 'medium'], 'verification.quality': [3, 'high'], 'verification.oracle': [4, 'high'], 'verification.review': [2, 'low'],
  'delivery.ci': [6, 'critical'], 'delivery.deploy': [3, 'high'], 'delivery.pr-template': [1, 'low'], 'delivery.dependencies': [2, 'low'], 'delivery.observability': [2, 'medium'],
};
const LEVELS = [
  { n: 0, name: 'By hand', means: 'Agents are not part of the work yet.', min: 0 },
  { n: 1, name: 'Autocomplete', means: 'Agents can suggest lines; a person does the rest.', min: 25 },
  { n: 2, name: 'Pairing', means: 'An agent can work next to you, with you watching each step.', min: 45 },
  { n: 3, name: 'You review every diff', means: 'An agent can make changes on its own; you review each one before it lands.', min: 63 },
  { n: 4, name: 'You hand off whole tasks', means: 'You can hand an agent a whole task and check the result, not each step.', min: 78 },
  { n: 5, name: 'Factory', means: 'Several agents can work unattended; the checks catch what goes wrong.', min: 90 },
];
const SEV = { critical: 0, high: 1, medium: 2, low: 3 };

const [, , inFile, ...flags] = process.argv;
if (!inFile) { console.error('Usage: node score.mjs verdicts.json [--md]'); process.exit(2); }
const input = JSON.parse(readFileSync(inFile, 'utf8'));
const errors = [];
const checks = (input.checks ?? []).map((c) => {
  const def = CHECKS[c.id];
  if (!def) { errors.push(`unknown id: ${c.id}`); return null; }
  if (!['pass', 'warn', 'fail', 'na', 'info'].includes(c.status)) errors.push(`${c.id}: invalid status "${c.status}"`);
  return { ...c, index: c.id.split('.')[0], weight: def[0], severity: def[1], evidence: c.evidence ?? [] };
}).filter(Boolean);
const missing = Object.keys(CHECKS).filter((id) => !checks.some((c) => c.id === id));
if (missing.length) errors.push(`missing verdicts: ${missing.join(', ')}`);
for (const step of input.roadmap ?? []) for (const id of step.checks ?? []) if (!CHECKS[id]) errors.push(`roadmap step "${step.title}": unknown id ${id}`);
if (errors.length) { console.error(`Incomplete verdicts:\n- ${errors.join('\n- ')}`); process.exit(1); }
const noPlain = checks.filter((c) => ['fail', 'warn'].includes(c.status) && !c.plain).map((c) => c.id);
if (noPlain.length) console.error(`Note: no "plain" sentence for ${noPlain.join(', ')}; the summary falls back to the fix.`);

const isSecurity = (c) => c.status === 'fail' && c.security === true;

// The whole score as a pure function of the statuses, so a roadmap step can be replayed exactly.
function evaluate(statusOf) {
  const st = (id) => statusOf(checks.find((c) => c.id === id));
  const live = checks.map((c) => ({ ...c, status: statusOf(c) }));
  const indices = INDICES.map((ix) => {
    const cs = live.filter((c) => c.index === ix.id && ['pass', 'warn', 'fail'].includes(c.status));
    const possible = cs.reduce((a, c) => a + c.weight, 0);
    const earned = cs.reduce((a, c) => a + (c.status === 'pass' ? c.weight : c.status === 'warn' ? c.weight / 2 : 0), 0);
    let score = possible ? Math.round((earned / possible) * 100) : null;
    // Context measures the cost and truth of what the agent is told. With nothing told, it cannot be healthy.
    let capped = null;
    if (ix.id === 'context' && st('intent.brief') === 'fail' && score !== null && score > 50) { capped = score; score = 50; }
    return { ...ix, possible, score, capped };
  });
  const scored = indices.filter((i) => i.score !== null);
  const totalW = scored.reduce((a, i) => a + i.weight, 0);
  const base = totalW ? Math.round(scored.reduce((a, i) => a + i.score * i.weight, 0) / totalW) : 0;
  // Penalty: −5 per failed critical foundation, −15 per security blocker; at most −20.
  const penalized = live.filter((c) => c.status === 'fail' && (c.severity === 'critical' || c.security === true));
  const rawPenalty = penalized.reduce((a, c) => a + (isSecurity(c) ? 15 : 5), 0);
  const penalty = Math.min(20, rawPenalty);
  const overall = Math.max(0, base - penalty);
  // Caps: a score alone cannot buy a level the weakest link does not support.
  const ixScore = (id) => indices.find((i) => i.id === id)?.score ?? 100;
  const capsFor = (level) => {
    const caps = [];
    if (level >= 2 && st('intent.brief') === 'fail' && st('loop.verify') === 'fail') caps.push({ to: 1, by: ['intent.brief', 'loop.verify'], why: 'Neither instructions for the agent nor a way to check its work.' });
    if (level >= 3) {
      const by = ['intent.brief', 'verification.tests', 'delivery.ci'].filter((id) => st(id) === 'fail');
      const sec = live.filter(isSecurity).map((c) => c.id);
      if (by.length || sec.length) caps.push({ to: 2, by: [...by, ...sec], why: 'Letting an agent change code on its own needs a brief, tests and CI, and no security blocker.' });
    }
    if (level >= 4) {
      const by = [];
      if (ixScore('intent') < 60) by.push('Intent < 60');
      if (ixScore('permissions') < 60) by.push('Permissions < 60');
      if (ixScore('context') < 50) by.push('Context < 50');
      if (ixScore('loop') < 70) by.push('Loop < 70');
      if (ixScore('verification') < 70) by.push('Verification < 70');
      if (st('delivery.ci') !== 'pass') by.push('delivery.ci');
      if (st('permissions.policy') === 'fail') by.push('permissions.policy');
      if (st('verification.quality') === 'fail') by.push('verification.quality');
      if (by.length) caps.push({ to: 3, by, why: 'Handing off whole tasks needs clear rules, a permission policy, strong verification and CI on every PR.' });
    }
    if (level >= 5) {
      const by = [];
      if (st('verification.oracle') !== 'pass') by.push('verification.oracle');
      if (ixScore('parallel') < 70) by.push('Parallel < 70');
      if (ixScore('delivery') < 80) by.push('Delivery < 80');
      if (ixScore('permissions') < 75) by.push('Permissions < 75');
      if (ixScore('verification') < 85) by.push('Verification < 85');
      if (by.length) caps.push({ to: 4, by, why: 'Unattended agents need tests they cannot touch, isolation from each other and a hardened delivery path.' });
    }
    return caps;
  };
  const rawLevel = [...LEVELS].reverse().find((l) => overall >= l.min).n;
  const caps = capsFor(rawLevel);
  const level = Math.min(rawLevel, ...caps.map((c) => c.to));
  const next = LEVELS[level + 1];
  const nextGates = next ? capsFor(next.n).filter((c) => c.to < next.n).flatMap((c) => c.by) : [];
  return { indices, totalW, base, penalty, rawPenalty, penalized, overall, rawLevel, caps, level, next, nextGates };
}

const now = evaluate((c) => c.status);
const { indices, totalW, penalty, rawPenalty, penalized, overall, level, next, nextGates } = now;

// Impact: points the overall score gains if this check alone turns to pass.
for (const c of checks) {
  if (c.status !== 'fail' && c.status !== 'warn') continue;
  const ix = indices.find((i) => i.id === c.index);
  const missingW = c.status === 'fail' ? c.weight : c.weight / 2;
  let impact = ix.possible ? (missingW / ix.possible) * 100 * (ix.weight / totalW) : 0;
  if (penalized.some((p) => p.id === c.id)) impact += penalty - Math.min(20, rawPenalty - (isSecurity(c) ? 15 : 5));
  c.impact = Math.round(impact * 10) / 10;
  c.unblocks = nextGates.some((g) => g === c.id || g.startsWith(`${ix.name} `));
}
// Order: security, failed criticals, next-level gates, then severity (a warning counts one step lower), then points.
const effSev = (c) => SEV[c.severity] + (c.status === 'warn' ? 1 : 0);
const rank = (c) => (isSecurity(c) ? 0 : c.status === 'fail' && c.severity === 'critical' ? 1 : c.unblocks ? 2 : 3);
const priorities = checks.filter((c) => c.status === 'fail' || c.status === 'warn')
  .sort((a, b) => rank(a) - rank(b) || effSev(a) - effSev(b) || b.impact - a.impact || (a.status === 'fail' ? -1 : 1));

// Urgency for the plain summary: 🔴 blocks safe agent work now, 🟠 fix soon, 🟡 worth doing.
const urgency = (c) => {
  if (isSecurity(c) || (c.status === 'fail' && c.severity === 'critical')) return 'red';
  if ((c.status === 'fail' && c.severity === 'high') || (c.status === 'warn' && c.severity === 'critical')) return 'orange';
  return 'yellow';
};

// Roadmap: the given steps, or one step per priority. Each step is replayed on top of the previous ones.
const steps = (input.roadmap?.length ? input.roadmap : priorities.map((c) => ({ title: c.fix ?? c.id, checks: [c.id] })))
  .map((s) => ({ ...s, checks: (s.checks ?? []).filter((id) => ['fail', 'warn'].includes(checks.find((c) => c.id === id)?.status)) }))
  .filter((s) => s.checks.length);
const covered = new Set(steps.flatMap((s) => s.checks));
const leftOut = priorities.filter((c) => !covered.has(c.id));
const fixed = new Set();
const roadmap = steps.map((s, i) => {
  s.checks.forEach((id) => fixed.add(id));
  const after = evaluate((c) => (fixed.has(c.id) ? 'pass' : c.status));
  return { step: i + 1, title: s.title, how: s.how ?? null, checks: s.checks, scoreAfter: after.overall, levelAfter: after.level, levelNameAfter: LEVELS[after.level].name };
});

const result = {
  repo: input.repo ?? null, overall, base: now.base, penalty, penalizedBy: penalized.map((c) => c.id),
  level, levelName: LEVELS[level].name, levelMeans: LEVELS[level].means, rawLevel: now.rawLevel, caps: now.caps,
  next: next ? { level: next.n, name: next.name, scoreNeeded: next.min, pointsMissing: Math.max(0, next.min - overall), gates: nextGates } : null,
  indices: indices.map(({ id, name, weight, score, capped }) => ({ id, name, weight, score, capped })),
  summary: {
    red: priorities.filter((c) => urgency(c) === 'red').map((c) => ({ id: c.id, text: c.plain ?? c.fix })),
    orange: priorities.filter((c) => urgency(c) === 'orange').map((c) => ({ id: c.id, text: c.plain ?? c.fix })),
    yellow: priorities.filter((c) => urgency(c) === 'yellow').map((c) => ({ id: c.id, text: c.plain ?? c.fix })),
    green: input.strengths ?? [],
  },
  roadmap, roadmapLeftOut: leftOut.map((c) => c.id),
  skills: input.skills ?? null,
  priorities: priorities.map((c) => ({ id: c.id, status: c.status, severity: c.severity, impact: c.impact, unblocks: c.unblocks, evidence: c.evidence, fix: c.fix })),
  checks: checks.map(({ id, status, severity, weight, evidence, fix, impact }) => ({ id, status, severity, weight, impact, evidence, fix })),
};
if (!flags.includes('--md')) { process.stdout.write(JSON.stringify(result, null, 2)); process.exit(0); }

// ── Markdown, in English. The skill translates headings and sentences into the user's language. ──
const bar = (s) => (s === null ? '  n/a' : `${'█'.repeat(Math.round(s / 5))}${'░'.repeat(20 - Math.round(s / 5))} ${String(s).padStart(3)}`);
const icon = { pass: '✔', warn: '▲', fail: '✘', na: '–', info: 'ℹ' };
const L = [];
L.push(`# Harness of ${result.repo ?? 'this repository'}: ${overall}/100 · Level ${level} (${LEVELS[level].name})`, '');
L.push(`> ${LEVELS[level].means}`, '');
L.push('```', ...result.indices.map((i) => `${i.name.padEnd(13)} ${bar(i.score)}`), '```', '');
L.push(penalty ? `${now.base} from the indices − ${penalty} for critical failures (${result.penalizedBy.join(', ')}).` : 'No critical-failure penalty.');
for (const i of indices.filter((x) => x.capped !== null)) L.push(`${i.name} is capped at 50 (its checks alone give ${i.capped}): with no brief, nothing the agent is told can be cheap or current.`);
if (now.caps.some((c) => c.to < now.rawLevel)) L.push(`The score alone would be Level ${now.rawLevel}; held back by: ${now.caps.filter((c) => c.to < now.rawLevel).map((c) => `${c.why} (${c.by.join(', ')})`).join(' ')}`);
L.push('');

L.push('## In short', '');
const bullets = (emoji, label, items) => { if (!items.length) return; L.push(`**${emoji} ${label}**`, ''); for (const x of items) L.push(`- ${typeof x === 'string' ? x : `${x.text} \`${x.id}\``}`); L.push(''); };
bullets('🔴', 'Fix now', result.summary.red);
bullets('🟠', 'Fix soon', result.summary.orange);
bullets('🟡', 'Worth doing', result.summary.yellow);
bullets('🟢', 'Already good', result.summary.green);

L.push('## Roadmap', '');
if (!roadmap.length) L.push('Nothing to fix.');
for (const s of roadmap) {
  const prev = s.step === 1 ? overall : roadmap[s.step - 2].scoreAfter;
  const prevLevel = s.step === 1 ? level : roadmap[s.step - 2].levelAfter;
  L.push(`${s.step}. **${s.title}** → ${s.scoreAfter}/100 (+${s.scoreAfter - prev})${s.levelAfter > prevLevel ? ` · reaches Level ${s.levelAfter} (${s.levelNameAfter})` : ''}`);
  if (s.how) L.push(`   ${s.how}`);
}
if (leftOut.length) L.push('', `Not in the roadmap yet: ${leftOut.map((c) => `\`${c.id}\``).join(', ')}.`);
L.push('');

if (result.skills && (result.skills.create?.length || result.skills.find?.length)) {
  L.push('## Skills', '');
  if (result.skills.create?.length) {
    L.push('**Create**', '');
    for (const s of result.skills.create) L.push(`- \`${s.name}\`: ${s.why}${s.from ? ` (from ${s.from})` : ''}`);
    L.push('');
  }
  if (result.skills.find?.length) {
    L.push('**Find on skills.sh** (read a skill before you install it)', '');
    for (const f of result.skills.find) {
      L.push(`- ${f.need} · search \`${f.query}\``);
      for (const r of (f.results ?? []).slice(0, 3)) L.push(`  - \`npx skills add https://github.com/${r.source} --skill ${r.skillId}\`${r.installs != null ? ` (${r.installs} installs)` : ''}`);
    }
    L.push('');
  }
}

L.push('## Details', '');
priorities.forEach((c, k) => {
  L.push(`${k + 1}. **${c.id}** ${icon[c.status]} ${c.severity} · +${c.impact} pts${c.unblocks ? ' · unblocks the next level' : ''}`);
  for (const e of c.evidence.slice(0, 3)) L.push(`   - ${e}`);
  if (c.fix) L.push(`   - **Fix:** ${c.fix}`);
});
if (result.next) L.push('', `Next level: ${result.next.level} (${result.next.name}) needs ${result.next.scoreNeeded} (${result.next.pointsMissing} to go)${result.next.gates.length ? ` and clearing: ${result.next.gates.join(', ')}` : ''}.`);
L.push('', '## All checks', '');
for (const ix of indices) {
  L.push(`### ${ix.name}: ${ix.score ?? 'n/a'}`, '');
  for (const c of checks.filter((x) => x.index === ix.id)) L.push(`- ${icon[c.status]} \`${c.id}\`${c.impact ? ` (+${c.impact})` : ''}: ${c.evidence[0] ?? ''}`);
  L.push('');
}
process.stdout.write(L.join('\n'));
