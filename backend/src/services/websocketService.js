const WebSocket = require('ws');
const DebateService = require('./debateService');

/**
 * WebSocket服务 - 处理实时语音辩论
 */
class WebSocketService {
  constructor(server, db) {
    this.wss = new WebSocket.Server({ server, path: '/ws/debate' });
    this.debateService = new DebateService(db);
    this.clients = new Map(); // debateId -> Set of WebSockets
    this.asrStreams = new Map(); // ws -> ASR stream controller
    this.activeAiStreams = new Map(); // ws -> AbortController

    this.wss.on('connection', (ws, req) => {
      console.log('WebSocket客户端连接');
      this.handleConnection(ws);
    });

    console.log('WebSocket服务已初始化，路径: /ws/debate');
  }

  handleConnection(ws) {
    let debateId = null;

    ws.on('message', async (message) => {
      try {
        const data = JSON.parse(message);
        await this.handleMessage(ws, data, debateId);
        if (data.debateId) debateId = data.debateId;
      } catch (err) {
        console.error('WebSocket消息处理错误:', err);
        ws.send(JSON.stringify({ type: 'error', message: err.message }));
      }
    });

    ws.on('close', () => {
      console.log('WebSocket客户端断开连接');
      if (debateId && this.clients.has(debateId)) {
        this.clients.get(debateId).delete(ws);
      }
      if (this.asrStreams.has(ws)) {
        this.asrStreams.get(ws).close();
        this.asrStreams.delete(ws);
      }
      if (this.activeAiStreams.has(ws)) {
        this.activeAiStreams.get(ws).abort();
        this.activeAiStreams.delete(ws);
      }
    });

    ws.on('error', (err) => {
      console.error('WebSocket错误:', err);
    });

    // 发送连接成功消息
    ws.send(JSON.stringify({ type: 'connected', message: '已连接至辩论服务器' }));
  }

  async handleMessage(ws, data, currentDebateId) {
    const { type, debateId, payload } = data;

    switch (type) {
      case 'join':
        await this.handleJoin(ws, debateId);
        break;

      case 'start_phase':
        await this.handleStartPhase(ws, debateId, payload);
        break;

      case 'user_speech':
        await this.handleUserSpeech(ws, debateId, payload);
        break;

      case 'next_phase':
        await this.handleNextPhase(ws, debateId);
        break;

      case 'end_debate':
        await this.handleEndDebate(ws, debateId);
        break;

      case 'asr_audio_chunk':
        await this.handleAsrAudioChunk(ws, debateId, payload);
        break;

      case 'asr_end':
        await this.handleAsrEnd(ws, debateId);
        break;

      case 'stop_ai_speech':
        await this.handleStopAiSpeech(ws, debateId);
        break;

      case 'ping':
        ws.send(JSON.stringify({ type: 'pong' }));
        break;

      default:
        ws.send(JSON.stringify({ type: 'error', message: '未知的消息类型: ' + type }));
    }
  }

  async handleJoin(ws, debateId) {
    if (!this.clients.has(debateId)) {
      this.clients.set(debateId, new Set());
    }
    this.clients.get(debateId).add(ws);

    const debate = await this.debateService.getDebate(debateId);
    ws.send(JSON.stringify({
      type: 'joined',
      debateId,
      data: debate
    }));
  }

