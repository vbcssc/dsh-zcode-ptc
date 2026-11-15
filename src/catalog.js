/**
 * `zcode-ptc-catalog` — the shortest possible pointer from "tools exist" to the list.
 *
 * `@deepseek-ai/dsh-tool-executor-ptc` renders two prompt sections: a one-line
 * `tools:ptc-only` at order 800 saying every tool is reachable from the program, and the
 * full catalog at order 5000. Between them sit the ~28 per-tool prose sections, so the
 * sentence and the list it points at are tens of thousands of characters apart — a
 * measured real prompt put them 18.5k apart in a 127k prompt, and the model sometimes
 * concluded the only tool was `run_code` and rebuilt `read`/`grep` out of shell.
 *
 * This row closes that gap by putting the count and the first names immediately after
 * the sentence, read from the same `tools.definitions()` the catalog itself renders, so
 * the number cannot drift from what the catalog actually declares.
 *
 * Only the PTC presets mount this row: it states that `run_code` is the call surface,
 * which is true exactly there.
 *
 * @module
 */

export const name = 'zcode-ptc-catalog'

/** The two registries this row reads. */
export const inject = ['systemPrompt', 'tools']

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
 * Register the pointer right after the executor's own line.
 *
 * The order is derived from `PTC_ONLY` rather than written as a number, so a harness
 * that renumbers its section table carries this row with it. Ten points keep it ahead
 * of the first per-tool section (`TOOL_BASH`, 1000) while staying adjacent to the
 * sentence it answers.
 * @param ctx - the mounting plugin context
 */
export function apply(ctx) {
  ctx.systemPrompt.section({
    name: SECTION,
    order: ctx.systemPrompt.getSectionOrder('PTC_ONLY') + 10,
    interpolate: false,
    text: ({ scope, toolSet }) => catalogText(
      ctx.tools.definitions(scope, toolSet).map((tool) => tool.name),
    ),
  })
}
