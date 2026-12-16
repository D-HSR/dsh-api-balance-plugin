# API 余额徽标（DSH 插件）

[English](README.md) | 简体中文

在会话头部右侧显示当前登录的 DeepSeek 账号余额，点开可看充值余额、赠金余额、最后更新时间与自动刷新周期。

## 这个包是什么

单包设计：**同一个包既是 bundle（提供插件注册行），也是插件本体**。
因此安装一次就完整生效，不需要再把插件包单独声明成 profile 依赖。

```
api-balance/
├── package.json        ← dsh.bundle.patch + dsh.client.platform
├── cordis.patch.yml    ← 插入 api-balance 行（name 指向本包）
├── lib/index.js        ← Host 半区：/api/api-balance 路由 + 后台自动刷新
├── lib/client.js       ← 客户端半区：会话头部徽标 + 明细面板
├── locale/{en,zh}.json ← 标题与描述
├── icon.svg
└── README.md           ← 本文件（插件详情页兜底内容）
```

## 安装（重要：请用 `file:` 方式）

**推荐方式 —— 命令行 `file:` 安装**（已在 DSH 0.2.2-rc.5 / 0.3.0-rc.1 / 0.3.0-rc.2 实测）：**

```powershell
git clone https://github.com/D-HSR/dsh-api-balance-plugin.git
dsh plugin --profile <你的profile> add "file:$PWD/dsh-api-balance"
```n
也可以直接用本机已有目录：

```powershell
dsh plugin --profile <你的profile> add "file:<本目录的绝对路径>"
```

该方式会：
1. 把包以 `file:` 复制进 profile 的 `node_modules`（**实体目录**）；
2. 因为包声明了 `dsh.bundle`，自动把 `@dsh-profile/api-balance` 加进 `dsh.profile.bundles`。

**为什么不用 `link:` / 不一定能用 `install_bundle`：**

本包是"单包自引用"——bundle 的补丁插入的行，其 `name` 指向**本包自己**。
DSH 0.3.0 起，bundle 插入的行从 **bundle 自身的包目录**解析该名字。
只有包以**实体目录**位于 profile 的 `node_modules` 下时，Node 的向上查找才能命中自己；
若以 `link:`（符号链接）安装，解析会沿真实路径走到工作区，找不到包，报：

```
api-balance (@dsh-profile/api-balance): failed to import:
ModuleNotFoundError: Cannot find package '@dsh-profile/api-balance'
```

`plugin_manager` 的 `install_bundle` 在部分情况下使用 `link:`；若用它安装后插件不激活，
改用上面的命令行 `file:` 方式重装一次（先 `remove` 再加）即可。

**图形界面**：插件 → 添加插件 → 选择本目录。若安装后徽标不出现，同样按上面的 `file:` 方式重装。

安装后**重启 DSH**（或依赖 HMR），会话头部右侧出现余额徽标。

> 若你的安装是从 0.2.x 升级而来，且此前手写过 `cordis.patch.yml`，请确认没有同 id 的旧行；
> 本插件用的是 `id: api-balance`。

## 依赖与前提

- DSH **0.2.x / 0.3.x**（已在 0.2.2-rc.5、0.3.0-rc.1、0.3.0-rc.2 上验证）。
- **已登录 DeepSeek 账号**：默认走账号服务 `ctx.deepseekAccount.getBalance()`，
  读取 `/api/v0/users/get_user_summary` 的 `normal_wallets`（充值）与 `bonus_wallets`（赠金）。
- 可选：若配置 `credentialRef` 指向一个可用的 API key，且账号通道不可用，`source: auto` 会回退到
  `https://api.deepseek.com/user/balance`。

## 配置项（写在注册行的 `config` 里）

| 字段 | 默认 | 说明 |
|---|---|---|
| `source` | `auto` | `auto` 先账号、失败回退 API key；`account` 只用账号；`apikey` 只用 key |
| `credentialRef` | `DEEPSEEK_API_KEY` | 仅 API key 路径使用的凭证引用 |
| `endpoint` | `https://api.deepseek.com/user/balance` | 仅 API key 路径使用 |
| `route` | `/api/api-balance` | 宿主对浏览器暴露的只读路由 |
| `timeoutMs` | `10000` | API key 路径的上游超时 |
| `cacheMs` | `10000` | 宿主缓存窗口（客户端高频读取只命中缓存） |
| `autoRefreshMs` | `60000` | 后台自动刷新周期；`0` 关闭（退回手动刷新） |
| `maxAutoRefreshMs` | `180000` | 连续失败时的退避上限 |
| `locale` | `zh_CN` | 账号平台请求头所需的界面语言 |

## 行为说明

- 宿主每 `autoRefreshMs` 拉一次上游；**无论开几个会话/徽标，上游每分钟只被打一次**。
- 客户端常驻轮询只读宿主缓存（默认 15 秒），面板打开时加密到 5 秒；
  打开面板、切回标签页、窗口聚焦时会带 `?refresh=1` 强制取新值（5 秒防抖）。
- 余额读写是纯只读：不修改账号数据，不落盘任何密钥。
- 徽标位置：`conversation.session.header.utilities`，`order: -20`（排在该组最左侧）。

## 卸载

插件 → 找到 "API 余额徽标" → 停用/移除；或用 `plugin_manager` 的 `remove_bundle`。
移除后徽标与 `/api/api-balance` 路由一并消失。

## 验证

1. 重启后在会话头部右侧看到余额徽标。
2. 直接访问 `<DSH_WEB_URL>/api/api-balance` 应返回
   `{"ok":true,"source":"account","balances":[…],"fetchedAt":…,"autoRefreshMs":60000}`。
3. 等一个周期再看，`fetchedAt` 应自动前进（无需手动刷新）。
