# 辩论AI系统 (AI Debate Helper)

实时语音辩论系统，对接豆包端到端实时语音大模型 2.0（火山引擎），支持 5 阶段完整辩论流程。

## 功能特性

- **辩题设置**：输入辩题，选择 AI 持方（正方/反方），用户自动持相反方
- **资料上传**：支持 PDF、Word、TXT、图片（OCR），单文件 ≤20MB，最多 10 个
- **RAG 检索**：上传资料自动切分并建立 TF-IDF 索引，AI 发言时按查询检索 Top-K 片段作为参考
- **5 阶段辩论流程**：正方立论 → 反方立论 → 双方对辩 → 反方结辩 → 正方结辩，每阶段计时
- **实时语音交互**：WebSocket 二进制协议直连豆包，文本与 OGG Opus 音频并行流式返回，前端 AudioWorklet 边收边播
- **流式 ASR**：浏览器麦克风 16kHz PCM 实时上传，豆包返回中间识别结果与最终文本
- **AI 发言可中断**：用户随时打断，后端 AbortController 即时停止生成
- **历史辩论管理**：首页查看所有辩论记录，可恢复、删除（级联清理资料和向量）
- **欢迎语模式**：独立 TTS 入口，循环播报欢迎语（默认 60s 间隔）

## 项目结构

```
AI_Debate_Helper/
├── backend/                          # Node.js 后端
│   ├── src/
│   │   ├── app.js                    # Express 入口 + WebSocket 挂载
│   │   ├── routes/
│   │   │   ├── debateRoutes.js       # 辩论 CRUD + ASR
│   │   │   ├── materialRoutes.js     # 资料上传/解析/RAG 入库
│   │   │   └── welcomeRoutes.js      # 欢迎语 TTS
│   │   ├── services/
│   │   │   ├── doubaoAdapter.js      # 豆包 WebSocket 二进制协议封装
│   │   │   ├── debateService.js      # 5 阶段编排
│   │   │   ├── ragService.js         # TF-IDF 检索（自实现，零依赖）
│   │   │   └── websocketService.js   # 前端 WebSocket 桥
│   │   └── utils/
│   │       └── database.js           # SQLite 封装
│   ├── data/                         # SQLite 数据库（运行时生成）
│   ├── uploads/                      # 上传文件（运行时生成）
│   ├── .env                          # 豆包密钥（不进 git）
│   └── package.json
├── frontend/                         # React + Vite 前端
│   ├── src/
│   │   ├── pages/
│   │   │   ├── HomePage.jsx          # 首页：历史辩论列表
│   │   │   ├── TopicSetupPage.jsx    # 辩题设置
│   │   │   ├── MaterialUploadPage.jsx # 资料上传
│   │   │   ├── DebateBattlePage.jsx  # 对辩主页（含 OggOpusStreamer）
│   │   │   └── WelcomePage.jsx       # 欢迎语 TTS 模式
│   │   ├── services/api.js           # REST 封装
│   │   ├── utils/audio.js            # OGG 一次性播放
│   │   ├── App.jsx
│   │   └── main.jsx
│   ├── index.html
│   ├── vite.config.js
│   └── package.json
├── shared/                           # 前后端共用常量（预留）
├── docs/                             # PRD、协议参考、调试笔记
├── CLAUDE.md                         # Claude 协作规则
└── README.md
```

## 快速开始

### 环境要求

