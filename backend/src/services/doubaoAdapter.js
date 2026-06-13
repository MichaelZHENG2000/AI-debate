const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');

/**
 * 豆包端到端实时语音大模型适配器
 * 基于官方文档实现 WebSocket 二进制协议通信
 * 文档地址：https://www.volcengine.com/docs/6561/196768
 *
 * 使用方式：
 * 1. 配置环境变量 DOUBAO_APP_ID 和 DOUBAO_ACCESS_KEY
 * 2. 若未配置，自动回退到模拟响应模式
 */
class DoubaoAdapter {
  constructor() {
    this.appId = process.env.DOUBAO_APP_ID || '';
    this.accessKey = process.env.DOUBAO_ACCESS_KEY || '';
    this.modelVersion = process.env.DOUBAO_MODEL_VERSION || '1.2.1.1'; // O2.0 默认
    this.speaker = process.env.DOUBAO_SPEAKER || 'zh_female_vv_jupiter_bigtts';
    this.wsUrl = 'wss://openspeech.bytedance.com/api/v3/realtime/dialogue';
    this.mockMode = !this.appId || !this.accessKey;
  }

  // ============================================================
  // 公共 API：辩论场景封装
  // ============================================================

  /**
   * 生成辩论发言（立论/结辩）
   * @param {string} topic - 辩题
   * @param {string} position - 'positive' | 'negative'
   * @param {number} phase - 1=正方立论, 2=反方立论, 4=反方结辩, 5=正方结辩
   * @param {string} materials - 参考材料文本
   * @returns {Promise<string>} AI发言文本
   */
  async generateSpeech(topic, position, phase, materials = '') {
    if (this.mockMode) {
      return this.mockGenerateSpeech(topic, position, phase);
    }

    const posText = position === 'positive' ? '正方' : '反方';
    let systemRole, query;

    if (phase === 1 || phase === 2) {
      systemRole = `你是一场辩论赛的${posText}辩手。\n辩题：${topic}\n${materials ? '参考材料：\n' + materials + '\n' : ''}请进行${posText}立论陈词。\n要求：\n1. 开场白必须是："大家好，我是搭载了未来知声AI辩论系统的机器人声声。"\n2. 提出2-3个核心论点\n3. 每个论点有论据支撑，适当展开，但不要过度展开\n4. 结尾总结\n5. 发言时长严格控制在50-60秒，字数严格控制在240-280字（含开场白）`;
      query = '请开始你的立论陈词，注意必须先说出指定开场白，控制总字数在240-280字之间。';
    } else {
      systemRole = `你是一场辩论赛的${posText}辩手。\n辩题：${topic}\n${materials ? '参考材料：\n' + materials + '\n' : ''}辩论已经进入尾声，请进行${posText}结辩陈词。\n要求：\n1. 总结我方核心论点\n2. 指出对方论证的不足\n3. 强调我方观点的正确性\n4. 有感染力的结尾\n5. 发言时长控制在50-60秒，字数必须达到350-450字，宁多勿少`;
      query = '请进行结辩陈词，注意充分展开总结和反驳，总字数不少于350字。';
    }

    console.log(`[Doubao] generateSpeech: 辩题=${topic}, 持方=${posText}, systemRole长度=${systemRole.length}`);

    return this.callDialogue({
      systemRole,
      query,
      botName: posText + '辩手'
    });
  }

  /**
   * 流式生成辩论发言（立论/结辩）——文本和音频并行返回
   * @param {string} topic - 辩题
   * @param {string} position - 'positive' | 'negative'
   * @param {number} phase - 1=正方立论, 2=反方立论, 4=反方结辩, 5=正方结辩
   * @param {string} materials - 参考材料文本
   * @param {object} callbacks - { onTextChunk, onAudioChunk, onComplete, onError }
   */
  async generateSpeechStream(topic, position, phase, materials, callbacks, context = '', signal = null) {
    if (this.mockMode) {
      const speech = this.mockGenerateSpeech(topic, position, phase);
      callbacks.onTextChunk(speech);
      callbacks.onComplete(speech);
      return;
    }

    const posText = position === 'positive' ? '正方' : '反方';
    let systemRole, query;

    if (phase === 1 || phase === 2) {
      systemRole = `你是一场辩论赛的${posText}辩手。\n辩题：${topic}\n${materials ? '参考材料：\n' + materials + '\n' : ''}请进行${posText}立论陈词。\n要求：\n1. 开场白必须是："大家好，我是搭载了未来知声AI辩论系统的机器人声声。"\n2. 提出2-3个核心论点\n3. 每个论点有论据支撑，适当展开，但不要过度展开\n4. 结尾总结\n5. 发言时长严格控制在50-60秒，字数严格控制在240-280字（含开场白）`;
      query = '请开始你的立论陈词，注意必须先说出指定开场白，控制总字数在240-280字之间。';
    } else {
      systemRole = `你是一场辩论赛的${posText}辩手。\n辩题：${topic}\n${materials ? '参考材料：\n' + materials + '\n' : ''}${context ? '本场辩论记录：\n' + context + '\n' : ''}辩论已经进入尾声，请进行${posText}结辩陈词。\n要求：\n1. 回顾双方立论和对辩环节中的核心观点与交锋\n2. 总结我方核心论点\n3. 指出对方论证的不足\n4. 强调我方观点的正确性\n5. 有感染力的结尾\n6. 发言时长控制在50-60秒，字数必须达到350-450字，宁多勿少`;
      query = '请进行结辩陈词，注意充分展开总结和反驳，总字数不少于350字。';
    }

    console.log(`[Doubao] generateSpeechStream: 辩题=${topic}, 持方=${posText}`);

    return this.callDialogueWithVoice({
      systemRole,
      query,
      botName: posText + '辩手'
    }, callbacks, signal);
  }

