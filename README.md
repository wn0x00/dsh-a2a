# DSH A2A Bridge

让平台上的 Agent 通过 A2A 调用本机 **DeepSeek Harness**，在指定工作区执行任务，并将结果返回平台。任务会话保留在 Harness 中，方便继续查看和使用。

- **环境**：DeepSeek Harness `>=0.2.1-rc.2 <0.3.0`，Node.js `>=22.19.0`
- **包名**：`@guanzhu.me/dsh-a2a`
- **源码**：[wn0x00/dsh-a2a](https://github.com/wn0x00/dsh-a2a)

`0.2.3` 修复了 DSH `0.2.2-rc.1` 启动时的 `Cannot read properties of null (reading 'uid')` 崩溃，同时保留旧版 DSH 的配置校验兼容性。使用新版 DSH 时，请将插件更新至 `0.2.3` 或更高版本。

`0.2.5` 修复了设置页保存被宿主拒绝后无法恢复的问题：插件重载或配置在别处变更会使草稿版本号过期，此后每次保存都因版本冲突被拒。现在保存被拒后会自动对齐到最新版本号，"重试保存"可将当前填写内容覆盖保存，"撤销修改"仍可恢复到宿主最新配置。

## 安装

在 Harness 图形客户端中：

1. 打开 **Plugins → Add plugin**。
2. 在 **包名或地址** 中填写 `@guanzhu.me/dsh-a2a`，安装源选择 npm 官方源 `https://registry.npmjs.org/`。
3. 安装后点击 **立即启用**，然后完全退出并重新打开 Harness。

也可以在 **包名或地址** 中填写本地 `.tgz` 文件的完整路径；不要把包地址填到“安装源”中。

## 连接平台

1. 打开 **设置 → A2A 配置**。
2. 填写 **平台地址**，例如 `https://platform.example.com`。插件不预设平台地址。
3. 选择 **工作区（项目目录）**，按需展开 **高级设置**调整设备名称、预设和模型，修改会自动保存。预设与模型留空时使用 Harness 默认配置。
4. 点击 **申请授权**，在浏览器中登录平台账号并授权。
5. 完成授权后，再到平台中调用方 Agent 的 **子 Agent** 配置里选择这台本地 Agent。

之后即可从平台发起任务。Harness 需要保持运行；任务使用所选预设的工具，并遵循 Harness 的权限与审批设置。

## 更新

在 **A2A 配置 → 插件更新** 开启 **自动更新**：插件每 24 小时检查正式版本，空闲时自动安装，并在 Harness 主界面提醒。Harness 关闭期间不运行，启动后补查；需要重启时由你决定。也可以点击 **检查更新**手动安装。

## 常见问题

| 情况 | 处理方式 |
| --- | --- |
| 安装后无法使用 | 确认在当前图形客户端中安装并启用，再完全重启 Harness；另一个 CLI profile 的安装不会自动生效。 |
| 保存配置后仍未连接 | 保存只更新配置，还需点击 **申请授权** 并完成浏览器授权。 |
| 无法读取连接状态 | 先检查插件是否启用并重启 Harness，再刷新状态。 |
| 尚未授权或需更换账号 | 点击 **申请授权**；要更换授权账号时使用 **重新授权**，并先等待运行中的任务结束。 |
| 平台中找不到本机 Agent | 确认使用同一平台账号完成授权，并在调用方的 **子 Agent** 配置中重新选择。 |

## 开发与维护

```sh
npm ci
npm test
npm run pack:release
```

打包产物位于 `release/`。首次发布需要本机交互验证，后续发布使用 GitHub Actions OIDC。

- [详细使用说明](https://github.com/wn0x00/dsh-a2a/blob/main/docs/USAGE.md)：CLI profile、授权与凭据、会话行为、协议和诊断工具。
- [架构说明](https://github.com/wn0x00/dsh-a2a/blob/main/docs/ARCHITECTURE.md)
- [发布说明](https://github.com/wn0x00/dsh-a2a/blob/main/docs/RELEASE.md)

0.3.2 支持设备描述双向编辑。设备所有者可以在平台或 Harness 的 **A2A 配置** 中保存描述，重连会读取平台最新值，两端同时修改时会保留本地草稿供选择。

0.3.1 使用当前 V1 任务回执与机器租约协议。任务默认不限总时长，同一设备串行执行；本地手动停止会回传“已取消”，等待工具停止和会话保存后释放机器；模型错误或异常中断仍报告失败。网络或平台注册暂时失败会自动重试，历史任务待确认时仍保持连接，详见[机器队列与恢复](docs/USAGE.md#machine-queue-and-recovery)及[连接恢复](docs/USAGE.md#connection-recovery)。
