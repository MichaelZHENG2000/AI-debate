import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { debateApi } from '../services/api';
import { playOggAudio } from '../utils/audio';

class OggOpusStreamer {
  constructor(onDone) {
    this.decoder = null;
    this.audioCtx = null;
    this.worklet = null;
    this._initPromise = null;
    this._pendingFeeds = 0;
    this._endRequested = false;
    this._feedQueue = Promise.resolve();
    this._onDone = onDone;
  }

  async init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = this._doInit();
    return this._initPromise;
  }

  async _doInit() {
    try {
      console.log('[OggOpusStreamer] 开始初始化...');
      const { OggOpusDecoder } = await import('ogg-opus-decoder');
      this.decoder = new OggOpusDecoder();
      await this.decoder.ready;
      console.log('[OggOpusStreamer] opus-decoder 就绪');

      this.audioCtx = new AudioContext();
      // resume 推迟到 feed 中执行，确保在用户交互后激活

      const workletCode = `
        class PcmPlayer extends AudioWorkletProcessor {
          constructor() {
            super();
            this.buffers = [];
            this.ended = false;
            this.doneSent = false;
            this.port.onmessage = (e) => {
              if (e.data.type === 'pcm') {
                this.buffers.push(e.data.data);
              } else if (e.data.type === 'end') {
                this.ended = true;
              }
            };
          }

          process(inputs, outputs) {
            const out = outputs[0][0];
            let written = 0;

            while (written < out.length && this.buffers.length > 0) {
              const buf = this.buffers[0];
              const toCopy = Math.min(out.length - written, buf.length);
              for (let i = 0; i < toCopy; i++) {
                out[written + i] = buf[i];
              }
              written += toCopy;
              if (toCopy >= buf.length) {
                this.buffers.shift();
              } else {
                this.buffers[0] = buf.subarray(toCopy);
              }
            }

            for (let i = written; i < out.length; i++) {
              out[i] = 0;
            }

            if (this.ended && this.buffers.length === 0 && !this.doneSent) {
              this.doneSent = true;
              this.port.postMessage({ type: 'done' });
            }

            return this.buffers.length > 0 || !this.ended || !this.doneSent;
          }
        }
        registerProcessor('pcm-player', PcmPlayer);
      `;

      const blob = new Blob([workletCode], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      await this.audioCtx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);

      this.worklet = new AudioWorkletNode(this.audioCtx, 'pcm-player');
      this.worklet.connect(this.audioCtx.destination);

      this.worklet.port.onmessage = (e) => {
        if (e.data.type === 'done') {
          console.log('[OggOpusStreamer] 播放完成，自动关闭');
          this.close();
          if (this._onDone) this._onDone();
        }
      };

      console.log('[OggOpusStreamer] AudioWorklet 初始化完成');
    } catch (e) {
      console.error('[OggOpusStreamer] 初始化失败:', e);
      this._initPromise = null;
      throw e;
    }
  }

  async feed(base64Chunk) {
    this._pendingFeeds++;
    this._feedQueue = this._feedQueue.then(async () => {
      try {
        await this.init();

        // 确保 AudioContext 处于 running 状态
        if (this.audioCtx.state === 'suspended') {
          try {
            await this.audioCtx.resume();
            console.log('[OggOpusStreamer] AudioContext resumed');
          } catch (e) {
            console.warn('[OggOpusStreamer] AudioContext resume 失败，需要用户点击页面');
            return;
          }
        }

        const binary = atob(base64Chunk);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }

        try {
          const result = await this.decoder.decode(bytes);
          const { channelData, samplesDecoded, errors } = result;
          if (errors && errors.length > 0) {
            console.warn('[OggOpusStreamer] 解码器返回错误:', errors);
          }
          if (samplesDecoded > 0 && channelData.length > 0) {
            const pcm = new Float32Array(channelData[0].length);
            pcm.set(channelData[0]);
            this.worklet.port.postMessage({ type: 'pcm', data: pcm });
          } else {
            console.warn(`[OggOpusStreamer] 解码返回0样本, bytes=${bytes.length}, samplesDecoded=${samplesDecoded}, channelDataLen=${channelData.length}`);
          }
        } catch (e) {
          console.error('[OggOpusStreamer] OGG 解码失败:', e);
        }
      } catch (e) {
        console.error('[OggOpusStreamer] init 失败，跳过 feed');
      }
    });
    try {
      await this._feedQueue;
    } finally {
      this._pendingFeeds--;
      this._checkEndAndClose();
    }
  }

  end() {
    this._endRequested = true;
    this._checkEndAndClose();
  }

  hasEnded() {
    return this._endRequested;
  }

  close() {
    // 立即关闭，不等 pending feeds（用于下一段发言开始时清理旧的）
    if (this.audioCtx) {
      this.audioCtx.close();
    }
    this._initPromise = null;
  }

  _checkEndAndClose() {
    if (this._pendingFeeds > 0) return;

    if (this._endRequested && this.worklet) {
      this.worklet.port.postMessage({ type: 'end' });
      this._endRequested = false;
    }
  }
}

