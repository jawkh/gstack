/**
 * Multi-model review voices — GitHub Copilot CLI only.
 *
 * Replaces the upstream Codex "second voice" with native GHCP multi-model dispatch via the
 * `task` tool's `model` parameter. Wired as an IN-PLACE registry intercept (decorator) in
 * scripts/resolvers/index.ts: for the copilot host, the codex/outside-voice placeholders render
 * `ghcpVoiceFor(key, ctx)` instead of `codex exec`, so the multi-model panel appears exactly
 * where the skill's step runs (preserving "Step N: Adversarial review", office-hours Phase 3.5,
 * etc.). Every upstream resolver body stays untouched — the only fork edit is the intercept loop.
 *
 * Copilot-gated and keyed by placeholder so each role (second opinion / adversarial / plan /
 * doc / design) gets framing that matches the step it replaces. Returns '' for any other host,
 * so claude/codex/etc. keep upstream's codex flow verbatim.
 */
import type { TemplateContext } from '../types';
import { REVIEW_VOICES, IMPLEMENTER_MODEL } from './voices';

interface VoiceRole {
  heading: (ctx: TemplateContext) => string;
  intro: string;
  framing: string;
}

/**
 * Role per intercepted placeholder. The keys ARE the set of registered codex/outside-voice
 * placeholders the intercept swaps for copilot (GHCP_VOICE_PLACEHOLDERS is derived from them),
 * so adding a role here is the single edit needed to cover a new codex placeholder.
 */
const VOICE_ROLES: Record<string, VoiceRole> = {
  CODEX_SECOND_OPINION: {
    heading: () => '## Independent second opinion (multi-model)',
    intro: 'Get an independent cold read of this change or plan from diverse models.',
    framing: 'Each voice reads fresh and surfaces where it disagrees with the implementer.',
  },
  ADVERSARIAL_STEP: {
    heading: ctx => `## Step ${ctx.skillName === 'ship' ? '11' : '5.7'}: Adversarial review (multi-model, always-on)`,
    intro: 'Review the diff for material failures, not by line count.',
    framing:
      'Ask for a defensive review of edge cases, race conditions, security boundaries, resource leaks, ' +
      'and silent data corruption. Report fixes and validation, not exploit instructions. ' +
      'Log one record per source, phase and attempt (each token is consumed once; do not overwrite the parent\'s REVIEW_START). ' +
      'Apply Fix-First handling at Step 5; do not edit during Step 4.8 and do not start an inner repair loop. ' +
      'The native pass is required for Step 5.8 completion.',
  },
  CODEX_PLAN_REVIEW: {
    heading: () => '## Outside voice: independent plan review (multi-model)',
    intro: 'An independent critique of the plan from diverse models.',
    framing: 'Hunt for gaps, wrong assumptions, and missing acceptance criteria.',
  },
  CODEX_DOC_REVIEW: {
    heading: () => '## Outside voice: independent docs review (multi-model)',
    intro: 'An independent review of the docs from diverse models.',
    framing: 'Check accuracy, completeness, and whether the examples actually run.',
  },
  DESIGN_OUTSIDE_VOICES: {
    heading: () => '## Outside design voices (multi-model)',
    intro: 'Independent design perspectives from diverse models.',
    framing: 'Each proposes a visual thesis + interaction direction; contrast them against the implementer.',
  },
};

/** The registered placeholders the copilot intercept swaps for native multi-model voices. */
export const GHCP_VOICE_PLACEHOLDERS = Object.keys(VOICE_ROLES);

export function copilotOutsideReview(kind?: 'review' | 'structured' | 'spec' | 'design-direction'): string {
  const requiredOutput = kind === 'spec'
    ? 'Return exactly two nonempty lines: `SCORE: N` (an integer 0-10) and `AMBIGUITIES: ...` (or `NONE`). Give the reviewer only the exact redaction-approved spec.'
    : kind === 'design-direction'
      ? 'Return a design proposal ending with `Recommendation: <direction> because <reason>`.'
      : 'Return findings with severity and a recommendation. End with `VERDICT: CLEAN` or `VERDICT: FINDINGS`.';
  return `Use Copilot's built-in read-only \`rubber-duck\` via \`task\` for the approved scope and already-prepared prompt; do not run another CLI. Honor the caller's skip and consent gates. Use the runtime-selected independent model for one review. For a user-authorized multi-model panel, use only supported independent model families and keep the same brief.

${requiredOutput} Empty, refused, missing, or invalid output is unavailable coverage, not a pass. Report the actual model if known and never treat the maker's own analysis as the independent result.`;
}