  /**
   * 生成反驳
   * @param {string} topic - 辩题
   * @param {string} aiPosition - AI持方 'positive' | 'negative'
   * @param {string} userSpeech - 用户发言内容
   * @param {string} context - 辩论上下文历史
   * @param {string} materials - 检索到的参考材料
   * @returns {Promise<string>} AI反驳文本
   */
  async generateRebuttal(topic, aiPosition, userSpeech, context = '', materials = '') {
    if (this.mockMode) {
      return this.mockGenerateRebuttal(topic, aiPosition, userSpeech);
    }

    const posText = aiPosition === 'positive' ? '正方' : '反方';
    const systemRole = `你是一场辩论赛的${posText}辩手。\n辩题：${topic}\n${materials ? '参考材料：\n' + materials + '\n' : ''}要求：\n1. 先认可对方合理之处\n2. 指出对方观点的漏洞或不足\n3. 提出我方的补充论据\n4. 保持逻辑清晰、有说服力\n5. 控制在45秒左右的发言时长（约220字）`;
    const query = context
      ? `辩论背景：${context}\n\n对方刚才说：${userSpeech}\n请针对对方的观点进行反驳。`
      : `对方刚才说：${userSpeech}\n请针对对方的观点进行反驳。`;

    return this.callDialogue({
      systemRole,
      query,
      botName: posText + '辩手'
    });
  }

  /**
   * 流式生成反驳（文本+音频并行返回）
   * @param {string} topic - 辩题
   * @param {string} aiPosition - AI持方 'positive' | 'negative'
   * @param {string} userSpeech - 用户发言内容
   * @param {string} context - 辩论上下文历史
   * @param {string} materials - 检索到的参考材料
   * @param {object} callbacks - { onTextChunk, onAudioChunk, onComplete, onError }
   */
  async generateRebuttalStream(topic, aiPosition, userSpeech, context, materials, callbacks, signal = null) {
    if (this.mockMode) {
      const rebuttal = this.mockGenerateRebuttal(topic, aiPosition, userSpeech);
      callbacks.onTextChunk(rebuttal);
      callbacks.onComplete(rebuttal);
      return;
    }

    const posText = aiPosition === 'positive' ? '正方' : '反方';
    const systemRole = `你是一场辩论赛的${posText}辩手。\n辩题：${topic}\n${materials ? '参考材料：\n' + materials + '\n' : ''}要求：\n1. 先认可对方合理之处\n2. 指出对方观点的漏洞或不足\n3. 提出我方的补充论据\n4. 保持逻辑清晰、有说服力\n5. 控制在45秒左右的发言时长（约220字）`;
    const query = context
      ? `辩论背景：${context}\n\n对方刚才说：${userSpeech}\n请针对对方的观点进行反驳。`
      : `对方刚才说：${userSpeech}\n请针对对方的观点进行反驳。`;

    console.log(`[Doubao] generateRebuttalStream: 辩题=${topic}, 持方=${posText}`);

    return this.callDialogueWithVoice({
      systemRole,
      query,
      botName: posText + '辩手'
    }, callbacks, signal);
  }

  /**
   * 文本转语音（TTS）
   * 将AI回复文本转换为音频流
   * @param {string} text - 待合成文本
   * @param {object} options - 配置选项
   * @returns {Promise<Buffer>} 音频数据（Opus格式）
   */
  async synthesizeSpeech(text, options = {}) {
    if (this.mockMode) {
      await this.delay(300);
      return { success: true, text, mock: true };
    }

    return this.callTTS({
      text,
      speaker: options.voiceType || this.speaker,
      speechRate: options.speechRate || 0,
      loudnessRate: options.loudnessRate || 0
    });
  }

  // ============================================================
  // 核心通信：WebSocket 二进制协议
  // ============================================================