function int16ArrayToBase64(int16Array) {
  const bytes = new Uint8Array(int16Array.buffer);
  let binary = '';
  const chunkSize = 32768;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

function resampleFloat32(input, inputRate, outputRate) {
  if (inputRate === outputRate) return input;
  const ratio = inputRate / outputRate;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[idx] ?? 0;
    const b = input[idx + 1] ?? 0;
    output[i] = a + (b - a) * frac;
  }
  return output;
}

async function startPcmRecording({ onChunk } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const ctx = new AudioContext({ sampleRate: 16000 });
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const actualSampleRate = ctx.sampleRate;
  const chunks = [];
  const streaming = actualSampleRate === 16000;

  processor.onaudioprocess = (e) => {
    const input = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(input));

    if (streaming && onChunk) {
      const int16 = new Int16Array(input.length);
      for (let i = 0; i < input.length; i++) {
        int16[i] = Math.max(-32768, Math.min(32767, input[i] * 32767));
      }
      onChunk(int16);
    }

    e.outputBuffer.getChannelData(0).fill(0);
  };

  source.connect(processor);
  processor.connect(ctx.destination);

  return {
    stop: () => {
      source.disconnect(); processor.disconnect(); ctx.close();
      stream.getTracks().forEach(t => t.stop());

      if (!streaming) {
        const totalSamples = chunks.reduce((s, c) => s + c.length, 0);
        const merged = new Float32Array(totalSamples);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.length;
        }

        const resampled = actualSampleRate === 16000
          ? merged
          : resampleFloat32(merged, actualSampleRate, 16000);

        const int16 = new Int16Array(resampled.length);
        for (let i = 0; i < resampled.length; i++) {
          int16[i] = Math.max(-32768, Math.min(32767, resampled[i] * 32767));
        }

        return int16ArrayToBase64(int16);
      }
      return null;
    },
    streaming
  };
}

const PHASE_NAMES = {
  1: '正方立论',
  2: '反方立论',
  3: '双方对辩',
  4: '反方结辩',
  5: '正方结辩'
};

const PHASE_DURATIONS = {
  1: 60, 2: 60, 3: 240, 4: 60, 5: 60
};

