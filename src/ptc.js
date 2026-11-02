/**
 * `zcode-ptc` — present this preset's tools through PTC mode.
 *
 * The model sees one `run_code` tool instead of the native tool list, and reaches
 * every other tool from inside the program (`await tools.bash(...)`). Tool
 * arguments then travel as JSON, which is one escaping layer instead of the two a
 * `bash` heredoc plus a language literal impose.
 *
 * Why a row and not a preset field: `@deepseek-ai/dsh-agent-preset` accepts only
 * `id`/`name`/`description`/`order`/`plugins`, so a preset cannot declare a
 * presentation. `tools.presentAs()` is the documented seam, it requires a scoped
 * context, and every row of one preset mounts under that preset's own
 * `createScope` key — so this row declares the mode for exactly the agents joined
 * to this preset and no others.
 *
 * The mode must agree with the mounted runtime's language. `presentAs('ptc')`
 * validates the language against the shipped SDK renderer table at assembly time,
 * so a deployment whose `ptcRuntime` reports an unsupported language fails there
 * rather than sending the model a schema it cannot satisfy.
 */

export const name = 'zcode-ptc'

export const inject = ['tools']

/**
 * Switch this preset's agents to PTC presentation.
 * @param ctx - the preset row's context, which carries this preset's scope key.
 */
export function apply(ctx) {
  // `presentAs` returns the exact disposer that restores the deployment default;
  // binding it as an effect is what makes the mode disappear with the preset.
  ctx.effect(() => ctx.tools.presentAs('ptc'), 'zcode-ptc: present tools through PTC')
}