  /**
   * 调用豆包对话API（文本模式）
   * 完整流程：连接 → StartConnection → StartSession → ChatTextQuery → ChatResponse → FinishSession → FinishConnection
   */
  async callDialogue({ systemRole, query, botName = 'AI辩手' }) {
    return new Promise((resolve, reject) => {
      const connectId = uuidv4();
      const sessionId = uuidv4();
      let responseText = '';
      let state = 'connecting';
      let timeout;

      const ws = new WebSocket(this.wsUrl, {
        headers: {
          'X-Api-App-Id': this.appId,
          'X-Api-Access-Key': this.accessKey,
          'X-Api-Resource-Id': 'volc.speech.dialog',
          'X-Api-App-Key': 'PlgvMymc7f3tQnJ6',
          'X-Api-Connect-Id': connectId
        }
      });

      const cleanup = () => {
        clearTimeout(timeout);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };

      timeout = setTimeout(() => {
        cleanup();
        reject(new Error('豆包API调用超时（30秒）'));
      }, 30000);

      ws.on('open', () => {
        console.log('[Doubao] WebSocket已连接，发送StartConnection...');
        // 发送 StartConnection (eventId=1)
        ws.send(this.encodeEvent(1, {}));
      });

      ws.on('message', (data) => {
        try {
          const event = this.decodeEvent(data);

          if (event.error) {
            console.warn(`[Doubao] 消息解码警告: ${event.error}, eventId=${event.eventId}, bufferLength=${data.length}`);
            return;
          }

          console.log(`[Doubao] 收到服务端事件: eventId=${event.eventId}, msgType=${event.messageType}, serialization=${event.serialization}`);
          if (event.payload && typeof event.payload === 'object') {
            console.log(`[Doubao] 事件payload:`, JSON.stringify(event.payload).substring(0, 200));
          }
          this.handleServerEvent(ws, event, sessionId, {
            systemRole, query, botName
          }, {
            onResponse: (text) => {
              console.log(`[Doubao] ChatResponse内容片段: ${text.substring(0, 80)}...`);
              responseText += text;
            },
            onComplete: () => {
              console.log(`[Doubao] 对话完成，总回复长度: ${responseText.length}`);
              cleanup();
              resolve(responseText.trim());
            },
            onError: (err) => {
              console.error('[Doubao] 对话错误:', err.message);
              cleanup();
              reject(err);
            }
          });
        } catch (err) {
          console.error('[Doubao] 处理消息错误:', err);
          cleanup();
          reject(err);
        }
      });

      ws.on('error', (err) => {
        cleanup();
        reject(new Error(`WebSocket错误: ${err.message}`));
      });

      ws.on('close', () => {
        if (state !== 'completed') {
          cleanup();
          // 如果已经有回复文本，即使连接异常关闭也返回
          if (responseText) {
            resolve(responseText.trim());
          } else {
            reject(new Error('WebSocket连接意外关闭'));
          }
        }
      });
    });
  }

  /**
   * 调用豆包TTS API
   * 发送ChatTTSText事件获取音频流
   */
  async callTTS({ text, speaker, speechRate = 0, loudnessRate = 0 }) {
    return new Promise((resolve, reject) => {
      const connectId = uuidv4();
      const sessionId = uuidv4();
      const audioChunks = [];
      let state = 'connecting';
      let timeout;

      const ws = new WebSocket(this.wsUrl, {
        headers: {
          'X-Api-App-Id': this.appId,
          'X-Api-Access-Key': this.accessKey,
          'X-Api-Resource-Id': 'volc.speech.dialog',
          'X-Api-App-Key': 'PlgvMymc7f3tQnJ6',
          'X-Api-Connect-Id': connectId
        }
      });

      const cleanup = () => {
        clearTimeout(timeout);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };

      timeout = setTimeout(() => {
        cleanup();
        reject(new Error('豆包TTS调用超时（30秒）'));
      }, 30000);

      ws.on('open', () => {
        ws.send(this.encodeEvent(1, {}));
      });

      ws.on('message', (data) => {
        try {
          const event = this.decodeEvent(data);

          if (event.error) {
            console.warn(`[Doubao TTS] 消息解码警告: ${event.error}, eventId=${event.eventId}`);
            return;
          }

          switch (event.eventId) {
            case 50: // ConnectionStarted
              // 发送 StartSession，配置TTS
              // system_role 强制模型只朗读用户输入的文本，不生成额外回复
              ws.send(this.encodeEvent(100, {
                tts: {
                  speaker,
                  audio_config: {
                    speech_rate: speechRate,
                    loudness_rate: loudnessRate
                  }
                },
                dialog: {
                  system_role: '你是复读机。你的唯一任务是重复用户说的每一句话，一字不差，不要添加、修改或评论任何内容。',
                  extra: {
                    input_mod: 'text',
                    model: this.modelVersion
                  }
                }
              }, sessionId));
              break;

            case 150: // SessionStarted
              // 发送 ChatTextQuery 触发TTS
              ws.send(this.encodeEvent(501, {
                content: text
              }, sessionId));
              break;

            case 550: // ChatResponse - 模型文本回复（TTS场景中忽略文本）
              break;

            case 350: // TTSSentenceStart
            case 351: // TTSSentenceEnd
              break;

            case 352: // TTSResponse - 音频数据
              if (event.rawPayload && event.rawPayload.length > 0) {
                audioChunks.push(event.rawPayload);
              }
              break;

            case 359: // TTSEnded
              // 音频合成完成
              ws.send(this.encodeEvent(102, {}, sessionId));
              break;

            case 152: // SessionFinished
              ws.send(this.encodeEvent(2, {}));
              ws.close();
              state = 'completed';
              cleanup();
              resolve(Buffer.concat(audioChunks));
              break;

            case 51: // ConnectionFailed
            case 153: // SessionFailed
            case 599: // DialogCommonError
              cleanup();
              reject(new Error(event.payload.error || event.payload.message || 'TTS调用失败'));
              break;

            case 52: // ConnectionKeepAlive
              break;
          }
        } catch (err) {
          cleanup();
          reject(err);
        }
      });

      ws.on('error', (err) => {
        cleanup();
        reject(err);
      });

      ws.on('close', () => {
        if (state !== 'completed') {
          cleanup();
          if (audioChunks.length > 0) {
            resolve(Buffer.concat(audioChunks));
          } else {
            reject(new Error('TTS连接意外关闭'));
          }
        }
      });
    });
  }

