# AI Debate Helper

实时语音辩论系统，对接豆包端到端实时语音大模型 2.0（火山引擎）。
用户视角介绍见 `README.md`，本文是 Claude 协作规则。

## 启动 & 验证

```bash
# 后端 :3001
cd backend && npm start

# 前端 :3000
cd frontend && npm run dev
```

改完后必跑的验证：
- **前端任何改动**：必须实际走完一次完整 5 阶段辩论流程（创建辩题→上传资料→5 个 phase）。类型检查/lint 不能替代。
- **后端豆包协议改动**：观察日志的 eventId 序列符合预期；关注 `[Doubao]` `[Doubao Voice]` `[Doubao TTS]` 前缀。
- **数据库 schema 改动**：删 `backend/data/debate.db` 重启验证空库流程，再用历史数据测试。
- **健康检查**：`curl -s http://localhost:3001/api/health`

## 目录约定

```
backend/src/
  app.js                # 入口
  routes/               # REST 路由（一个 resource 一个文件）
  services/
    doubaoAdapter.js    # 豆包二进制协议封装（外部不直接用 ws）
    debateService.js    # 5 阶段编排
    ragService.js       # TF-IDF 检索（自实现，零依赖）
    websocketService.js # 前端 ws 桥
  utils/                # 纯工具
backend/data/           # SQLite，运行时生成
backend/uploads/        # 用户上传，运行时生成
backend/.env            # 密钥，不进 git

frontend/src/
  pages/                # 路由页面
  services/api.js       # REST 封装
  utils/                # 纯函数工具（音频/编码）
shared/                 # 前后端共用常量（阶段名/时长，待补）
docs/                   # PRD、协议参考、调试笔记
```

新功能按职责落到上述目录。前后端共用的枚举/常量放 `shared/`，避免双份维护。

## 5 阶段辩论流程

| Phase | 名称 | 时长 | 谁先开口 |
|---|---|---|---|
| 1 | 正方立论 | 60s | 持正方者 |
| 2 | 反方立论 | 60s | 持反方者 |
| 3 | 双方对辩 | 240s | 正方先（AI=反方则用户先） |
| 4 | 反方结辩 | 60s | 持反方者 |
| 5 | 正方结辩 | 60s | 持正方者 |

phase 持久化在 `debates.current_phase`。`DebateService.activeDebates` 仅是内存缓存——任何 phase 切换都必须写库。

## 豆包协议事件 ID 速查

WebSocket: `wss://openspeech.bytedance.com/api/v3/realtime/dialogue`
二进制帧编解码：`backend/src/services/doubaoAdapter.js` 的 `encodeEvent` / `decodeEvent`

| ID | 方向 | 含义 |
|---|---|---|
| 1 / 2 | C→S | StartConnection / FinishConnection |
| 50 / 51 / 52 | S→C | ConnectionStarted / Failed / KeepAlive |
| 100 / 102 | C→S | StartSession / FinishSession |
| 150 / 152 / 153 | S→C | SessionStarted / Finished / Failed |
| 200 | C→S | 音频帧（PCM 16k，msgType=0b0010） |
| 400 | C→S | ASR 结束标记 |
| 451 / 459 | S→C | ASRResponse / ASREnded |
| 501 | C→S | ChatTextQuery |
| 550 / 553 / 559 | S→C | ChatResponse 流式文本 / Confirmed / ChatEnded |
| 350 / 351 | S→C | TTSSentenceStart / End |
| 352 | S→C | TTSResponse（OGG Opus 音频帧） |
| 359 | S→C | TTSEnded |
| 599 | S→C | DialogCommonError |

## 关键设计决策（不要绕过）

- **OGG Opus 流式播放用 AudioWorklet**：见 `DebateBattlePage.jsx` 的 `OggOpusStreamer`。不要降级到 `<audio>` 元素，多 chunk 会断裂。
- **AI 发言可中断**：每次启动 AI 流时新建 `AbortController`，存入 `activeAiStreams`。前端"结束 AI 发言"通过 `stop_ai_speech` 触发 abort。
- **RAG 是 TF-IDF**（零依赖）。换 embedding 时 `material_chunks.tf_vector` 字段语义会变,需迁移。
- **未配密钥自动回退 mock**：`DoubaoAdapter.mockMode` 是开发友好特性,不要删。
- **Phase 3 对辩 AI 反驳不重复入库用户发言**:用户消息已在 `handleUserSpeech` 入库，看 `generateRebuttalStream` 的 `recordUser: false`。

## 红线（先问我）

- 删除 `backend/data/debate.db` 或 `backend/uploads/*`（用户辩论数据）
- 改 `.env` 或把密钥写进任何被跟踪的文件
- 数据库 schema 变更（要写迁移脚本）
- 替换豆包为其他语音模型
- 升级 React / Vite / Express 主版本
- 任何向公网部署的操作

## 别做的事

- 别在 `frontend/utils` 塞业务代码——只放纯函数
- 别 mock 豆包接口让"测试通过"——找根因
- 别在没跑完整 5 阶段流程时声明"前端改动完成"
- 别把音频处理放主线程
- 文档/注释里不写相对时间（"昨天""下周"），写绝对日期

## 沟通

- 默认中文，代码/命令/日志/变量名用英文
- 结论先行，再给理由
- 模糊需求先给最合理方案再问
- 不谄媚，发现问题直接说
