/**
 * `zcode-ptc-catalog` — the shortest possible pointer from "tools exist" to the list.
 *
 * The PTC registry renders two prompt sections: a one-line `tools:ptc-only` at order 800
 * saying every tool is reachable from the program, and the full catalog at order 5000.
 * Between them sit the ~28 per-tool prose sections, so the sentence and the list it points
 * at are tens of thousands of characters apart — a measured real prompt put them 18.5k
 * apart in a 127k prompt, and the model sometimes concluded the only tool was `run_code`
 * and rebuilt `read`/`grep` out of shell.
 *
 * This row closes that gap by putting the count and the first names immediately after
 * the sentence, read from the same PTC registry bindings the catalog itself renders, so
 * the number cannot drift from what the catalog actually declares. It also mounts the PTC
 * registry as this scope's root: the base bundle leaves the shared PTC row disabled, and
 * the registry instance is the only public source of the binding list.
 *
 * Only the PTC presets mount this row: it states that `run_code` is the call surface,
 * which is true exactly there.
 *
 * @module
 */

import { RUN_CODE_NAME } from '@deepseek-ai/dsh-tools'
import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'

export const name = 'zcode-ptc-catalog'

/** The services this row needs to mount the PTC registry and read its bindings. */
export const inject = ['systemPrompt', 'tools', 'ptcRuntime']

/** Section name this row contributes. */
export const SECTION = 'zcode-ptc-catalog'

/** Names listed before the pointer trails off into a count. */
export const SAMPLE = 12

/**
 * Render the pointer for one scope's tool list.
 * @param names - every tool name the scope declares, in catalog order
 * @returns one short paragraph naming the count, a sample, and the call form
 */
export function catalogText(names) {
  if (names.length === 0) {
    return 'The catalog section below declares no tools in this composition. Do not imitate'
      + ' a tool with raw shell: report that the deployment mounted none.'
  }
  const sample = names.slice(0, SAMPLE).join(', ')
  const more = names.length > SAMPLE ? `, and ${names.length - SAMPLE} more` : ''
  return `The catalog section further down declares ${names.length} tools: ${sample}${more}.`
    + ' Call every one of them as `await tools.<name>(args)` inside your program:'
    + ' the single `run_code` entry is the call surface, not the tool list.'
}

/**
 * Mount the PTC registry in this scope and register the pointer right after its own line.
 *
 * The order is derived from `PTC_ONLY` rather than written as a number, so a harness
 * that renumbers its section table carries this row with it. Ten points keep it ahead
 * of the first per-tool section (`TOOL_BASH`, 1000) while staying adjacent to the
 * sentence it answers.
 * @param ctx - the mounting plugin context
 * @param config - forwarded PTC program limits
 */
export function apply(ctx, config = {}) {
  const registry = new PtcToolRegistry(ctx, { name: RUN_CODE_NAME, config, host: 'bound' })
  registry.mountRoot()
  ctx.systemPrompt.section({
    name: SECTION,
    order: ctx.systemPrompt.getSectionOrder('PTC_ONLY') + 10,
    interpolate: false,
    text: ({ scope, toolStep }) => catalogText(
      registry.bindings(scope, toolStep).map((tool) => tool.name),
    ),
  })
}
