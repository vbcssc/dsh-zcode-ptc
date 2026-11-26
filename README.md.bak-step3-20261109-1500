# dsh-zcode-ptc

`dsh-zcode-mode` 的 PTC 呈现版本：persona、工具集、具名子代理、全部 `zcode-*` 行为插件
**原样继承**，唯一差别是模型看到的工具表塌缩成单个 `run_code`。

## 为什么要它

模型写 Python/shell 时，内联代码要过两层转义：shell 一层（heredoc、引号），语言字面量
再一层。每层都可能吃掉一个反斜杠，而且失败往往**静默**——写进文件的内容和模型以为的
不一样，编译或运行到很后面才炸。

PTC 模式下工具参数走 JSON，只有一层转义，模型写什么就是什么。

## 它做了什么

一行插件，调用 `tools.presentAs('ptc')`：

```js
export const inject = ['tools']
export function apply(ctx) {
  ctx.effect(() => ctx.tools.presentAs('ptc'), 'zcode-ptc: present tools through PTC')
}
```

`presentAs` 要求**带作用域的上下文**，而 preset 的每一行都挂在同一个 `createScope` 键下，
所以模式只覆盖加入本 preset 的 agent。同一进程里的其他 preset 仍是原生工具表。

另外两行（`zcode-ptc-lead`、`zcode-ptc-team`）只往提示词里加段落，不改工具表：
前者把「工具只能从 `run_code` 里调」提到 persona 之前，后者说明 Team 名册初始只有 Lead
自己、要用 `spawn_teammate` 建人。两段都自门控，没挂对应能力的组合读不到它们：引导段看
`run_code` 是否可见，建队段看 `agentTeams` 服务是否存在——PTC 下可见视图只剩 `run_code`，
任何按工具可见性写的门控在这里恒为假，而服务正是那个工具的运行时前提。

## 装配结果

模型直接调用 `run_code`；其余工具在程序内以 `await tools.<name>(args)` 触达：

```python
out = await tools.bash({"command": "make -n build/jump_app.o"})
print(out)
```

工具参数是 JSON，不经过 shell。

## 安装

```sh
dsh plugin --profile web add file:D:/docker_and_big_models/开源仓库-分析区/dsh-zcode-ptc
```

进 Web 界面后在预设菜单选 **「ZCode PTC 模式」**。

前置条件与 `dsh-zcode-mode` 相同（win32 需 profile 里已有直替 bash 执行器的 bundle）。
另需 profile 挂载 PTC 运行时——`@deepseek-ai/dsh-base` 已带 `ptc-runtime-node`
（TypeScript）。**本机不可用 Python 后端**：`ptc-runtime-python` 在 `win32` 上构造即抛
（依赖 POSIX rlimit、fd-3、进程组信号），见下文。

## 生成，不要手改

`cordis.patch.yml` 由 `scripts/make-preset.mjs` 生成，**唯一写入者**：

```sh
npm run preset
```

生成器复用 `dsh-zcode-mode` 的生成器与 `layers.mjs`，只覆盖两处：preset 身份，以及末尾
追加的行。因此 zcode 的断言（persona 替换只动 `prefix:` 行、shell 门只动
`disabled:` 行、loader tag 数不变、顶层行 id 不变）仍然全部执行。

与 `dsh-zcode/cordis.patch.yml` 的差异**恰好 5 处**：`id`、`name`/`description`、新增的
`zcode-ptc` 行、新增的 `zcode-ptc-lead` 行、新增的 `zcode-ptc-team` 行。除此之外只有
persona 正文和头部那行 `persona text (N chars)` 统计会变。多一处就说明生成器偏离了，
应视为缺陷。

非 persona 的结构差异可以用这条命令复核（**应无输出**）：

```sh
diff ../dsh-zcode/cordis.patch.yml cordis.patch.yml \
  | grep -E '[<>]' | grep -vE '^[<>][[:space:]]{4,}' | grep -v 'persona text'
```

## 验证

```sh
npm run unit            # 8 项：模式塌缩、作用域隔离、dispose 还原
npm run unit:lead       # 6 项：引导段的插入位置、native 下不渲染、dispose 后消失
npm run unit:team       # 6 项：建队段的插入位置、没有 Team 运行时不渲染、dispose 后消失
npm run unit:strings    # 9 项：persona 引号建议所依赖的解析行为
npm run unit:toolorder  # 7 项：toolOrder 与 PTC 的四行兼容矩阵
npm run verify          # 真装真起，读活注册表（需要可启动的 dsh 安装）
```

`unit` 不需要 dsh 安装。它证明四件事：`presentAs` 在 preset 作用域上被接受、装配出的
工具表是 `run_code` 一个、同进程的另一个 preset 保持原生、dispose 后恢复默认。

`unit:lead` 证明引导段排在 persona **之前**（这是它存在的全部理由：排在后面就等于没有），
并且它同时早于 `tools:ptc-only`，一个引导段就能框住后面所有工具指导；native 作用域不渲染；dispose 后消失。

`unit:team` 证明建队段同样排在 persona 之前、但排在引导段之后，因此「工具只能从 `run_code`
里调」这条框架先立，再讲怎么建队。它还覆盖门控：`agentTeams` 服务不在时不渲染——对一个
没有建队能力的模型说「用 `spawn_teammate` 建人」，与它原本的错误（空名册被读成「没有队友」）
属于同一类缺陷，只是方向相反。

