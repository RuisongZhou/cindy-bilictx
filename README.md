# Billion Candy

Cindy 伙伴主对话的 Bili 原生上下文插件。采用逐伙伴授权，保留聊天原文和原生历史，不增加摘要模型调用。普通任务、伙伴独立任务和 ACP 不参与。

## 运行范围

Pi / Anthropic 的原生 compress 已验证；Claude Code、Codex 的 Bili 接收已验证。Responses 或缺少已注册工具绑定时原样放行，不把“收到消息”当作“压缩成功”。完整行为见 plugin/README.zh-CN.md。

## 开发

要求 Node.js 22.13+、npm、Git。仓库不依赖 Cindy 源码或独立的 Cindy 开发环境。

```sh
git submodule update --init
npm ci --ignore-scripts
npm run build
npm test
```

- plugin/：插件清单、电子脑、配置页和中英文说明。
- src/native/：真实上游引擎适配、独立组件管理与私有 Node worker。
- scripts/：构建及先验证再变更的上游更新器。
- test/：六个集成测试，覆盖原生折叠、隔离旁路、真实版本切换、重启恢复、完整性检查、故障回滚及配置页动作。组件测试使用固定的官方 v0.1.216 与 v0.1.218；缺少历史标签时先执行 `git -C upstream/billion-context fetch --no-tags origin tag v0.1.216 tag v0.1.218`。
- upstream/billion-context/：唯一上游源码子模块；版本由 upstream.lock.json 固定。

构建只生成 plugin/node/、上游版本信息及许可证。安装包输出保留在 dist/，这些生成文件不入 Git。测试仅使用合成数据，在系统临时目录创建自清理夹具，不留下请求日志或测试数据库。

## 升级

安装包只包含一个经过验证的 Bili 组件，供首次启动和恢复使用。更新 Billion Candy 时继续读取已选的本地 Bili 组件及其状态。配置页可检查更新和管理本地版本。列表标明当前使用的组件和含有回退状态的版本。可以恢复保留的版本，也可以逐个删除旧组件。删除只移除对应组件文件和恢复入口，保留折叠状态文件。

如果另外安装了独立 Bili CLI，可在终端运行 `bili update`，再重启其 Bili 进程。它不会升级本插件内置引擎；使用本插件无需单独安装 CLI。

维护者更新上游：

```sh
npm run upstream:check
npm run upstream:update
```

更新器拒绝预发布版本；构建与测试失败就回滚锁定版本，成功后才更新 gitlink、锁文件和插件版本，不提交或推送。

## 独立组件适配层

```sh
npm run component:build
# 或从另一个干净且处于准确发行标签的上游源码目录构建：
npm run component:build -- --upstream /path/to/billion-context --out /path/to/component
```

输出目录包含 engine.cjs、package.json、许可证和 component.json；命令返回清单的 SHA-256。组件由本项目用未改动的官方源码和兼容适配器构建，并非官方 CLI/npm 包的新名称；本机独立 CLI 的 `bili update` 不会替换它。

私有 Node 适配接口在 `runtime/open` 后提供 `component/status`、`component/activate`（directory、manifestSha256）及 `component/rollback`。这些方法没有注册为模型工具。配置页只请求当前版本和回退，不接受目录、下载地址或代码。

激活先校验稳定版本、官方源身份字段、Node 最低版本、组件 API/状态格式、清单及全部文件摘要，再在独立 Worker 中运行真实原生 compress 合成检查。检查通过后刷新旧引擎，将其状态复制到新代际，在新 Worker 启动成功后原子提交选择。旧组件、旧检查点和原始聊天保持可恢复；不复制供应商凭据。组件切换使旧版浏览器待提交压缩失效，下一请求重新核对宿主授权。

启动或运行失败回到上一组件及它切换前的状态；出错的当轮不重放 compress，而是交回原请求。旧检查点不合并新版写入，回退后可能重新生成近期折叠；Cindy 聊天原文始终保留。切换中断恢复旧选择，选择文件损坏退回随附组件，损坏组件可用同摘要的正确制品重新激活。SHA-256 提供一致性校验，不替代发布来源认证。账号之间不共享组件选择、状态或回滚目录。

检查更新读取官方稳定版。上游发布新版本后，现有维护流程获取源码并验证适配器，生成包含新版组件的插件包，供新安装使用。现有安装继续使用本地组件，独立在线升级尚未接入。维护期间新模型请求原样放行，设置页的状态请求不向 Bili 提交聊天正文。

## 数据与权限

原生 compress 配置读取 ~/.config/billion-context/billion-context.json（支持 XDG_CONFIG_HOME 与 JSONC），不复制 providers、凭据、远程存储或 externalSummary。账号隔离键、伙伴、canonical 会话、协议和已校验历史谱系隔离本地状态；撤权或故障时原样放行。

当前最低宿主：Cindy 0.1.161。插件自身只依赖锁定的上游与打包工具；运行时不下载依赖。