- Node.js >= 16
- npm 或 yarn
- 火山引擎豆包 APP_ID 和 ACCESS_KEY（[控制台](https://console.volcengine.com/speech/) 获取，未配置时自动回退到 mock 模式）

### 配置环境变量

`backend/.env`：

```bash
DOUBAO_APP_ID=your_app_id
DOUBAO_ACCESS_KEY=your_access_key
DOUBAO_MODEL_VERSION=1.2.1.1                   # O2.0 默认
DOUBAO_SPEAKER=zh_female_vv_jupiter_bigtts     # 默认音色
PORT=3001
```

> ⚠️ `.env` 含密钥，不要提交到 git。

### 安装依赖

```bash
cd backend && npm install
cd ../frontend && npm install
```

### 启动服务

```bash
# 后端 :3001
cd backend && npm start          # 或 npm run dev（nodemon 热重载）

# 前端 :3000
cd frontend && npm run dev
```

访问 http://localhost:3000

## 技术栈

| 层级 | 技术 |
|------|------|
| 前端 | React 18 + Vite 5 + React Router 6 + ogg-opus-decoder（AudioWorklet 流式解码） |
| 后端 | Node.js + Express + ws (WebSocket) + Multer |
| 数据库 | SQLite（开发） |
| AI 模型 | 豆包端到端实时语音大模型 2.0（火山引擎，自定义 WebSocket 二进制协议） |
| 文档解析 | pdf-parse + mammoth + tesseract.js |
| 检索 | 自实现 TF-IDF + 余弦相似度 |

## API 接口

### 辩论

| 方法 | 路径 | 说明 |
|------|------|------|
| GET    | /api/debate                  | 获取辩论列表（最近 50 条） |
| POST   | /api/debate/create           | 创建辩论 |
| POST   | /api/debate/:id/start        | 开始辩论 |
| GET    | /api/debate/:id              | 获取辩论详情 |
| POST   | /api/debate/:id/next-phase   | 进入下一阶段 |
| GET    | /api/debate/:id/history      | 获取发言历史 |
| POST   | /api/debate/:id/asr          | 一次性 ASR（base64 PCM 16k） |
| DELETE | /api/debate/:id              | 删除辩论（级联清理资料/消息/向量） |

### 资料

| 方法 | 路径 | 说明 |
|------|------|------|
| POST   | /api/material/upload         | 上传辩论资料（multipart，自动解析+切分入索引） |
| GET    | /api/material/:debateId      | 获取资料列表 |
| DELETE | /api/material/:id            | 删除单个资料（级联清理 chunks） |

### 欢迎语

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | /api/welcome/tts             | 文本转 OGG Opus 语音 |

### WebSocket

`ws://localhost:3001/ws/debate`，消息类型：
- 客→服：`join` / `start_phase` / `user_speech` / `next_phase` / `end_debate` / `asr_audio_chunk` / `asr_end` / `stop_ai_speech` / `ping`
- 服→客：`phase_start` / `ai_speech_chunk` / `ai_speech_end` / `ai_audio_chunk` / `ai_audio_end` / `ai_rebuttal_chunk` / `ai_rebuttal_end` / `asr_interim` / `user_speech_end` / `user_speech_recorded` / `phase_changed` / `debate_ended` / `error` / `pong`

## 数据库表

- `debates` — 辩论会话（topic / ai_position / current_phase / status）
- `materials` — 上传文件元信息和提取后的全文
- `messages` — 辩论发言记录（按 phase 分类）
- `material_chunks` — RAG 切分后的片段 + TF-IDF 向量（JSON 存储）

## 生产部署清单

1. SQLite → MySQL（替换 `backend/src/utils/database.js`）
2. 上传目录 → 对象存储（OSS/S3）
3. 配置 HTTPS + WSS（Nginx 反代 wss → ws://app:3001）
4. `DOUBAO_APP_ID` / `DOUBAO_ACCESS_KEY` 通过环境变量或密钥管理服务注入，不写入镜像
5. 进程守护（pm2 / systemd），日志收敛到文件或日志服务
6. 前端 `npm run build` 后用 Nginx 托管静态产物，`/api` 和 `/ws` 反代到后端

## 注意事项

- `DOUBAO_APP_ID` 或 `DOUBAO_ACCESS_KEY` 缺失时，`DoubaoAdapter` 自动进入 mock 模式，返回硬编码示例文本，不产生真实音频。日志看不到 `[Doubao]` 前缀即说明在 mock 模式。
- OGG Opus 流式播放依赖浏览器的 `AudioWorklet` 和 `AudioContext.resume()`，首次播放前需要至少一次用户点击解锁——前端已在页面挂载时绑定全局 `click` 解锁。
- 浏览器若不支持 16kHz `AudioContext`，麦克风采集会回退到本地重采样后的一次性上传模式（停止录音后才识别），实时字幕会消失。
- `material_chunks.tf_vector` 存的是 JSON 序列化的稀疏向量，不是 embedding。后续若换为向量检索需要写迁移脚本。
- 删除辩论会**永久清除**对应的资料文件、消息记录、检索索引，无回收站。
