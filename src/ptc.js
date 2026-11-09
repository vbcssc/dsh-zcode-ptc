/**
 * `zcode-ptc` — mark this preset's agents as presenting tools through PTC mode.
 *
 * The model sees one `run_code` tool instead of the native tool list, and reaches
 * every other tool from inside the program (`await tools.bash(...)`). Tool
 * arguments then travel as JSON, which is one escaping layer instead of the two a
 * `bash` heredoc plus a language literal impose.
 *
 * Why a row and not a preset field: `@deepseek-ai/dsh-agent-preset` accepts only
 * `id`/`name`/`description`/`order`/`plugins`, so a preset cannot declare a
 * presentation. DSH 0.2.2 replaced `tools.presentAs(mode)` with a per-scope
 * executor provider: the presentation is now selected by mounting
 * `@deepseek-ai/dsh-tool-executor-ptc` in the preset's own row list, which this
 * bundle's patch does. This plugin therefore contributes no selection of its own;
 * it stays as the package's stable extension point for preset-scoped tweaks. No row
 * mounts it: the preset's child list names `@deepseek-ai/dsh-tool-executor-ptc` directly.
 *
 * The executor validates the mounted `ptcRuntime` language against the shipped
 * SDK renderer table at assembly time, so a deployment whose `ptcRuntime` reports
 * an unsupported language fails there rather than sending the model a schema it
 * cannot satisfy.
 */

export const name = 'zcode-ptc'

/**
 * No-op: the presentation selection lives on the patch's executor row.
 */
export function apply() {}
