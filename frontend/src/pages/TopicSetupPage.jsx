import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { debateApi } from '../services/api';

function TopicSetupPage() {
  const navigate = useNavigate();
  const [topic, setTopic] = useState('');
  const [aiPosition, setAiPosition] = useState('positive');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const trimmed = topic.trim();
    if (!trimmed || trimmed.length < 5 || trimmed.length > 100) {
      setError('辩题长度必须在5-100字之间');
      return;
    }

    setLoading(true);
    try {
      const debate = await debateApi.create(trimmed, aiPosition);
      navigate(`/upload/${debate.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const styles = {
    container: { maxWidth: 600, margin: '0 auto', padding: '40px 20px' },
    header: { marginBottom: 30 },
    backBtn: {
      background: 'none', border: 'none', color: '#4a90d9',
      cursor: 'pointer', fontSize: 15, marginBottom: 20, padding: 0
    },
    title: { fontSize: 24, fontWeight: 'bold', color: '#1a1a2e' },
    form: { background: '#fff', borderRadius: 16, padding: 30, boxShadow: '0 4px 20px rgba(0,0,0,0.08)' },
    group: { marginBottom: 24 },
    label: { display: 'block', fontSize: 15, fontWeight: '600', marginBottom: 10, color: '#333' },
    input: {
      width: '100%', padding: '14px 16px', fontSize: 15,
      border: '2px solid #e0e0e0', borderRadius: 10, outline: 'none',
      transition: 'border-color 0.2s'
    },
    charCount: { textAlign: 'right', fontSize: 12, color: '#999', marginTop: 6 },
    options: { display: 'flex', gap: 16 },
    option: {
      flex: 1, padding: '14px 20px', borderRadius: 10,
      border: '2px solid #e0e0e0', cursor: 'pointer', textAlign: 'center',
      transition: 'all 0.2s', fontSize: 15
    },
    optionActive: {
      borderColor: '#4a90d9', background: '#e3f2fd', color: '#1976d2', fontWeight: 'bold'
    },
    submitBtn: {
      width: '100%', padding: '16px', fontSize: 17, fontWeight: 'bold',
      color: '#fff', background: '#4a90d9', border: 'none',
      borderRadius: 12, cursor: 'pointer', marginTop: 10
    },
    error: { color: '#d32f2f', fontSize: 14, marginTop: 10, textAlign: 'center' },
    note: { fontSize: 13, color: '#888', marginTop: 20, textAlign: 'center' }
  };

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <button style={styles.backBtn} onClick={() => navigate('/')}>
          ← 返回首页
        </button>
        <h1 style={styles.title}>设置辩题</h1>
      </div>

      <form style={styles.form} onSubmit={handleSubmit}>
        <div style={styles.group}>
          <label style={styles.label}>辩论题目</label>
          <input
            style={styles.input}
            value={topic}
            onChange={e => setTopic(e.target.value)}
            placeholder="请输入辩论题目，如：人工智能是否会取代人类工作"
            maxLength={100}
          />
          <div style={styles.charCount}>{topic.trim().length} / 100 字</div>
        </div>

        <div style={styles.group}>
          <label style={styles.label}>AI持方（你自动持相反方）</label>
          <div style={styles.options}>
            <div
              style={{
                ...styles.option,
                ...(aiPosition === 'positive' ? styles.optionActive : {})
              }}
              onClick={() => setAiPosition('positive')}
            >
              🟢 正方（支持）
            </div>
            <div
              style={{
                ...styles.option,
                ...(aiPosition === 'negative' ? styles.optionActive : {})
              }}
              onClick={() => setAiPosition('negative')}
            >
              🔴 反方（反对）
            </div>
          </div>
        </div>

        {error && <div style={styles.error}>{error}</div>}

        <button
          type="submit"
          style={{
            ...styles.submitBtn,
            opacity: loading ? 0.7 : 1,
            cursor: loading ? 'not-allowed' : 'pointer'
          }}
          disabled={loading}
        >
          {loading ? '创建中...' : '下一步：上传资料 →'}
        </button>

        <div style={styles.note}>辩题设置后，你可以上传辩论参考资料，也可以跳过直接开始</div>
      </form>
    </div>
  );
}

export default TopicSetupPage;
