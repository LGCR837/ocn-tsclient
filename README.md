# ocnext-js

> 基线：OldChat Next 1.1.13-dev1（10175）。

OldChat Next（旧聊 v3）协议客户端，Node 22+ / TypeScript，零运行时依赖。最初按 `ocnext-1.0.16-dev` 逐字节对齐，之后随官方版本持续同步协议指纹与方法表。

## 能做什么

- 拉 `bootstrap.json`，解析 `base_url` / `server_keys` / `announcement` / `update` / `dev_update`，按 `pickBestUpdate` 双通道选版
- Noise NK 握手（`Noise_NK_25519_ChaChaPoly_SHA256`，prologue `ocnext-v3`）
- 26 字节帧头 + ChaCha20-Poly1305 批量 RPC，含 `SESSION_REQUIRED` 票据恢复帧与 `REPLAY_DETECTED` 全量重握手
- WS 加密推送（hello / ping / typing / state，`hello_ok` / `upd` / `chat` / `msg` / `msg_delete` / `msg_edit` / `presence` / `presence_batch` / `read_outbox`）
- WS 重连对齐官方语义：退避 1s→30s 且在 `hello_ok` 才归零、连续两次未握手即丢会话、hello 5s 超时、代数过滤旧 socket
- WS 隧道执行 RPC（`rpc` / `rpc_resp` 配对，30s 超时，256KiB 上限，60s 优先期）：HTTP 受阻或短时优先时经加密 WS 发批量调用，`connectWs` 后自动接入
- 会话持久化（session_id / 票据 / 收发密钥），进程重启走 ticket resume
- 123 个方法名常量表（对齐 1.1.13-dev1，含 court.* 公开法庭与 users.updateUid），写操作默认硬禁用
- 消息完整建模：v3 消息体、8 种类型码（含名片 7 与小程序卡片 8）、引用回复、合并转发 V1、语音/红包/文件 body、小程序卡片解析与序列化
- 媒体：`ocmedia://` 引用解析与签名缓存、`media.getUrls` 兜底线路、上传全链路（秒传 + 直传 + 512KiB 分片代理降级）

## 用法

需要登录的探针用环境变量提供账号，源码不含任何凭据：

```bash
export OC_USER='你的用户名'
export OC_PASS='你的密码'

node test/selftest.ts                  # 离线 Noise 自检，不联网
node src/cli/probe.ts handshake        # 只握手，不需要账号
node src/cli/probe.ts login            # 握手 + 登录
node src/cli/probe.ts read             # 只读批量 RPC
node src/cli/probe.ts ws               # 连 WS 收 hello_ok
node src/cli/wsdiag.ts dual            # 诊断：同账号双连接 / badtoken / stalpts
node src/cli/wstest.ts backoff         # 验证退避梯度与故障恢复
```

```ts
import { OcNextClient } from './src/client.ts';

const c = await OcNextClient.create({ statePath: '.ocnext-state.json' });
await c.login(process.env.OC_USER!, process.env.OC_PASS!);

const dialogs = await c.conversationList();
const msgs = await c.messages(dialogs[0].chatId, 0, 30, dialogs[0].chatType);
const urls = await c.media.resolve(msgs[0].mediaUrl);
const up = await c.uploader.uploadFile('./a.png', { onProgress: (p) => console.log(p) });
const ws = await c.connectWs({ onEvent: (ev) => console.log(ev.type) });
```

## WS 行为

重连参数默认值与官方客户端一致：

| 项 | 默认 | 说明 |
|---|---|---|
| 退避 | 1s 起 2 倍递增，上限 30s | 只在收到 `hello_ok` 时归零 |
| `helloTimeoutMs` | 5000 | 超时主动 close，错误记为 `HELLO_TIMEOUT` |
| 连续失败丢弃会话 | 2 次 | 未收到 `hello_ok` 就断开，第二次失败后 `clearSession()` |
| `jitterMs` | 250 | 在延迟上叠加随机抖动 |
| `maxTries` / `cooldownMs` | 0 / 300000 | 0 表示关闭，与官方一致；开启后连败 N 次进入长冷却 |