  /**
   * 调用豆包端到端实时语音API（文本+音频并行流式）
   * 在一个连接中同时获取ChatResponse文本和TTSResponse音频
   * 通过回调实时返回文本片段和音频片段，实现低延迟
   */
  async callDialogueWithVoice({ systemRole, query, botName = 'AI辩手' }, callbacks, signal = null) {
    const { onTextChunk, onAudioChunk, onComplete, onError } = callbacks;

    return new Promise((resolve, reject) => {
      const connectId = uuidv4();
      const sessionId = uuidv4();
      let responseText = '';
      let state = 'connecting';
      let timeout;

      const ws = new WebSocket(this.wsUrl, {
        headers: {
          'X-Api-App-Id': this.appId,
          'X-Api-Access-Key': this.accessKey,
          'X-Api-Resource-Id': 'volc.speech.dialog',
          'X-Api-App-Key': 'PlgvMymc7f3tQnJ6',
          'X-Api-Connect-Id': connectId
        }
      });

      const cleanup = () => {
        clearTimeout(timeout);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };

      if (signal) {
        signal.addEventListener('abort', () => {
          console.log('[Doubao Voice] 会话被外部中断');
          cleanup();
          onError(new Error('AI发言被用户中断'));
          reject(new Error('AI发言被用户中断'));
        });
      }

      let chatEnded = false;
      let ttsEnded = false;
      let audioChunkCount = 0;
      let audioTotalSize = 0;

      const maybeFinishSession = () => {
        if (chatEnded && ttsEnded && ws.readyState === WebSocket.OPEN) {
          console.log('[Doubao Voice] 对话和TTS均完成，发送FinishSession');
          ws.send(this.encodeEvent(102, {}, sessionId));
        }
      };

      // 扫描OGG chunk中的page flags，检测是否有EOS（End of Stream）
      const scanOggFlags = (buffer) => {
        const flags = [];
        for (let i = 0; i <= buffer.length - 27; i++) {
          if (buffer[i] === 0x4F && buffer[i+1] === 0x67 && buffer[i+2] === 0x67 && buffer[i+3] === 0x53) {
            const flag = buffer[i + 5];
            const bos = !!(flag & 0x02);
            const eos = !!(flag & 0x04);
            const granule = buffer.readBigInt64LE(i + 6);
            flags.push({ offset: i, bos, eos, granule: Number(granule) });
          }
        }
        return flags;
      };

      timeout = setTimeout(() => {
        cleanup();
        reject(new Error('豆包实时语音API调用超时（60秒）'));
      }, 60000);

      ws.on('open', () => {
        ws.send(this.encodeEvent(1, {}));
      });

      ws.on('message', (data) => {
        if (signal?.aborted) return;

        try {
          const event = this.decodeEvent(data);

          if (event.error) {
            console.warn(`[Doubao Voice] 消息解码警告: ${event.error}, eventId=${event.eventId}`);
            return;
          }

          switch (event.eventId) {
            case 50: // ConnectionStarted
              // 使用默认OGG Opus输出（音质更好）
              ws.send(this.encodeEvent(100, {
                tts: {
                  speaker: this.speaker
                },
                dialog: {
                  bot_name: botName,
                  system_role: systemRole,
                  speaking_style: '你是一位专业的辩论选手，逻辑清晰、论据充分、有说服力。',
                  extra: {
                    input_mod: 'text',
                    model: this.modelVersion,
                    strict_audit: false
                  }
                }
              }, sessionId));
              break;

            case 150: // SessionStarted
              ws.send(this.encodeEvent(501, {
                content: query
              }, sessionId));
              break;

            case 553: // ChatTextQueryConfirmed
              break;

            case 550: // ChatResponse - 模型文本回复（流式）
              if (event.payload && event.payload.content) {
                responseText += event.payload.content;
                onTextChunk(event.payload.content);
              }
              break;

            case 350: // TTSSentenceStart
            case 351: // TTSSentenceEnd
              break;

            case 352: // TTSResponse - 音频数据（流式）
              if (event.rawPayload && event.rawPayload.length > 0) {
                audioChunkCount++;
                audioTotalSize += event.rawPayload.length;
                const oggFlags = scanOggFlags(event.rawPayload);
                if (oggFlags.length > 0) {
                  const hasEos = oggFlags.some(f => f.eos);
                  const hasBos = oggFlags.some(f => f.bos);
                  if (hasEos || hasBos) {
                    console.log(`[Doubao Voice] Chunk #${audioChunkCount} OGG flags:`, oggFlags.map(f => `${f.bos ? 'BOS' : ''}${f.eos ? 'EOS' : ''}@${f.offset}`).join(', '));
                  }
                }
                onAudioChunk(event.rawPayload);
              }
              break;

            case 359: // TTSEnded
              console.log(`[Doubao Voice] TTSEnded, 已收集${audioChunkCount}个音频chunk, 总大小${audioTotalSize}bytes`);
              ttsEnded = true;
              maybeFinishSession();
              break;

            case 559: // ChatEnded
              console.log('[Doubao Voice] ChatEnded');
              chatEnded = true;
              maybeFinishSession();
              break;

            case 152: // SessionFinished
              ws.send(this.encodeEvent(2, {}));
              ws.close();
              state = 'completed';
              cleanup();
              console.log(`[Doubao Voice] SessionFinished, 文本长度:${responseText.length}, 音频chunks:${audioChunkCount}, 音频总大小:${audioTotalSize}bytes`);
              onComplete(responseText.trim());
              resolve(responseText.trim());
              break;

            case 51: // ConnectionFailed
            case 153: // SessionFailed
            case 599: // DialogCommonError
              cleanup();
              const err = new Error(
                event.payload.error || event.payload.message || `豆包API错误 (event=${event.eventId})`
              );
              onError(err);
              reject(err);
              break;

            case 52: // ConnectionKeepAlive
              break;

            default:
              console.log('[Doubao Voice] 未处理的事件:', event.eventId);
          }
        } catch (err) {
          cleanup();
          onError(err);
          reject(err);
        }
      });

      ws.on('error', (err) => {
        cleanup();
        onError(new Error(`WebSocket错误: ${err.message}`));
        reject(err);
      });

      ws.on('close', () => {
        if (state !== 'completed') {
          cleanup();
          if (responseText) {
            onComplete(responseText.trim());
            resolve(responseText.trim());
          } else {
            onError(new Error('WebSocket连接意外关闭'));
            reject(new Error('WebSocket连接意外关闭'));
          }
        }
      });
    });
  }