function DebateBattlePage() {
  const { debateId } = useParams();
  const navigate = useNavigate();
  const wsRef = useRef(null);
  const timerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const audioRef = useRef(null);
  const oggStreamerRef = useRef(null);
  const recorderRef = useRef(null);
  const aiTextDoneRef = useRef(true);

  function maybeFinishAiSpeaking() {
    if (aiTextDoneRef.current && !oggStreamerRef.current) {
      setIsAiSpeaking(false);
    }
  }

  const [debate, setDebate] = useState(null);
  const [phase, setPhase] = useState(0);
  const [timeLeft, setTimeLeft] = useState(0);
  const [messages, setMessages] = useState([]);
  const [isListening, setIsListening] = useState(false);
  const [isAiSpeaking, setIsAiSpeaking] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('connecting');
  const [inputText, setInputText] = useState('');
  const [canUserSpeak, setCanUserSpeak] = useState(false);
  const [isRecording, setIsRecording] = useState(false);

  // 初始化WebSocket和辩论数据
  useEffect(() => {
    loadDebate();
    connectWebSocket();

    // 解锁音频上下文：浏览器要求 AudioContext 必须在用户交互中激活
    const unlockAudio = async () => {
      try {
        const ctx = new AudioContext();
        await ctx.resume();
        await ctx.close();
        document.removeEventListener('click', unlockAudio);
        console.log('[Audio] 音频上下文已解锁');
      } catch (e) {
        // ignore
      }
    };
    document.addEventListener('click', unlockAudio);

    return () => {
      if (wsRef.current) wsRef.current.close();
      if (timerRef.current) clearInterval(timerRef.current);
      document.removeEventListener('click', unlockAudio);
    };
  }, []);

  // 自动滚动到底部
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // 计时器
  useEffect(() => {
    if (phase >= 1 && phase <= 5) {
      const duration = PHASE_DURATIONS[phase];
      setTimeLeft(duration);

      timerRef.current = setInterval(() => {
        setTimeLeft(prev => {
          if (prev <= 1) {
            clearInterval(timerRef.current);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [phase]);

  async function loadDebate() {
    try {
      const data = await debateApi.get(debateId);
      setDebate(data);
      setPhase(data.current_phase);
    } catch {
      alert('辩论不存在');
      navigate('/');
    }
  }

  function connectWebSocket() {
    const ws = new WebSocket(`ws://localhost:3001/ws/debate`);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnectionStatus('connected');
      ws.send(JSON.stringify({ type: 'join', debateId }));
    };

    ws.onclose = () => {
      setConnectionStatus('disconnected');
    };

    ws.onerror = () => {
      setConnectionStatus('error');
    };

    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      handleWebSocketMessage(msg);
    };
  }

  function handleWebSocketMessage(msg) {
    switch (msg.type) {
      case 'connected':
        console.log('WebSocket已连接');
        break;

      case 'joined':
        setDebate(msg.data);
        setPhase(msg.data.current_phase);
        break;

      case 'phase_start':
        setPhase(msg.phase);
        setIsAiSpeaking(msg.speaker === 'AI');
        if (msg.speaker === 'AI') {
          aiTextDoneRef.current = false;
        }
        if (msg.speaker === 'USER') {
          setCanUserSpeak(true);
          const inputType = msg.phase === 1 || msg.phase === 2 ? '立论' : msg.phase === 3 ? '对辩' : '结辩';
          setMessages(prev => [...prev, {
            type: 'system',
            text: `第${msg.phase}阶段：${PHASE_NAMES[msg.phase]} - 该你发言了，请在下方输入你的${inputType}内容`
          }]);
        } else if (msg.speaker === 'AI') {
          setCanUserSpeak(false);
        } else if (msg.speaker === 'BOTH') {
          setCanUserSpeak(true);
          setMessages(prev => [...prev, {
            type: 'system',
            text: `第${msg.phase}阶段：${PHASE_NAMES[msg.phase]} - 自由对辩开始`
          }]);
        }
        break;

      case 'ai_speech_chunk':
        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last && last.type === 'ai' && !last.complete) {
            const updated = [...prev];
            updated[updated.length - 1] = { ...last, text: last.text + msg.text };
            return updated;
          }
          return [...prev, { type: 'ai', text: msg.text, complete: false }];
        });
        break;

      case 'ai_speech_end':
        aiTextDoneRef.current = true;
        maybeFinishAiSpeaking();
        setMessages(prev => {
          const updated = [...prev];
          if (updated.length > 0) {
            updated[updated.length - 1] = { ...updated[updated.length - 1], complete: true };
          }
          return updated;
        });
        break;

      case 'ai_speech_stopped':
        aiTextDoneRef.current = true;
        maybeFinishAiSpeaking();
        setMessages(prev => {
          const updated = [...prev];
          const lastAi = updated.slice().reverse().find(m => m.type === 'ai' && !m.complete);
          if (lastAi) {
            const idx = updated.indexOf(lastAi);
            updated[idx] = { ...lastAi, complete: true };
          }
          return updated;
        });
        break;

      case 'ai_rebuttal_chunk':
        setIsAiSpeaking(true);
        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last && last.type === 'ai' && !last.complete) {
            const updated = [...prev];
            updated[updated.length - 1] = { ...last, text: last.text + msg.text };
            return updated;
          }
          return [...prev, { type: 'ai', text: msg.text, complete: false }];
        });
        break;

      case 'ai_rebuttal_end':
        aiTextDoneRef.current = true;
        maybeFinishAiSpeaking();
        setMessages(prev => {
          const updated = [...prev];
          if (updated.length > 0) {
            updated[updated.length - 1] = { ...updated[updated.length - 1], complete: true };
          }
          return updated;
        });
        break;

      case 'asr_interim':
        // 实时识别字幕：更新或添加临时消息
        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last && last.type === 'asr_interim') {
            const updated = [...prev];
            updated[updated.length - 1] = { ...last, text: msg.text };
            return updated;
          }
          return [...prev, { type: 'asr_interim', text: msg.text }];
        });
        break;

      case 'asr_final':
        // 最终识别完成：移除临时字幕，实际消息由 user_speech_end 添加
        setMessages(prev => prev.filter(m => m.type !== 'asr_interim'));
        break;

      case 'user_speech_end':
        setMessages(prev => [...prev, { type: 'user', text: msg.text }]);
        break;

      case 'user_speech_recorded':
        setCanUserSpeak(false);
        setMessages(prev => [...prev, {
          type: 'system',
          text: msg.message || '发言已记录'
        }]);
        break;

      case 'phase_changed':
        setPhase(msg.phase);
        setMessages(prev => [...prev, {
          type: 'system',
          text: `进入第${msg.phase}阶段：${PHASE_NAMES[msg.phase]}`
        }]);
        break;

      case 'ai_audio':
        // 播放AI语音（完整OGG，用于对辩反驳）
        if (audioRef.current) {
          audioRef.current.pause();
        }
        audioRef.current = playOggAudio(msg.audio);
        break;

      case 'ai_audio_chunk':
        // 流式播放OGG chunk（立论/结辩）
        if (!oggStreamerRef.current || oggStreamerRef.current.hasEnded()) {
          if (oggStreamerRef.current) {
            oggStreamerRef.current.close();
          }
          const streamer = new OggOpusStreamer(() => {
            if (oggStreamerRef.current === streamer) {
              oggStreamerRef.current = null;
            }
            maybeFinishAiSpeaking();
          });
          oggStreamerRef.current = streamer;
        }
        oggStreamerRef.current.feed(msg.audio);
        break;

      case 'ai_audio_end':
        // OGG流结束：通知 streamer 数据已送完，等播放完成后自动关闭
        if (oggStreamerRef.current) {
          oggStreamerRef.current.end();
        }
        break;

      case 'debate_ended':
        setMessages(prev => [...prev, { type: 'system', text: '辩论已结束' }]);
        break;

      case 'error':
        console.error('服务器错误:', msg.message);
        setMessages(prev => [...prev, {
          type: 'system',
          text: `❌ 错误: ${msg.message}`
        }]);
        setIsAiSpeaking(false);
        break;
    }
  }

  function startPhase(p) {
    const position = p === 1 || p === 5 ? 'positive' : p === 2 || p === 4 ? 'negative' : null;
    wsRef.current?.send(JSON.stringify({
      type: 'start_phase',
      debateId,
      payload: { phase: p, position }
    }));
  }

  function nextPhase() {
    if (phase >= 5) {
      endDebate();
      return;
    }
    wsRef.current?.send(JSON.stringify({
      type: 'next_phase',
      debateId
    }));
    setTimeout(() => startPhase(phase + 1), 500);
  }

  function endDebate() {
    wsRef.current?.send(JSON.stringify({
      type: 'end_debate',
      debateId
    }));
    navigate('/');
  }

  function stopAiSpeaking() {
    // 停止本地音频播放
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (oggStreamerRef.current) {
      oggStreamerRef.current.close();
      oggStreamerRef.current = null;
    }
    setIsAiSpeaking(false);
    // 通知后端停止生成
    wsRef.current?.send(JSON.stringify({
      type: 'stop_ai_speech',
      debateId
    }));
  }

  async function toggleMicrophone() {
    // 非录音状态下，若当前环节不允许用户发言，直接忽略
    if (!isRecording && (phase === 0 || isAiSpeaking || (phase !== 3 && !canUserSpeak))) {
      return;
    }

    if (isRecording) {
      // 停止录音
      setIsRecording(false);
      setIsListening(false);
      console.log('[Mic] 停止录音, recorderRef.current=', !!recorderRef.current);
      if (recorderRef.current) {
        try {
          const base64Audio = recorderRef.current.stop();
          const wasStreaming = recorderRef.current.streaming;
          recorderRef.current = null;
          console.log('[Mic] 录音停止, wasStreaming=', wasStreaming);

          if (wasStreaming) {
            // 流式模式：发送结束标记触发最终识别
            wsRef.current?.send(JSON.stringify({
              type: 'asr_end',
              debateId
            }));
          } else if (base64Audio) {
            // 回退模式：走 REST API
            setMessages(prev => [...prev, { type: 'system', text: '🎤 识别中...' }]);
            const result = await debateApi.asr(debateId, base64Audio);
            console.log('[Mic] ASR结果:', result);
            const text = result.text;
            if (text && text.trim()) {
              wsRef.current?.send(JSON.stringify({
                type: 'user_speech',
                debateId,
                payload: { text, isEnd: true }
              }));
            } else {
              setMessages(prev => [...prev, { type: 'system', text: '⚠️ 未能识别到语音，请重试' }]);
            }
          } else {
            setMessages(prev => [...prev, { type: 'system', text: '⚠️ 录音时长太短，请重试' }]);
          }
        } catch (err) {
          console.error('语音识别失败:', err);
          setMessages(prev => [...prev, { type: 'system', text: '❌ 语音识别失败: ' + err.message }]);
        }
      } else {
        setMessages(prev => [...prev, { type: 'system', text: '⚠️ 录音器未初始化' }]);
      }
    } else {
      // 开始录音
      try {
        const recorder = await startPcmRecording({
          onChunk: (int16Array) => {
            if (wsRef.current?.readyState === WebSocket.OPEN) {
              const base64 = int16ArrayToBase64(int16Array);
              wsRef.current.send(JSON.stringify({
                type: 'asr_audio_chunk',
                debateId,
                payload: { audio: base64 }
              }));
            }
          }
        });
        recorderRef.current = recorder;
        setIsRecording(true);
        setIsListening(true);
        if (recorder.streaming) {
          setMessages(prev => [...prev, { type: 'system', text: '🎤 正在收听...松开后自动识别' }]);
        } else {
          setMessages(prev => [...prev, { type: 'system', text: '🎤 正在收听（非实时模式）...松开后自动识别' }]);
        }
      } catch (err) {
        console.error('无法访问麦克风:', err);
        setMessages(prev => [...prev, { type: 'system', text: '❌ 无法访问麦克风，请检查权限设置' }]);
      }
    }
  }

  function sendTextMessage() {
    if (!inputText.trim()) return;

    const text = inputText.trim();
    setInputText('');

    // 发送用户发言（气泡由后端返回的 user_speech_end 统一添加，避免重复）
    wsRef.current?.send(JSON.stringify({
      type: 'user_speech',
      debateId,
      payload: { text, isEnd: true }
    }));
  }

  function formatTime(seconds) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  const styles = {
    container: { maxWidth: 900, margin: '0 auto', padding: '20px', height: '100vh', display: 'flex', flexDirection: 'column' },
    header: {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '16px 20px', background: '#fff', borderRadius: 12,
      marginBottom: 16, boxShadow: '0 2px 8px rgba(0,0,0,0.08)'
    },
    topic: { fontSize: 16, fontWeight: 'bold', color: '#1a1a2e', flex: 1 },
    meta: { display: 'flex', gap: 16, alignItems: 'center' },
    badge: {
      padding: '4px 12px', borderRadius: 20, fontSize: 13, fontWeight: '600'
    },
    timer: { fontSize: 18, fontWeight: 'bold', color: timeLeft < 10 ? '#d32f2f' : '#333', fontFamily: 'monospace' },
    status: { fontSize: 12, padding: '4px 10px', borderRadius: 10 },
    main: { flex: 1, display: 'flex', gap: 16, overflow: 'hidden' },
    sidebar: { width: 200, background: '#fff', borderRadius: 12, padding: 16, boxShadow: '0 2px 8px rgba(0,0,0,0.08)' },
    phaseItem: {
      padding: '10px 14px', borderRadius: 8, marginBottom: 8,
      fontSize: 14, fontWeight: phase === 0 ? 'normal' : '500'
    },
    chatArea: { flex: 1, background: '#fff', borderRadius: 12, display: 'flex', flexDirection: 'column', boxShadow: '0 2px 8px rgba(0,0,0,0.08)' },
    messages: { flex: 1, overflow: 'auto', padding: 20 },
    message: { marginBottom: 16, maxWidth: '80%' },
    aiMessage: { alignSelf: 'flex-start', background: '#e3f2fd', padding: '12px 16px', borderRadius: '12px 12px 12px 4px', color: '#333' },
    userMessage: { alignSelf: 'flex-end', background: '#4a90d9', padding: '12px 16px', borderRadius: '12px 12px 4px 12px', color: '#fff', marginLeft: 'auto' },
    systemMessage: { textAlign: 'center', color: '#888', fontSize: 13, marginBottom: 12 },
    controls: {
      padding: 16, borderTop: '1px solid #eee',
      display: 'flex', gap: 12, alignItems: 'center'
    },
    micBtn: {
      width: 56, height: 56, borderRadius: '50%', border: 'none',
      fontSize: 24, cursor: 'pointer', transition: 'all 0.2s',
      background: isRecording ? '#d32f2f' : '#4a90d9', color: '#fff',
      display: 'flex', alignItems: 'center', justifyContent: 'center'
    },
    stopBtn: {
      padding: '12px 20px', background: '#d32f2f', color: '#fff',
      border: 'none', borderRadius: 10, fontSize: 15, cursor: 'pointer',
      fontWeight: '600'
    },
    textInput: {
      flex: 1, padding: '12px 16px', fontSize: 15,
      border: '2px solid #e0e0e0', borderRadius: 10, outline: 'none'
    },
    sendBtn: {
      padding: '12px 20px', background: '#4a90d9', color: '#fff',
      border: 'none', borderRadius: 10, fontSize: 15, cursor: 'pointer'
    },
    actionBtn: {
      padding: '10px 18px', borderRadius: 10, border: 'none',
      fontSize: 14, cursor: 'pointer', fontWeight: '600'
    },
    aiIndicator: {
      display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8
    },
    dot: {
      width: 8, height: 8, borderRadius: '50%', background: '#4a90d9',
      animation: 'pulse 1s infinite'
    }
  };

  if (!debate) {
    return <div style={{ textAlign: 'center', padding: 100 }}>加载中...</div>;
  }

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <div style={styles.topic}>{debate.topic}</div>
        <div style={styles.meta}>
          <span style={{...styles.badge, background: '#e3f2fd', color: '#1976d2'}}>
            AI: {debate.ai_position === 'positive' ? '正方' : '反方'}
          </span>
          {phase >= 1 && (
            <span style={{...styles.badge, background: '#fff3e0', color: '#f57c00'}}>
              {PHASE_NAMES[phase]}
            </span>
          )}
          {phase >= 1 && <span style={styles.timer}>{formatTime(timeLeft)}</span>}
          <span style={{
            ...styles.status,
            background: connectionStatus === 'connected' ? '#e8f5e9' : '#ffebee',
            color: connectionStatus === 'connected' ? '#388e3c' : '#d32f2f'
          }}>
            {connectionStatus === 'connected' ? '在线' : '离线'}
          </span>
        </div>
      </div>

      <div style={styles.main}>
        <div style={styles.sidebar}>
          <div style={{ fontSize: 14, fontWeight: 'bold', marginBottom: 16, color: '#666' }}>辩论流程</div>
          {[1, 2, 3, 4, 5].map(p => (
            <div key={p} style={{
              ...styles.phaseItem,
              background: phase === p ? '#e3f2fd' : '#f5f5f5',
              color: phase === p ? '#1976d2' : phase > p ? '#999' : '#666',
              textDecoration: phase > p ? 'line-through' : 'none'
            }}>
              {p}. {PHASE_NAMES[p]}
            </div>
          ))}

          <div style={{ marginTop: 24 }}>
            {phase === 0 && (
              <button
                style={{...styles.actionBtn, width: '100%', background: '#4a90d9', color: '#fff'}}
                onClick={() => startPhase(1)}
              >
                开始辩论
              </button>
            )}
            {phase >= 1 && phase < 5 && (
              <button
                style={{...styles.actionBtn, width: '100%', background: '#f0f0f0', color: '#666'}}
                onClick={nextPhase}
              >
                下一环节
              </button>
            )}
            {phase >= 1 && (
              <button
                style={{...styles.actionBtn, width: '100%', background: '#ffebee', color: '#d32f2f', marginTop: 8}}
                onClick={endDebate}
              >
                结束辩论
              </button>
            )}
          </div>
        </div>

        <div style={styles.chatArea}>
          <div style={styles.messages}>
            {messages.length === 0 && phase === 0 && (
              <div style={{ textAlign: 'center', padding: 60, color: '#999' }}>
                <div style={{ fontSize: 48, marginBottom: 16 }}>🎯</div>
                <div style={{ fontSize: 16, marginBottom: 8 }}>准备开始辩论</div>
                <div style={{ fontSize: 14 }}>点击左侧"开始辩论"按钮进入第1阶段</div>
              </div>
            )}

            {messages.map((msg, i) => (
              <div key={i} style={styles.message}>
                {msg.type === 'system' && (
                  <div style={styles.systemMessage}>{msg.text}</div>
                )}
                {msg.type === 'ai' && (
                  <div>
                    {i === 0 || messages[i-1]?.type !== 'ai' ? (
                      <div style={styles.aiIndicator}>
                        <span style={{ fontSize: 13, fontWeight: 'bold', color: '#1976d2' }}>🤖 AI</span>
                        {isAiSpeaking && !msg.complete && <span style={styles.dot}></span>}
                      </div>
                    ) : null}
                    <div style={styles.aiMessage}>{msg.text}</div>
                  </div>
                )}
                {msg.type === 'user' && (
                  <div style={styles.userMessage}>
                    <div style={{ fontSize: 12, marginBottom: 4, opacity: 0.8 }}>你</div>
                    {msg.text}
                  </div>
                )}
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>

          <div style={styles.controls}>
            <button
              style={{
                ...styles.micBtn,
                opacity: (!isRecording && (phase === 0 || isAiSpeaking || (phase !== 3 && !canUserSpeak))) ? 0.4 : 1,
                cursor: (!isRecording && (phase === 0 || isAiSpeaking || (phase !== 3 && !canUserSpeak))) ? 'not-allowed' : 'pointer'
              }}
              onClick={toggleMicrophone}
              title={isRecording ? '停止录音' : (phase === 0 ? '请先开始辩论' : isAiSpeaking ? 'AI正在发言' : (phase !== 3 && !canUserSpeak) ? '当前阶段不可发言' : '按住说话')}
            >
              {isRecording ? '⏹' : '🎤'}
            </button>

            {isAiSpeaking && (
              <button
                style={styles.stopBtn}
                onClick={stopAiSpeaking}
                title="停止AI发言"
              >
                结束AI发言
              </button>
            )}

            <input
              style={styles.textInput}
              value={inputText}
              onChange={e => setInputText(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && sendTextMessage()}
              placeholder={
                phase === 0 ? "请点击左侧开始辩论..." :
                phase === 3 ? "输入你的观点，按回车发送..." :
                canUserSpeak ? "该你发言了，请输入内容..." :
                "当前阶段不可发言"
              }
              disabled={phase !== 3 && !canUserSpeak}
            />

            <button
              style={{...styles.sendBtn, opacity: (phase !== 3 && !canUserSpeak) || !inputText.trim() ? 0.5 : 1}}
              onClick={sendTextMessage}
              disabled={(phase !== 3 && !canUserSpeak) || !inputText.trim()}
            >
              发送
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default DebateBattlePage;