`connect()` 在收到 `hello_ok` 后 resolve，失败则 reject 并在后台继续退避重连。`state` 暴露 `idle/connecting/ready/retrying`，`lastErrorText` 记录最近错误码（`CLOSE_1006`、`HELLO_TIMEOUT`、`UNAUTHORIZED` 等）。`msg_edit` 事件负载为 `{chat_id, seq, body}`，`chat` 为 `{chat_id, top_seq, preview}`，`presence_batch` 为 `{presences, online_ids}`，均透传给 `onEvent`。`hello_ok` 另带 `friend_presences` 与 `online_friends` 两个在线状态快照字段。

## 安全开关

写方法（`messages.send` / `chats.*` / `friends.*` / `moments.*` / `me.*` / `media.upload*`）在 `WRITE_METHODS` 里，`invoke()` 检测到即抛 `WRITE_DISABLED`，除非构造时显式 `allowWrite: true`。默认路径只能读。

## 与交接文档的差异（重要）

`docs/protocol-state.md` 有两处错误，正是数据帧一直 `BAD_FRAME` 的根因：

| 项 | 交接文档 | 实际（`NoiseSessionManager.java:408` / `NoiseNK.java:138`） |
|---|---|---|
| nonce 布局 | `[0,0,0,0, counter_be64]` | `[0,0,0,0, counter_le64]`，小端 |
| 首帧 counter | 未说明 | `initialSendCounter() + 1`，其中初值 = `(now_ms*1000 & 0xFFFFFFFFFFFF) << 16` |

改这两点后握手、数据帧、登录、只读 RPC、WS 全部一次通过。

其他修正：

- msg1 的 payload **是加密的**（标准 Noise `E()`），文档写成"明文 JSON"
- 会话从持久化恢复时，`sendCounter` 不还原历史值，直接用当前时间基值重算（`loadFromPrefsLocked`），并置 `needTicketResume`，首帧发 type=3
- `hkdf2` 的 `Split()` 用空串作 ikm（不是 64 字节零），与标准 Noise 不同
- 方法表按 1.1.13 反编译调用点重扫，101 个常量；开放网关只放行其中 31 个，SDK 走加密主服

## 未覆盖

- 小程序 / 主题工坊 / 表情广场的 UI 逻辑
- 已读回执上报、红包领取、动态与称号的写接口（方法表已列，未封装成高层 API）
- 分片代理上传未实测，服务器当前一律下发 direct 模式
- OAuth / 旧币支付 / 云端服务 / 举报审核 / 主题市场的方法名已列，未封装成高层 API
- 小程序 WASM、3D 渲染与后台运行属于客户端运行时，不在 SDK 范围

## 目录

```
src/crypto/aead.ts     ChaCha20-Poly1305 / HKDF / X25519 薄封装
src/crypto/noise.ts    NoiseNK.ClientHandshake
src/api/session.ts     帧编解码、counter、票据恢复、会话持久化
src/api/rpc.ts         批量 RPC、错误码、重试链
src/api/bootstrap.ts   分发中枢解析与选版
src/api/ws.ts          加密 WS 通道
src/api/methods.ts     方法名表 + 写方法白名单
src/api/media.ts       上传链路
src/models/message.ts  v3 消息模型与解析
src/models/text.ts     body 编码 引用 合并转发
src/models/media-ref.ts ocmedia 引用与签名缓存
src/models/identity.ts 双轨 UID 身份模型
src/client.ts          门面
src/cli/probe.ts       分阶段探针
src/cli/models.ts      建模与上传验证
src/cli/cred.ts        凭据读取
test/selftest.ts       离线 Noise 双端对拍
```
