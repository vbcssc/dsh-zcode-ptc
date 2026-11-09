/**
 * zcode-ptc-lead — place the "every tool is reached from inside `run_code`"
 * rule BEFORE the persona, not after it.
 *
 * `text/persona-ptc.md` already carries that rule, and it is correct, but a
 * prompt section's position decides what a model reads first. The persona sits
 * at `SECTION_ORDERS.DEPLOYMENT_PERSONA_PREFIX` (0) and `tools:ptc-only` sits at
 * 800, so zcode's 140-line persona — which names `read`, `write`, and `edit`
 * directly 31 times — is read before any statement that those names cannot be
 * called directly. The rule therefore arrives as a correction to something the
 * model has already accepted, and the observed failure is the one the shipped
 * `collapseSection` JSDoc predicts: the model emits a native call for a tool the
 * prompt just described, gets `UNKNOWN_TOOL`, and treats the deployment as
 * inconsistent.
 *
 * Moving the rule in front of the persona makes it a frame the rest of the
 * prompt is read through. The body is short on purpose: it states the calling
 * convention and delegates the details to the sections that follow, so it cannot
 * drift out of sync with them.
 *
 * Why a plain section instead of the `system-prompt/assemble` waterfall that
 * `zcode-shell-hint` uses: that plugin has to REWRITE text another row
 * contributed, which only the waterfall allows (a same-layer re-registration
 * throws). This one only ADDS text, and `section()` is scope-aware on its own,
 * so the waterfall would cost a full assembly copy for no benefit.
 *
 * @module dsh-zcode-ptc/src/lead
 */

export const name = 'zcode-ptc-lead'

/** Section name; unique within the preset's layer. */
export const SECTION_NAME = 'zcode-ptc:lead'

/**
 * Placement: before the persona at 0 and after `HARNESS_IDENTITY` at -1000, so
 * the harness's own identity keeps the very first word.
 */
export const SECTION_ORDER = -500

/**
 * The lead text.
 *
 * Deliberately states the convention once and points at the SDK section for
 * signatures rather than restating any of it — a second copy is a second thing
 * to keep true.
 */
export const SECTION_TEXT = `In this mode you do not call tools directly. \`run_code\` is the only tool you can call, and every other tool is reached from inside the program you write for it: \`await tools.<name>(args)\`, with signatures in the SDK section below.

Read every mention of a tool anywhere in this prompt — \`read\`, \`write\`, \`edit\`, \`bash\`, \`subagent\`, \`todo_write\`, and the rest — as naming WHICH tool to use, never HOW to call it. A call emitted for any name other than \`run_code\` fails without reaching the tool.

Two things the SDK section settles, so do not guess them: which argument fields a tool takes, and what its call resolves to. A tool declared with a string output resolves to the string, not to a \`{ stdout, stderr }\` record. \`run_code\` itself takes \`code\` and \`description\`, both required; omitting either fails the call before your program starts.`

/**
 * Register the lead section for the mounting context's scope.
 *
 * The section renders only where PTC is the effective presentation. DSH 0.2.2
 * moved the `run_code` transport out of the tool registry and onto the selected
 * executor, so the older probe (`view()` contains `run_code`) no longer reports
 * it. The selected executor's `describe()` result is the authoritative answer:
 * the PTC executor advertises exactly `run_code`, the native executor advertises
 * the registered tool names.
 * @param ctx - the plugin context; its scope decides which presets are affected.
 */
export function apply(ctx) {
  ctx.inject(['systemPrompt', 'tools'], (scope) => {
    scope.effect(() => scope.systemPrompt.section({
      name: SECTION_NAME,
      order: SECTION_ORDER,
      interpolate: false,
      text: (context) => presentsThroughRunCode(scope.tools, context?.scope) ? SECTION_TEXT : '',
    }), 'zcode-ptc-lead: state the calling convention before the persona')
  })
}

/**
 * Whether the scope's selected executor presents tools through `run_code`.
 *
 * Fails closed: an unselected executor means this preset's PTC mount has not
 * activated, and a section claiming a convention the deployment is not using
 * would be worse than no section.
 * @param tools - the tools registry to read the scope's executor from.
 * @param scope - viewing scope, or `undefined` for the deployment default.
 * @returns whether `run_code` is the only directly callable tool.
 */
function presentsThroughRunCode(tools, scope) {
  let executor
  try {
    executor = tools.selectExecutor(scope)
  } catch {
    return false
  }
  return executor.describe([]).knownNames?.includes('run_code') === true
}
