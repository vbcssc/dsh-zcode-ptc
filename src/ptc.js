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
 * presentation. In 0.3 the presentation is selected by a root `ToolRegistry`: this
 * bundle's `./catalog` row owns a `PtcToolRegistry` for the preset scope and installs
 * it with `ctx.tools.setRoot()`. This plugin therefore contributes no selection of
 * its own; it stays as the package's stable extension point for preset-scoped tweaks.
 *
 * The registry validates the mounted `ptcRuntime` language against the shipped SDK
 * renderer at assembly time, so a deployment whose `ptcRuntime` reports an
 * unsupported language fails there rather than sending the model a schema it cannot
 * satisfy.
 */

export const name = 'zcode-ptc'

/**
 * No-op: the presentation selection lives on the patch's executor row.
 */
export function apply() {}