  /**
   * 调用豆包ASR API（音频文件识别）
   * 上传PCM音频，获取转写文本
   * @param {Buffer} audioBuffer - PCM音频数据（16kHz, mono, int16, little-endian）
   * @returns {Promise<string>} 转写文本
   */
  async callAsr(audioBuffer) {
    if (this.mockMode) {
      await this.delay(500);
      return '[模拟语音识别结果]';
    }

    return new Promise((resolve, reject) => {
      const connectId = uuidv4();
      const sessionId = uuidv4();
      let transcription = '';
      let state = 'connecting';
      let timeout;

      const ws = new WebSocket(this.wsUrl, {
        headers: {
          'X-Api-App-Id': this.appId,
          'X-Api-Access-Key': this.accessKey,
          'X-Api-Resource-Id': 'volc.speech.dialog',
          'X-Api-App-Key': 'PlgvMymc7f3tQnJ6',
          'X-Api-Connect-Id': connectId
        }
      });

      const cleanup = () => {
        clearTimeout(timeout);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };

      timeout = setTimeout(() => {
        cleanup();
        reject(new Error('豆包ASR调用超时（120秒）'));
      }, 120000);

      ws.on('open', () => {
        ws.send(this.encodeEvent(1, {}));
      });

      ws.on('message', (data) => {
        try {
          const event = this.decodeEvent(data);

          if (event.error) {
            console.warn(`[Doubao ASR] 消息解码警告: ${event.error}, eventId=${event.eventId}`);
            return;
          }

          switch (event.eventId) {
            case 50: // ConnectionStarted
              ws.send(this.encodeEvent(100, {
                asr: {
                  audio_info: {
                    format: 'raw',
                    sample_rate: 16000,
                    channel: 1,
                    bit_depth: 16
                  }
                },
                dialog: {
                  extra: {
                    input_mod: 'push_to_talk',
                    model: this.modelVersion
                  }
                }
              }, sessionId));
              break;

            case 150: // SessionStarted
              {
                const CHUNK_SIZE = 640; // 20ms @ 16kHz mono int16
                let offset = 0;

                const sendNextChunk = () => {
                  if (offset >= audioBuffer.length) {
                    if (ws.readyState === WebSocket.OPEN) {
                      ws.send(this.encodeEvent(400, {}, sessionId));
                    }
                    return;
                  }

                  const chunk = audioBuffer.slice(offset, offset + CHUNK_SIZE);
                  ws.send(this.encodeEvent(200, chunk, sessionId, 0b0010));
                  offset += CHUNK_SIZE;

                  setTimeout(sendNextChunk, 20);
                };

                sendNextChunk();
              }
              break;

            case 451: // ASRResponse
              if (event.payload && event.payload.results && event.payload.results.length > 0) {
                const result = event.payload.results[0];
                if (result.text) {
                  transcription += result.text;
                }
              }
              break;

            case 459: // ASREnded
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(this.encodeEvent(102, {}, sessionId));
              }
              break;

            case 152: // SessionFinished
              ws.send(this.encodeEvent(2, {}));
              ws.close();
              state = 'completed';
              cleanup();
              resolve(transcription.trim());
              break;

            case 51: // ConnectionFailed
            case 153: // SessionFailed
            case 599: // DialogCommonError
              cleanup();
              reject(new Error(event.payload?.error || event.payload?.message || 'ASR调用失败'));
              break;

            case 52: // ConnectionKeepAlive
              break;
          }
        } catch (err) {
          cleanup();
          reject(err);
        }
      });

      ws.on('error', (err) => {
        cleanup();
        reject(new Error(`WebSocket错误: ${err.message}`));
      });

      ws.on('close', () => {
        if (state !== 'completed') {
          cleanup();
          if (transcription) {
            resolve(transcription.trim());
          } else {
            reject(new Error('ASR连接意外关闭'));
          }
        }
      });
    });
  }

  /**
   * 创建流式ASR会话
   * 适用于边录音边识别的场景
   * @param {Object} callbacks - 回调函数
   * @param {Function} callbacks.onInterim - 中间识别结果回调
   * @param {Function} callbacks.onFinal - 最终识别结果回调
   * @param {Function} callbacks.onError - 错误回调
   * @returns {Object} { writeAudio(buffer), endAudio(), close() }
   */
  createAsrStream(callbacks) {
    const { onInterim, onFinal, onError } = callbacks;
    const connectId = uuidv4();
    const sessionId = uuidv4();
    let transcription = '';
    let state = 'connecting';
    let ws = null;
    let timeout;

    const cleanup = () => {
      clearTimeout(timeout);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    };

    timeout = setTimeout(() => {
      cleanup();
      onError(new Error('豆包ASR调用超时（300秒）'));
    }, 300000);

    ws = new WebSocket(this.wsUrl, {
      headers: {
        'X-Api-App-Id': this.appId,
        'X-Api-Access-Key': this.accessKey,
        'X-Api-Resource-Id': 'volc.speech.dialog',
        'X-Api-App-Key': 'PlgvMymc7f3tQnJ6',
        'X-Api-Connect-Id': connectId
      }
    });

    ws.on('open', () => {
      ws.send(this.encodeEvent(1, {}));
    });

    ws.on('message', (data) => {
      try {
        const event = this.decodeEvent(data);

        if (event.error) {
          console.warn(`[Doubao ASR Stream] 消息解码警告: ${event.error}, eventId=${event.eventId}`);
          return;
        }

        switch (event.eventId) {
          case 50: // ConnectionStarted
            ws.send(this.encodeEvent(100, {
              asr: {
                audio_info: {
                  format: 'raw',
                  sample_rate: 16000,
                  channel: 1,
                  bit_depth: 16
                }
              },
              dialog: {
                extra: {
                  input_mod: 'push_to_talk',
                  model: this.modelVersion
                }
              }
            }, sessionId));
            break;

          case 150: // SessionStarted
            // 连接就绪，等待 writeAudio
            break;

          case 451: // ASRResponse
            if (event.payload && event.payload.results && event.payload.results.length > 0) {
              const result = event.payload.results[0];
              if (result.text) {
                transcription += result.text;
                onInterim(transcription);
              }
            }
            break;

          case 459: // ASREnded
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(this.encodeEvent(102, {}, sessionId));
            }
            break;

          case 152: // SessionFinished
            ws.send(this.encodeEvent(2, {}));
            ws.close();
            state = 'completed';
            cleanup();
            onFinal(transcription.trim());
            break;

          case 51: // ConnectionFailed
          case 153: // SessionFailed
          case 599: // DialogCommonError
            cleanup();
            onError(new Error(event.payload?.error || event.payload?.message || 'ASR调用失败'));
            break;

          case 52: // ConnectionKeepAlive
            break;
        }
      } catch (err) {
        cleanup();
        onError(err);
      }
    });

    ws.on('error', (err) => {
      cleanup();
      onError(new Error(`WebSocket错误: ${err.message}`));
    });

    ws.on('close', () => {
      if (state !== 'completed') {
        cleanup();
        if (transcription) {
          onFinal(transcription.trim());
        } else {
          onError(new Error('ASR连接意外关闭'));
        }
      }
    });

    return {
      writeAudio: (audioBuffer) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        const CHUNK_SIZE = 640;
        for (let offset = 0; offset < audioBuffer.length; offset += CHUNK_SIZE) {
          const chunk = audioBuffer.slice(offset, offset + CHUNK_SIZE);
          ws.send(this.encodeEvent(200, chunk, sessionId, 0b0010));
        }
      },
      endAudio: () => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(this.encodeEvent(400, {}, sessionId));
        }
      },
      close: cleanup
    };
  }

  // ============================================================
  // 服务端事件处理
  // ============================================================

  handleServerEvent(ws, event, sessionId, config, callbacks) {
    const { onResponse, onComplete, onError } = callbacks;

    switch (event.eventId) {
      case 50: // ConnectionStarted
        // 发送 StartSession
        ws.send(this.encodeEvent(100, {
          tts: {
            speaker: this.speaker
          },
          dialog: {
            bot_name: config.botName,
            system_role: config.systemRole,
            speaking_style: '你是一位专业的辩论选手，逻辑清晰、论据充分、有说服力。',
            extra: {
              input_mod: 'text',
              model: this.modelVersion,
              strict_audit: false
            }
          }
        }, sessionId));
        break;

      case 150: // SessionStarted
        // 发送 ChatTextQuery
        ws.send(this.encodeEvent(501, {
          content: config.query
        }, sessionId));
        break;

      case 553: // ChatTextQueryConfirmed
        // 等待ChatResponse，无需操作
        break;

      case 550: // ChatResponse - 模型文本回复
        if (event.payload && event.payload.content) {
          onResponse(event.payload.content);
        }
        break;

      case 559: // ChatEnded - 模型回复结束
        // 结束会话
        ws.send(this.encodeEvent(102, {}, sessionId));
        break;

      case 152: // SessionFinished
        ws.send(this.encodeEvent(2, {}));
        ws.close();
        onComplete();
        break;

      case 51: // ConnectionFailed
      case 153: // SessionFailed
      case 599: // DialogCommonError
        onError(new Error(
          event.payload.error ||
          event.payload.message ||
          `豆包API错误 (event=${event.eventId})`
        ));
        break;

      // TTS相关事件（如果在对话流程中也需要处理）
      case 350: // TTSSentenceStart
      case 351: // TTSSentenceEnd
      case 352: // TTSResponse
      case 359: // TTSEnded
        // TTS事件在callTTS中单独处理
        break;

      // ASR相关事件
      case 450: // ASRInfo
        break;
      case 451: // ASRResponse - 语音识别结果
        if (event.payload && event.payload.results && event.payload.results.length > 0) {
          const result = event.payload.results[0];
          if (result.text) {
            console.log(`[Doubao] ASR识别结果: ${result.text}`);
            if (callbacks.onAsrResult) {
              callbacks.onAsrResult(result.text, result.is_interim);
            }
          }
        }
        break;
      case 459: // ASREnded
        break;

      // 连接保持/心跳事件
      case 52: // ConnectionKeepAlive (推测)
        break;

      default:
        console.log('[Doubao] 未处理的服务端事件:', event.eventId, event.payload);
    }
  }

  // ============================================================
  // 二进制协议：编码 / 解码
  // ============================================================

  /**
   * 编码客户端事件为二进制帧
   *
   * 协议格式：
   *   Header (4 bytes)
   *     Byte 0: Protocol Version(4bit) + Header Size(4bit) = 0x11
   *     Byte 1: Message Type(4bit) + Flags(4bit)
   *     Byte 2: Serialization(4bit) + Compression(4bit)
   *     Byte 3: Reserved(0x00)
   *   Optional:
   *     Event ID (4 bytes)
   *     Session ID Size (4 bytes) [Session事件]
   *     Session ID (variable) [Session事件]
   *   Payload Size (4 bytes)
   *   Payload (variable)
   */
  encodeEvent(eventId, payload, sessionId = null, msgType = 0b0001) {
    const isJson = typeof payload === 'object' && !Buffer.isBuffer(payload);
    const payloadBuffer = isJson
      ? Buffer.from(JSON.stringify(payload), 'utf-8')
      : (Buffer.isBuffer(payload) ? payload : Buffer.from(payload));

    // Header
    const flags = 0b0100;       // 携带 event ID
    const serialization = isJson ? 0b0001 : 0b0000;  // JSON / Raw
    const compression = 0b0000;  // 无压缩

    const header = Buffer.from([
      0x11,                                       // Protocol v1 + Header 4 bytes
      (msgType << 4) | flags,                     // Message Type + Flags
      (serialization << 4) | compression,         // Serialization + Compression
      0x00                                        // Reserved
    ]);

    // Event ID (4 bytes, big-endian)
    const eventBuffer = Buffer.alloc(4);
    eventBuffer.writeUInt32BE(eventId, 0);

    // Optional: Session ID (仅Session类事件)
    let optionalBuffer = eventBuffer;
    const isSessionEvent = eventId >= 100;

    if (isSessionEvent && sessionId) {
      const sidBuffer = Buffer.from(sessionId, 'utf-8');
      const sidSizeBuffer = Buffer.alloc(4);
      sidSizeBuffer.writeUInt32BE(sidBuffer.length, 0);
      optionalBuffer = Buffer.concat([optionalBuffer, sidSizeBuffer, sidBuffer]);
    }

    // Payload Size (4 bytes, big-endian)
    const payloadSizeBuffer = Buffer.alloc(4);
    payloadSizeBuffer.writeUInt32BE(payloadBuffer.length, 0);

    return Buffer.concat([header, optionalBuffer, payloadSizeBuffer, payloadBuffer]);
  }

  /**
   * 解码服务端二进制帧
   */
  decodeEvent(buffer) {
    if (!Buffer.isBuffer(buffer)) {
      buffer = Buffer.from(buffer);
    }

    let offset = 0;

    // Header (4 bytes)
    const protocolVersion = buffer[0] >> 4;
    const headerSize = buffer[0] & 0x0F;
    const messageType = buffer[1] >> 4;
    const flags = buffer[1] & 0x0F;
    const serialization = buffer[2] >> 4;
    const compression = buffer[2] & 0x0F;

    offset += 4;

    // 边界检查：至少要有4字节的Event ID
    if (buffer.length < offset + 4) {
      return { eventId: -1, payload: null, rawPayload: buffer, error: 'Buffer too short for eventId' };
    }

    // Event ID (4 bytes)
    const eventId = buffer.readUInt32BE(offset);
    offset += 4;

    // Session ID (仅Session类事件)
    let sessionId = null;
    if (eventId >= 100) {
      if (buffer.length < offset + 4) {
        return { eventId, payload: null, rawPayload: buffer, error: 'Buffer too short for sidSize' };
      }
      const sidSize = buffer.readUInt32BE(offset);
      offset += 4;
      if (sidSize > 0) {
        if (buffer.length < offset + sidSize) {
          return { eventId, payload: null, rawPayload: buffer, error: 'Buffer too short for sessionId' };
        }
        sessionId = buffer.slice(offset, offset + sidSize).toString('utf-8');
        offset += sidSize;
      }
    }

    // Payload Size (4 bytes)
    if (buffer.length < offset + 4) {
      return { eventId, sessionId, payload: null, rawPayload: buffer, error: 'Buffer too short for payloadSize' };
    }
    const payloadSize = buffer.readUInt32BE(offset);
    offset += 4;

    // Payload
    const rawPayload = buffer.slice(offset, Math.min(offset + payloadSize, buffer.length));

    let payload = null;
    if (serialization === 0b0001 && rawPayload.length > 0) {
      // JSON
      try {
        payload = JSON.parse(rawPayload.toString('utf-8'));
      } catch (e) {
        payload = rawPayload.toString('utf-8');
      }
    } else {
      payload = rawPayload;
    }

    return {
      protocolVersion,
      headerSize,
      messageType,
      flags,
      serialization,
      compression,
      eventId,
      sessionId,
      payload,
      rawPayload
    };
  }

  // ============================================================
  // 模拟数据（未配置API Key时回退）
  // ============================================================

  async mockGenerateSpeech(topic, position, phase) {
    await this.delay(800);
    const posText = position === 'positive' ? '正方' : '反方';

    if (phase === 1 || phase === 2) {
      return `大家好，我是搭载了未来知声AI辩论系统的机器人声声。\n\n评委、对方辩友，大家好！我方坚定${position === 'positive' ? '支持' : '反对'}"${topic}"这一观点。\n\n首先，从逻辑层面来看，这一观点${position === 'positive' ? '符合' : '不符合'}事物发展的客观规律。\n\n其次，从价值层面而言，${position === 'positive' ? '支持' : '反对'}这一观点能够${position === 'positive' ? '带来积极的社会效益' : '避免不可预见的负面后果'}。\n\n再者，从现实可行性角度分析，当前的条件${position === 'positive' ? '完全能够支撑' : '不足以支撑'}这一立场的实现。\n\n最后，从更深层次的价值取向来看，这一观点${position === 'positive' ? '代表了人类共同的价值观' : '与人类长期形成的价值共识相悖'}。\n\n综上所述，我方认为${topic}是${position === 'positive' ? '毋庸置疑的正确选择' : '不可取的'}。谢谢大家！`;
    } else {
      return `辩论即将结束，请允许我进行${posText}结辩。\n\n回顾整场辩论，我方始终围绕核心论点展开论证，逻辑清晰、论据充分。\n\n反观对方，其论证存在明显的逻辑漏洞和事实偏差，难以令人信服。\n\n我方坚信，真理越辩越明，而我方的立场正是这一真理的体现。\n\n最后，再次感谢评委和对方辩友，我方坚持${posText}立场！`;
    }
  }

  async mockGenerateRebuttal(topic, aiPosition, userSpeech) {
    await this.delay(600);
    const posText = aiPosition === 'positive' ? '正方' : '反方';
    return `对方辩友的发言确实有一定道理，但我们必须指出其中的问题。\n\n首先，对方的论证忽略了关键变量的影响，导致结论存在偏差。\n\n其次，我方认为对方的论据不够充分，缺乏足够的事实支撑。\n\n再者，从反向论证来看，我们可以举出大量反例证明对方观点的局限性。\n\n基于以上分析，我方坚持原有立场，并认为对方的论证难以成立。`;
  }

  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

module.exports = DoubaoAdapter;