  async handleStartPhase(ws, debateId, payload) {
    const { phase, position } = payload;

    // 更新数据库中的当前阶段
    await this.debateService.db.run(
      'UPDATE debates SET current_phase = ? WHERE id = ?',
      [phase, debateId]
    );

    const debate = await this.debateService.getDebate(debateId);

    if (!debate) {
      ws.send(JSON.stringify({ type: 'error', message: '辩论不存在' }));
      return;
    }

    const sendAiSpeech = async (speechPosition) => {
      const controller = new AbortController();
      this.activeAiStreams.set(ws, controller);

      try {
        ws.send(JSON.stringify({ type: 'phase_start', phase, speaker: 'AI' }));
        console.log(`[Phase ${phase}] AI开始生成${speechPosition === 'positive' ? '正方' : '反方'}发言...`);

        await this.debateService.generateSpeechStream(debateId, phase, speechPosition, {
          onTextChunk: (text) => {
            // 文本流式返回，立即推送给前端（字幕实时显示）
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({
                type: 'ai_speech_chunk',
                phase,
                text
              }));
            }
          },
          onAudioChunk: (audio) => {
            // 音频流式返回，收到每个 OGG chunk 立即推送给前端
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({
                type: 'ai_audio_chunk',
                phase,
                audio: audio.toString('base64')
              }));
            }
          },
          onComplete: (fullText) => {
            console.log(`[Phase ${phase}] AI发言完成，文本长度: ${fullText.length}`);
            this.activeAiStreams.delete(ws);

            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({
                type: 'ai_speech_end',
                phase,
                fullText
              }));
              ws.send(JSON.stringify({
                type: 'ai_audio_end',
                phase
              }));
            }
          },
          onError: (err) => {
            console.error(`[Phase ${phase}] AI发言失败:`, err.message);
            this.activeAiStreams.delete(ws);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({
                type: 'error',
                message: `AI发言生成失败: ${err.message}`
              }));
            }
          }
        }, controller.signal);
      } catch (err) {
        this.activeAiStreams.delete(ws);
        if (err.message === 'AI发言被用户中断') {
          console.log(`[Phase ${phase}] AI发言被用户中断`);
          return;
        }
        console.error(`[Phase ${phase}] AI发言生成失败:`, err);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: 'error',
            message: `AI发言生成失败: ${err.message}`
          }));
        }
      }
    };

    // Phase 1-2: 立论阶段
    if (phase === 1 || phase === 2) {
      const speechPosition = phase === 1 ? 'positive' : 'negative';

      if (debate.ai_position === speechPosition) {
        await sendAiSpeech(speechPosition);
      } else {
        ws.send(JSON.stringify({ type: 'phase_start', phase, speaker: 'USER' }));
      }
    }

    // Phase 3: 对辩阶段 - 正方先发言
    if (phase === 3) {
      if (debate.ai_position === 'positive') {
        // AI 是正方，正方先发言：反驳反方立论
        ws.send(JSON.stringify({ type: 'phase_start', phase, speaker: 'AI' }));

        const negativeMessages = await this.debateService.db.all(
          'SELECT * FROM messages WHERE debate_id = ? AND phase = ? ORDER BY created_at',
          [debateId, 2]
        );
        const negativeSpeech = negativeMessages.map(m => m.content).join('\n');

        console.log('[Phase 3] AI正方先发言，反驳反方立论...');

        const ctrlPhase3First = new AbortController();
        this.activeAiStreams.set(ws, ctrlPhase3First);

        try {
          await this.debateService.generateRebuttalStream(debateId, negativeSpeech, {
            onTextChunk: (chunk) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'ai_rebuttal_chunk', text: chunk }));
              }
            },
            onAudioChunk: (audio) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({
                  type: 'ai_audio_chunk',
                  phase: 3,
                  audio: audio.toString('base64')
                }));
              }
            },
            onComplete: (fullText) => {
              console.log(`[Phase 3] AI正方反驳完成，文本长度: ${fullText.length}`);
              this.activeAiStreams.delete(ws);
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'ai_rebuttal_end', fullText }));
                ws.send(JSON.stringify({ type: 'ai_audio_end', phase: 3 }));
                // 提示反方（用户）发言
                ws.send(JSON.stringify({ type: 'phase_start', phase: 3, speaker: 'USER' }));
              }
            },
            onError: (err) => {
              console.error(`[Phase 3] AI正方反驳失败:`, err.message);
              this.activeAiStreams.delete(ws);
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({
                  type: 'error',
                  message: `AI反驳生成失败: ${err.message}`
                }));
              }
            }
          }, { recordUser: false }, ctrlPhase3First.signal);
        } catch (err) {
          this.activeAiStreams.delete(ws);
          if (err.message === 'AI发言被用户中断') {
            console.log('[Phase 3] AI正方反驳被用户中断');
            return;
          }
          throw err;
        }
      } else {
        // AI 是反方，用户（正方）先发言
        ws.send(JSON.stringify({ type: 'phase_start', phase, speaker: 'USER' }));
      }
    }

    // Phase 4-5: 结辩阶段
    if (phase === 4 || phase === 5) {
      const speechPosition = phase === 4 ? 'negative' : 'positive';

      if (debate.ai_position === speechPosition) {
        await sendAiSpeech(speechPosition);
      } else {
        ws.send(JSON.stringify({ type: 'phase_start', phase, speaker: 'USER' }));
      }
    }
  }

  async handleUserSpeech(ws, debateId, payload) {
    const { text, isEnd } = payload;

    if (!isEnd) {
      // 实时语音转写中间结果
      ws.send(JSON.stringify({
        type: 'speech_recognition',
        text,
        isFinal: false
      }));
      return;
    }

    // 用户发言结束，先获取当前辩论阶段
    const debate = await this.debateService.getDebate(debateId);
    if (!debate) {
      ws.send(JSON.stringify({ type: 'error', message: '辩论不存在' }));
      return;
    }

    const currentPhase = debate.currentPhase;

    // 阶段校验：确保 phase 有效
    if (currentPhase == null || currentPhase < 1 || currentPhase > 5) {
      ws.send(JSON.stringify({
        type: 'error',
        message: '当前阶段无效，请先开始辩论环节（当前阶段: ' + (currentPhase ?? '未设置') + '）'
      }));
      return;
    }

    // 记录用户发言到数据库
    await this.debateService.db.run(
      'INSERT INTO messages (debate_id, phase, speaker, content) VALUES (?, ?, ?, ?)',
      [debateId, currentPhase, '用户', text]
    );

    ws.send(JSON.stringify({ type: 'user_speech_end', text }));

    // Phase 3（双方对辩）：每次用户发言都触发AI反驳（流式文本+音频）
    if (Number(currentPhase) === 3) {
      const ctrlPhase3Second = new AbortController();
      this.activeAiStreams.set(ws, ctrlPhase3Second);

      try {
        await this.debateService.generateRebuttalStream(debateId, text, {
          onTextChunk: (chunk) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({
                type: 'ai_rebuttal_chunk',
                text: chunk
              }));
            }
          },
          onAudioChunk: (audio) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({
                type: 'ai_audio_chunk',
                phase: currentPhase,
                audio: audio.toString('base64')
              }));
            }
          },
          onComplete: (fullText) => {
            console.log(`[Phase 3] AI反驳完成，文本长度: ${fullText.length}`);
            this.activeAiStreams.delete(ws);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({
                type: 'ai_rebuttal_end',
                fullText
              }));
              ws.send(JSON.stringify({
                type: 'ai_audio_end',
                phase: currentPhase
              }));
            }
          },
          onError: (err) => {
            console.error(`[Phase 3] AI反驳失败:`, err.message);
            this.activeAiStreams.delete(ws);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({
                type: 'error',
                message: `AI反驳生成失败: ${err.message}`
              }));
            }
          }
        }, { recordUser: false }, ctrlPhase3Second.signal);
      } catch (err) {
        this.activeAiStreams.delete(ws);
        if (err.message === 'AI发言被用户中断') {
          console.log('[Phase 3] AI反驳被用户中断');
          return;
        }
        console.error(`[Phase 3] AI反驳生成失败:`, err);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: 'error',
            message: `AI反驳生成失败: ${err.message}`
          }));
        }
      }
    } else {
      // Phase 1,2,4,5（立论/结辩）：只记录，不触发AI反驳
      ws.send(JSON.stringify({
        type: 'user_speech_recorded',
        phase: currentPhase,
        message: '发言已记录，可点击"下一环节"继续'
      }));
    }
  }

  async handleNextPhase(ws, debateId) {
    const result = await this.debateService.nextPhase(debateId);
    ws.send(JSON.stringify({
      type: 'phase_changed',
      ...result
    }));
  }

  async handleEndDebate(ws, debateId) {
    await this.debateService.db.run(
      'UPDATE debates SET status = ? WHERE id = ?',
      ['completed', debateId]
    );

    const history = await this.debateService.getHistory(debateId);
    ws.send(JSON.stringify({
      type: 'debate_ended',
      debateId,
      history
    }));
  }

  async handleStopAiSpeech(ws, debateId) {
    const controller = this.activeAiStreams.get(ws);
    if (controller) {
      controller.abort();
      this.activeAiStreams.delete(ws);
    }
    ws.send(JSON.stringify({ type: 'ai_speech_stopped' }));
  }

  async handleAsrAudioChunk(ws, debateId, payload) {
    const { audio } = payload;
    const audioBuffer = Buffer.from(audio, 'base64');

    if (!this.asrStreams.has(ws)) {
      const stream = this.debateService.doubao.createAsrStream({
        onInterim: (text) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'asr_interim', text }));
          }
        },
        onFinal: (text) => {
          this.asrStreams.delete(ws);
          // 复用现有用户发言处理逻辑：记录数据库、触发 AI 反驳
          this.handleUserSpeech(ws, debateId, { text, isEnd: true });
        },
        onError: (err) => {
          console.error('[ASR Stream] 错误:', err.message);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'error', message: err.message }));
          }
          this.asrStreams.delete(ws);
        }
      });
      this.asrStreams.set(ws, stream);
    }

    this.asrStreams.get(ws).writeAudio(audioBuffer);
  }

  async handleAsrEnd(ws, debateId) {
    const stream = this.asrStreams.get(ws);
    if (stream) {
      stream.endAudio();
    }
  }

  broadcast(debateId, message) {
    if (this.clients.has(debateId)) {
      const messageStr = JSON.stringify(message);
      this.clients.get(debateId).forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(messageStr);
        }
      });
    }
  }

  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

module.exports = WebSocketService;
