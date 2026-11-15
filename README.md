# dsh-zcode-ptc

`dsh-zcode-mode` 的 PTC 呈现版本：persona、工具集、具名子代理、全部 `zcode-*` 行为插件
**原样继承**，唯一差别是模型看到的工具表塌缩成单个 `run_code`。

## 为什么要它

模型写 Python/shell 时，内联代码要过两层转义：shell 一层（heredoc、引号），语言字面量
再一层。每层都可能吃掉一个反斜杠，而且失败往往**静默**——写进文件的内容和模型以为的
不一样，编译或运行到很后面才炸。

PTC 模式下工具参数走 JSON，只有一层转义，模型写什么就是什么。

## 它做了什么

preset 的插件子列表里多一行，把 PTC 执行器挂进这个作用域：

```yaml
          - id: tool-executor-ptc
            name: '@deepseek-ai/dsh-tool-executor-ptc'
          - id: zcode-ptc-lead
            name: 'dsh-zcode-ptc/lead'
          - id: zcode-ptc-catalog
            name: 'dsh-zcode-ptc/catalog'
```

DSH 0.2.2 取消了 `tools.presentAs(mode)`，改成**按作用域选执行器**：`@deepseek-ai/dsh-bundle-base`
为每个作用域声明了两行执行器，`tool-executor-native` 生效、`tool-executor-ptc` 带 `disabled: true`。
preset 在自己的子列表里重新挂一次 `tool-executor-ptc`，这个作用域的工具表就塌缩成单个 `run_code`；
同一进程里的其他 preset 仍是原生工具表。

`src/ptc.js` 因此是**没有挂载**的空插件：0.2.2 之后它不再声明任何呈现，只作为本包对 preset 级
微调的稳定扩展点存在。

另一行（`zcode-ptc-lead`）只往提示词里加段落，不改工具表：它把「工具只能从 `run_code` 里调」
提到 persona 之前，并自门控——`run_code` 不可见的组合读不到它。PTC 下可见视图只剩
`run_code`，任何按工具可见性写的门控在这里恒为假。

第三行（`zcode-ptc-catalog`）补的是「工具目录离指针太远」：执行器在 order 800 用一句话说「所有工具都能从程序里触达」，
真正的目录排在 order 5000，中间夹着 28 个单工具说明段——实测一份 127k 字符的提示词里两者相距 18.5k 字符，
模型于是有时只当 `run_code` 一个工具，开始用 shell 手搓 `read`/`grep`。这一行紧跟在 order 810 输出**真实工具数 +
前 12 个名字**（与目录同源于 `tools.definitions()`，不会漂），把指针与清单之间的空档抹掉。

persona 还多了一个**开头块**（`text/persona-ptc-head.md`，由 `composePersona()` 拼在 zcode 的 persona 之前）：
提示词第一段就说清「`run_code` 是调用面，不是工具表」，并点名目录的开头一行 `## Writing code for run_code`。

Team 提示词**不在本包里**：`dsh-agent-team-tools` 自带 formation 与 brief 两段，本包再放一份就是同一条规则
的第二处，迟早与工具漂移。

PTC 段（`text/persona-ptc.md`）的组织约定：**一个 `#` 一个主题**，主题内规则超过 3 条才分 `##`；每条规则写成
「**When <情况>, <命令>.**」；该节出现的所有报错原文收进 `## Signals` 表（症状 | 真实原因 | 动作），
正文只留规则与「照着抄就对」的正例代码块。理由是模型对着报错是逐字匹配，表格比散文命中快，正文也不必同时承担
「讲规则」和「列故障」两件事。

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
`tool-executor-ptc` 行、`zcode-ptc-lead` 行、`zcode-ptc-catalog` 行。除此之外只有
persona 正文和头部那行 `persona text (N chars)` 统计会变。多一处就说明生成器偏离了，
应视为缺陷。

非 persona 的结构差异可以用这条命令复核（**应无输出**）：

```sh
diff ../dsh-zcode/cordis.patch.yml cordis.patch.yml \
  | grep -E '[<>]' | grep -vE '^[<>][[:space:]]{4,}' | grep -v 'persona text'
```

## 验证

```sh
npm run unit            # 8 项：执行器选择、作用域隔离、卸载后不可用
npm run unit:lead       # 6 项：引导段的插入位置、native 下不渲染、dispose 后消失
npm run unit:strings    # 9 项：persona 引号建议所依赖的解析行为
npm run unit:toolorder  # 7 项：toolOrder 与 PTC 的四行兼容矩阵
npm run verify          # 真装真起，读活注册表（需要可启动的 dsh 安装 + ../dsh-zcode）
```

前三套要解析 `package.json` 里那几个 peer（`npm install` 或兄弟仓库的 junction 均可）；
`unit:strings` 只用 Node 内置，`check` 只用本仓库文件。

`unit` 不需要 dsh 安装。它证明的是执行器模型下的四件事实：没有执行器的组合装配不出工具表（这是
0.2.2 的行为，不是缺陷）；deployment 根上选中的是 native 执行器，所以普通作用域保持原生；把
`tool-executor-ptc` 挂进 preset 自己的行列表后，只有那个作用域塌缩成 `run_code`，同进程的另一个
preset 仍是原生；卸载那一行后该作用域的选择变成**不可用**（不是回退到默认），直到有东西补位——
并且同一作用域挂两个执行器是报错，不是后者覆盖前者。断言都打在 `assemble()` 上，不能打在
`tools.view()` 上：`run_code` 不在注册表里，它只存在于执行器的 `describe()`，而 `view()` 只是
原始注册投影。

`unit:lead` 证明引导段排在 persona **之前**（这是它存在的全部理由：排在后面就等于没有），
并且它同时早于 `tools:ptc-only`，一个引导段就能框住后面所有工具指导；native 作用域不渲染；dispose 后消失。

建队段与它的 6 项单测已撤（2026-11-09）：那段文字移交给 `dsh-agent-team-tools`，由它按
`activePresets` 只发给 `zcode-ptc-team`。本包不再有 `src/team.js`，`npm run check` 也新增了
一条反向断言：patch 里不得出现 `dsh-zcode-ptc/team` 行。

`unit:strings` 用真实的 `stripTypeScriptTypes`、套上 `ptc-runtime-node` 同一个
`async function __dsh_program__()` 包装，逐条断言 persona「多行文本用反引号、含反引号或
`${` 时改用数组 join」这套建议的前提。它把提示词里的话钉在解析器的实际行为上：Node 升级
若改变类型擦除行为，这个文件会失败，而不是让提示词悄悄变成错的。

`verify` 构建私有 home 并真实 boot，额外证明 bundle 能被装载、preset 能激活、模型只被提供
`run_code`（断言的是 `assemble()` 的 offeredTools，不是注册表）、persona 逐字保留。它需要本仓库
不自带的两样东西：一个可启动的 dsh 安装（`DSH_INSTALL_ANCHOR`，或脚本自行查到），以及兄弟
checkout `../dsh-zcode`——本 preset 按**包名**重新列了 zcode 的八行，ESM 不认 `NODE_PATH`，不把它
铺进 profile 的 `node_modules` 就只是八个 `never started`。脚本还会往 profile 层补一行
`@deepseek-ai/dsh-ptc-runtime-node`：base 与 web bundle 都不提供 `ptcRuntime`，缺它 PTC 执行器
停在 pending，现象是原生工具表而不是 `run_code`。dsh 装在 Electron `app.asar` 里时脚本查不到安装
锚点（节点读不了 asar），此时跳过 `verify` 不影响其余结论。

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
