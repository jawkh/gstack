// Fork-owned contract test (GHCP): native multi-model review voices replace the codex "second
// voice" on the copilot host via an IN-PLACE resolver-registry intercept (scripts/resolvers/
// index.ts). Fenced in a fork-only file so it never conflicts with upstream. See ghcp/.
import { describe, test, expect } from 'bun:test';
import { RESOLVERS } from '../scripts/resolvers/index';

describe('GHCP multi-model review voices (registry intercept)', () => {
  const { ghcpVoiceFor, GHCP_VOICE_PLACEHOLDERS } = require('../scripts/resolvers/ghcp/multimodel-voices');
  const { REVIEW_VOICES, IMPLEMENTER_MODEL } = require('../scripts/resolvers/ghcp/voices');
  const { HOST_PATHS } = require('../scripts/resolvers/types');

  const ctxFor = (host: string, skillName: string) => ({
    skillName,
    tmplPath: `${skillName}/SKILL.md.tmpl`,
    host,
    paths: HOST_PATHS[host],
  });
  // Render a placeholder through the live registry (proves the intercept is wired).
  // Upstream v1.75.0.0 dropped the gated-entry form, so every entry is a bare function.
  const render = (key: string, ctx: any) => RESOLVERS[key](ctx);

  test('voice roster SoT: diverse non-Claude frontier families, efforts within model ceilings', () => {
    const families = REVIEW_VOICES.map((v: any) => v.family);
    expect(families).toContain('codex');
    expect(families).toContain('gemini');
    expect(REVIEW_VOICES.map((v: any) => v.model)).not.toContain(IMPLEMENTER_MODEL);
    expect(REVIEW_VOICES.find((v: any) => v.model === 'gpt-5.3-codex').effort).toBe('xhigh');
    expect(REVIEW_VOICES.find((v: any) => v.model === 'gemini-3.1-pro-preview').effort).toBe('high');
  });

  test('ghcpVoiceFor renders multi-model dispatch for every placeholder on copilot, never codex', () => {
    for (const key of GHCP_VOICE_PLACEHOLDERS) {
      const out = ghcpVoiceFor(key, ctxFor('copilot', 'review'));
      expect(out).toContain('gpt-5.3-codex');
      expect(out).toContain('gemini-3.1-pro-preview');
      expect(out).not.toContain('codex exec');
      expect(out.length).toBeGreaterThan(50);
    }
  });

  test('ADVERSARIAL_STEP preserves the in-place step heading (review 5.7 vs ship 11)', () => {
    expect(ghcpVoiceFor('ADVERSARIAL_STEP', ctxFor('copilot', 'review'))).toContain('Step 5.7');
    expect(ghcpVoiceFor('ADVERSARIAL_STEP', ctxFor('copilot', 'ship'))).toContain('Step 11');
  });

  test('ADVERSARIAL_STEP preserves native PASS_START token and gstack-review-log persistence for ship and review', () => {
    const shipOut = RESOLVERS.ADVERSARIAL_STEP(ctxFor('copilot', 'ship'));
    expect(shipOut).toContain('gstack-review-log --start adversarial-review');
    expect(shipOut).toContain('"skill":"adversarial-review","via":"ship"');
    expect(shipOut).toContain('--finish PASS_START');

    const revOut = RESOLVERS.ADVERSARIAL_STEP(ctxFor('copilot', 'review'));
    expect(revOut).toContain('gstack-review-log --start edge-case-audit');
    expect(revOut).toContain('"skill":"edge-case-audit"');
    expect(revOut).toContain('--finish PASS_START');
  });

  test('ghcpVoiceFor returns empty for non-copilot host and unknown keys', () => {
    expect(ghcpVoiceFor('CODEX_SECOND_OPINION', ctxFor('claude', 'review'))).toBe('');
    expect(ghcpVoiceFor('NOT_A_PLACEHOLDER', ctxFor('copilot', 'review'))).toBe('');
  });

  test('GHCP_VOICE_PLACEHOLDERS covers the codex / outside-voice placeholders', () => {
    for (const k of ['CODEX_SECOND_OPINION', 'ADVERSARIAL_STEP', 'CODEX_PLAN_REVIEW', 'CODEX_DOC_REVIEW', 'DESIGN_OUTSIDE_VOICES']) {
      expect(GHCP_VOICE_PLACEHOLDERS).toContain(k);
    }
  });

  // The load-bearing test: the registry intercept is actually wired, AND other hosts are untouched.
  test('registry intercept WIRED: copilot renders multi-model in place; claude keeps upstream codex', () => {
    // office-hours uses {{CODEX_SECOND_OPINION}} — on copilot it must render the panel in place
    // (no blank Phase 3.5 gap), with zero codex.
    const cop = render('CODEX_SECOND_OPINION', ctxFor('copilot', 'office-hours'));
    expect(cop).toContain('gpt-5.3-codex');
    expect(cop).not.toContain('codex exec');
    // claude path must be byte-for-byte the upstream codex flow (no regression, no multi-model leak)
    const cla = render('ADVERSARIAL_STEP', ctxFor('claude', 'review'));
    expect(cla).toContain('gstack-outside-voice');
    expect(cla).not.toContain('gpt-5.3-codex');
  });

  test('Autoplan and Spec outside-review sections dispatch inside Copilot without a CLI subprocess', () => {
    for (const skill of ['autoplan', 'spec']) {
      const out = RESOLVERS.OUTSIDE_INVOCATION(ctxFor('copilot', skill), [skill]);
      expect(out).toContain('`task`');
      expect(out).not.toMatch(/codex exec|gstack-codex-probe|gstack-outside-voice/);
    }
  });
});

describe('GHCP copilot adapter (codex-CLI bash → multi-model panel)', () => {
  const { transform } = require('../scripts/host-adapters/copilot-adapter');
  const copilot = require('../hosts/copilot').default;

  test('replaces a fenced bash block that drives codex with the native panel', () => {
    const input = 'before\n```bash\nTMP=$(mktemp)\ncodex exec "review this" -s read-only\n```\nafter';
    const out = transform(input, copilot);
    expect(out).not.toContain('codex exec');
    expect(out).toContain('`rubber-duck` via `task`');
    expect(out).toContain('before');
    expect(out).toContain('after');
  });

  test('also catches the command -v codex probe block', () => {
    const input = '```bash\ncommand -v codex >/dev/null 2>&1 && echo ok\n```';
    const out = transform(input, copilot);
    expect(out).not.toContain('command -v codex');
    expect(out).toContain('`rubber-duck` via `task`');
  });

  test('leaves non-codex bash blocks untouched (byte-identical)', () => {
    const input = '```bash\necho "hello"\nls -la\n```';
    expect(transform(input, copilot)).toBe(input);
  });

  test('keeps upstream Codex PROSE verbatim — structural-only, no prose rewrites (mergeability)', () => {
    // The adapter must touch ONLY codex-CLI bash blocks. Upstream "Codex" wording stays put
    // because Codex is a real voice here (gpt-5.3-codex); this guards against re-introducing
    // brittle prose rewrites that would silently break on upstream rewording.
    const input = '- CEO Voices: Codex [summary], Claude subagent [summary]\nPresent under the CODEX SAYS header.';
    expect(transform(input, copilot)).toBe(input);
  });

  test('preserves indentation of the replaced block', () => {
    const input = '  ```bash\n  _gstack_codex_timeout_wrapper 600 codex exec "x"\n  ```';
    const out = transform(input, copilot);
    expect(out).not.toContain('codex exec');
    expect(out.split('\n').every(l => l === '' || l.startsWith('  '))).toBe(true);
  });
});
