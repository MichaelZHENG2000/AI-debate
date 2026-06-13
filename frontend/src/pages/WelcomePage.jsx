import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { welcomeApi } from '../services/api';
import { playOggAudio } from '../utils/audio';

function WelcomePage() {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [mockWarning, setMockWarning] = useState(false);
  const intervalRef = useRef(null);
  const audioRef = useRef(null);
  const cachedAudioRef = useRef(null);

  // 页面卸载时清理定时器和音频
  useEffect(() => {
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  async function handleGenerate() {
    const trimmed = text.trim();
    if (!trimmed) {
      setError('请输入欢迎语文本');
      return;
    }

    setLoading(true);
    setError('');
    setMockWarning(false);

    try {
      const result = await welcomeApi.tts(trimmed);

      if (result.mock) {
        setMockWarning(true);
        cachedAudioRef.current = null;
      } else {
        cachedAudioRef.current = result.audio;
        setMockWarning(false);
        startLoop(result.audio);
      }
    } catch (err) {
      setError(err.message || '语音生成失败');
    } finally {
      setLoading(false);
    }
  }

  function startLoop(audioBase64) {
    if (!audioBase64) return;

    // 先停止旧的定时器和音频
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }

    // 立即播放一次
    playOnce(audioBase64);

    // 每隔60秒播放一次
    intervalRef.current = setInterval(() => {
      playOnce(audioBase64);
    }, 60000);

    setIsPlaying(true);
  }

  function playOnce(audioBase64) {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    audioRef.current = playOggAudio(audioBase64);
  }

  function handleStop() {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setIsPlaying(false);
  }

  const styles = {
    container: { maxWidth: 600, margin: '0 auto', padding: '40px 20px' },
    backBtn: {
      background: 'none', border: 'none', color: '#4a90d9',
      cursor: 'pointer', fontSize: 15, marginBottom: 20, padding: 0
    },
    header: { textAlign: 'center', marginBottom: 30 },
    title: { fontSize: 24, fontWeight: 'bold', color: '#1a1a2e', marginBottom: 8 },
    subtitle: { fontSize: 14, color: '#888' },
    card: {
      background: '#fff', borderRadius: 16, padding: 30,
      boxShadow: '0 4px 20px rgba(0,0,0,0.08)'
    },
    group: { marginBottom: 20 },
    label: { display: 'block', fontSize: 15, fontWeight: '600', marginBottom: 10, color: '#333' },
    textarea: {
      width: '100%', padding: '14px 16px', fontSize: 15,
      border: '2px solid #e0e0e0', borderRadius: 10, outline: 'none',
      transition: 'border-color 0.2s', resize: 'vertical', minHeight: 120,
      fontFamily: 'inherit'
    },
    charCount: { textAlign: 'right', fontSize: 12, color: '#999', marginTop: 6 },
    actions: { display: 'flex', gap: 12, marginTop: 24 },
    btn: {
      flex: 1, padding: '14px', fontSize: 16, borderRadius: 12,
      cursor: 'pointer', border: 'none', fontWeight: '600'
    },
    primaryBtn: { background: '#4a90d9', color: '#fff' },
    stopBtn: { background: '#d32f2f', color: '#fff' },
    error: { color: '#d32f2f', fontSize: 14, marginTop: 12, textAlign: 'center' },
    warning: {
      background: '#fff3e0', color: '#f57c00', padding: '12px 16px',
      borderRadius: 10, fontSize: 14, marginTop: 16, textAlign: 'center'
    },
    status: {
      background: '#e8f5e9', color: '#388e3c', padding: '12px 16px',
      borderRadius: 10, fontSize: 14, marginTop: 16, textAlign: 'center',
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8
    },
    dot: {
      width: 8, height: 8, borderRadius: '50%', background: '#388e3c',
      animation: 'pulse 1.5s infinite'
    }
  };

  return (
    <div style={styles.container}>
      <button style={styles.backBtn} onClick={() => navigate('/')}>
        ← 返回首页
      </button>

      <div style={styles.header}>
        <h1 style={styles.title}>🔊 欢迎语模式</h1>
        <p style={styles.subtitle}>输入欢迎语，AI将每隔60秒自动播报</p>
      </div>

      <div style={styles.card}>
        <div style={styles.group}>
          <label style={styles.label}>欢迎语文本</label>
          <textarea
            style={styles.textarea}
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder="请输入欢迎语，例如：欢迎来到未来知声AI辩论系统，我是机器人声声，很高兴为您服务。"
            maxLength={1000}
            disabled={isPlaying || loading}
          />
          <div style={styles.charCount}>{text.trim().length} / 1000 字</div>
        </div>

        {error && <div style={styles.error}>{error}</div>}
        {mockWarning && (
          <div style={styles.warning}>
            ⚠️ 当前为模拟模式，未配置豆包API密钥，无法生成真实语音。
          </div>
        )}
        {isPlaying && (
          <div style={styles.status}>
            <span style={styles.dot}></span>
            正在循环播放中，每隔60秒自动播报
          </div>
        )}

        <div style={styles.actions}>
          {!isPlaying ? (
            <button
              style={{ ...styles.btn, ...styles.primaryBtn, opacity: loading ? 0.7 : 1 }}
              onClick={handleGenerate}
              disabled={loading}
            >
              {loading ? '生成中...' : '生成语音并播放'}
            </button>
          ) : (
            <button
              style={{ ...styles.btn, ...styles.stopBtn }}
              onClick={handleStop}
            >
              ⏹ 停止播放
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default WelcomePage;