export const GHCP_OUTSIDE_INTERCEPTS: Record<string, (ctx: TemplateContext, args?: string[]) => string> = {
  OUTSIDE_PREFLIGHT: () =>
    'No outside CLI is used on GitHub Copilot. Honor `--no-outside`, `GSTACK_NO_VOICE`, `GSTACK_OFFLINE`, and disabled or unreadable review settings. Otherwise use the independent Copilot review below only when authorized; retain the required native pass without duplicating it.',
  OUTSIDE_INVOCATION: (_ctx, args) => copilotOutsideReview(args?.[0] === 'spec' ? 'spec' : 'review'),
  OUTSIDE_PROVENANCE: (ctx, args) =>
    `Record the independent Copilot result for ${args?.[0] ?? ctx.skillName} as completed, unavailable, disabled, or skipped. Preserve the actual model and family when reported; never invent them. The maker's own result is not independent coverage.`,
  OUTSIDE_VOICE_ROUTING: () =>
    'For a generic second opinion on Copilot, use the built-in `/rubber-duck` critic via `task` (replacing external `codex` and `claude-code` CLI wrappers). Honor explicit model or provider requests without substituting another provider.',
  REVIEW_INLINE_OUTSIDE_PREFLIGHT: () =>
    'read `sections/edge-case-audit.md` only if an independent Copilot review is authorized',
};

function adversarialPersistenceBlock(ctx: TemplateContext): string {
  const isShip = ctx.skillName === 'ship';
  const skillId = isShip ? 'adversarial-review' : 'edge-case-audit';
  const phase = isShip ? 'adversarial' : 'edge-case';
  return `

### Native pass token + result persistence (required for ${isShip ? 'Step 11.5 receipt' : 'Step 5.8 completion'})

Before dispatching the native ${isShip ? 'adversarial subagent (on `DISPATCH: adversarial-native`)' : 'edge-case audit pass'} or an independent reviewer pass, mint a fresh token per attempt (never overwrite the parent's \`REVIEW_START\`):

\`\`\`bash
~/.claude/skills/gstack/bin/gstack-review-log --start ${skillId}
\`\`\`

After each started attempt finishes (or is confirmed stopped), persist one record per source, phase and attempt, consuming \`--finish PASS_START\` once (omit \`--finish PASS_START\` and set \`completed:false, converged:false\` if never started):

\`\`\`bash
~/.claude/skills/gstack/bin/gstack-review-log '{"skill":"${skillId}",${isShip ? '"via":"ship",' : ''}"timestamp":"'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'","status":"STATUS","source":"SOURCE","host":"copilot","outside_provider":"host-subagent","outside_status":"OUTSIDE_STATUS","phase":"${phase}","tier":"always","gate":"informational","commit":"'"$(git rev-parse --short HEAD)"'","completed":COMPLETED,"converged":CONVERGED${isShip ? ',"findings":FINDINGS' : ''}}' --finish PASS_START
\`\`\`
Use \`"source":"in-host"\` for the required native pass (Step 11.5 requires this completed record when dispatched; outside output cannot replace it).`;
}

/**
 * Render the native multi-model voice block for a given placeholder, copilot-only.
 * Called by the registry intercept in index.ts; returns '' for non-copilot or unknown keys.
 */
export function ghcpVoiceFor(key: string, ctx: TemplateContext): string {
  if (ctx.host !== 'copilot') return '';
  const role = VOICE_ROLES[key];
  if (!role) return '';

  const rosterRows = REVIEW_VOICES.map(v => `| \`${v.model}\` | \`${v.effort}\` | ${v.role} |`).join('\n');
  const dispatch = REVIEW_VOICES.map(
    v => `\`task(model="${v.model}", reasoning_effort="${v.effort}", ...)\``,
  ).join(' and ');

  return `${role.heading(ctx)}

${role.intro} ${role.framing}

${copilotOutsideReview()}

Only for an explicitly authorized panel: use a different family from the actual implementer.
The legacy defaults below were paired with \`${IMPLEMENTER_MODEL}\`; use them only if the runtime
offers them and they still provide independence. Otherwise use the user's approved model routing.

| Optional reviewer model | Effort | Why this voice |
|---|---|---|
${rosterRows}

If both routes above are available and authorized: ${dispatch}. Give each the same prompt and
scope, then consolidate. An unavailable role does not count as completed coverage.${key === 'ADVERSARIAL_STEP' ? adversarialPersistenceBlock(ctx) : ''}`;
}