`unit:strings` 用真实的 `stripTypeScriptTypes`、套上 `ptc-runtime-node` 同一个
`async function __dsh_program__()` 包装，逐条断言 persona「多行文本用反引号、含反引号或
`${` 时改用数组 join」这套建议的前提。它把提示词里的话钉在解析器的实际行为上：Node 升级
若改变类型擦除行为，这个文件会失败，而不是让提示词悄悄变成错的。

`verify` 构建私有 home 并真实 boot，额外证明 bundle 能被装载、preset 能激活、
persona 逐字保留。它需要 `DSH_INSTALL_ANCHOR` 或能被脚本查到的 dsh 安装；
dsh 装在 Electron `app.asar` 里时脚本查不到，此时跳过 `verify` 不影响其余结论。

## 与 `toolOrder` 不兼容（必读）

**本 preset 要求 profile 里没有任何点名原生工具的 `toolOrder`。** 否则每一轮都
直接失败，模型一步都跑不了：

```
toolOrder lists unregistered tools "bash", "read", ... ; known tools: run_code
```

原因是两者作用域不同层：`toolOrder` 是 `system-prompt` 的**进程级**配置
（`private readonly`，构造时解析一次），而 PTC 是**按 scope** 的呈现。PTC 下
`wireSchemas` 把 `knownNames` 收缩成 `['run_code']`，于是 `orderTools` 校验时
任何原生工具名都成了"未注册"。

实测矩阵（同一进程内 native 与 PTC 两个 scope）：

| `toolOrder` | native scope | PTC scope |
|---|---|---|
| `undefined` | ok | ok |
| `['<unlisted-tools>']` | ok | ok |
| `['bash', '<unlisted-tools>']` | ok | **抛错** |
| `['run_code', '<unlisted-tools>']` | **抛错** | ok |

只有一个进程里所有 scope 都用同一模式，才可能给出具体工具名。混合模式下必须用
前两行那种模式无关的值。

**已知会触发的插件：`dsh-codegraph-mcp`**。它往
`~/.dsh/plugins/dsh-codegraph-mcp/cordis.patch.yml` 写了一份点名的 `toolOrder`。
装了它，profile 里**所有** PTC preset 都会失效，包括官方「PTC 模式」。修法是改成
只发 rest 项（放弃工具排序优先级，纯展示性）：

```js
return ok ? [rest] : undefined
```

注意插件自带的 patch 每次启动都会重新应用并覆盖 profile 层，所以改 profile 里的
副本无效，必须改插件本体。完整分析见
[docs/issue-toolorder-ptc.md](docs/issue-toolorder-ptc.md)。

## win32 上必须用完全权限（本机前提）

这一节只适用于 **Windows + Git Bash**。在 Unix 上 `workspace-write` 正常，
跳过即可。

在 win32 上 `workspace-write` 沙箱**起不来**，PTC 模式下每一步都失败：

```
允许本次操作使用 danger-full-access 权限：目标路径 D:/... 在工作区之外，且本机
沙箱的 workspace-write 在授予工作区 ACL 时直接失败（SetNamedSecurityInfoW Win32 5），
沙箱内连 pwd 都起不来，因此需要完整文件访问。
```

`Win32 5` 是 `ERROR_ACCESS_DENIED`：给工作目录授写 ACL 被拒，沙箱进程还没启动就死了。
这不是 PTC 的问题，也不只影响 PTC——但 PTC 把多步文件操作都塞进 `run_code`，撞上的频率
比直接调 `bash` 高得多。

切到「完全权限」：输入框左侧的**访问模式**按钮 → 完全权限 → 勾选「我已了解风险，并愿意继续」。
它的文案写明作用于**新会话**，是全局默认值，不是当前会话的一次性开关；已存在的会话
各自记录着自己选的模式，不受影响。

**为什么配置里写着 `defaultPreset: danger-full-access` 却仍可能不生效**：该字段是
`volatile` 的，解析方式是

```ts
const defaultPreset = config.defaultPreset.get() ?? inferredDefault
```

`.get()` 意味着配置只提供初始值，运行时设置存储可以覆盖它。所以「配置文件对」和
「实际是 workspace-write」并不矛盾——后者是被某次设置写入覆盖了。

根治办法是修复工作目录 ACL，让 `workspace-write` 可用，而不是长期全局放开。

## 已知边界

- **Python PTC 后端在 Windows 上不可用。** `@deepseek-ai/dsh-experimental-ptc-runtime-python`
  在构造函数里直接拒绝 win32：

  ```js
  if (process.platform === 'win32') throw new Error(
    'this backend requires a Unix platform (POSIX rlimits, fd-3 stdio, process-group signals)')
  ```

  本 bundle 因此按 TypeScript PTC 设计（`ptc-runtime-node`）。要 Python 编排，需要在
  Unix 上运行，或另写一个 Windows 可行的后端。
- **PTC 改变的是呈现方式，不是工具能力。** 模型不再能直接调 `bash`，必须先写程序。
  这对一次性小命令是额外负担，对多步流程才是净收益。
- **`run_code` 是保留名**，任何 bundle 都不能注册或遮蔽它。
- **每次 `run_code` 是新进程**：变量和已导入模块不跨调用保留。
