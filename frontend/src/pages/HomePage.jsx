import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { debateApi } from '../services/api';

function HomePage() {
  const navigate = useNavigate();
  const [debates, setDebates] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadDebates();
  }, []);

  async function loadDebates() {
    try {
      const data = await debateApi.list();
      setDebates(data || []);
    } catch {
      setDebates([]);
    } finally {
      setLoading(false);
    }
  }

  async function handleDelete(debateId, topic) {
    if (!window.confirm(`确定要删除辩论「${topic}」吗？\n删除后，该辩论的所有资料、发言记录和检索数据都将被永久清除，不可恢复。`)) {
      return;
    }
    try {
      await debateApi.delete(debateId);
      setDebates(prev => prev.filter(d => d.id !== debateId));
    } catch (err) {
      alert('删除失败: ' + err.message);
    }
  }

  const styles = {
    container: { maxWidth: 800, margin: '0 auto', padding: '40px 20px' },
    header: { textAlign: 'center', marginBottom: 40 },
    logo: { fontSize: 48, marginBottom: 10 },
    title: { fontSize: 32, fontWeight: 'bold', color: '#1a1a2e', marginBottom: 10 },
    subtitle: { fontSize: 16, color: '#666' },
    newBtn: {
      display: 'block', width: '100%', maxWidth: 400, margin: '0 auto 16px',
      padding: '16px 32px', fontSize: 18, fontWeight: 'bold',
      color: '#fff', background: '#4a90d9', border: 'none',
      borderRadius: 12, cursor: 'pointer', transition: 'all 0.3s'
    },
    welcomeBtn: {
      display: 'block', width: '100%', maxWidth: 400, margin: '0 auto 40px',
      padding: '12px 32px', fontSize: 16, fontWeight: '600',
      color: '#4a90d9', background: '#fff', border: '2px solid #4a90d9',
      borderRadius: 12, cursor: 'pointer', transition: 'all 0.3s'
    },
    section: { marginBottom: 30 },
    sectionTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 16, color: '#333' },
    card: {
      background: '#fff', borderRadius: 12, padding: 20, marginBottom: 12,
      boxShadow: '0 2px 8px rgba(0,0,0,0.08)', cursor: 'pointer',
      transition: 'all 0.2s', border: '1px solid #eee',
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      gap: 12
    },
    cardContent: { flex: 1, minWidth: 0 },
    cardTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 8, color: '#1a1a2e' },
    cardMeta: { fontSize: 13, color: '#888' },
    deleteBtn: {
      padding: '6px 14px', borderRadius: 8, border: '1px solid #ffcdd2',
      background: '#ffebee', color: '#c62828', fontSize: 13,
      cursor: 'pointer', fontWeight: '500', flexShrink: 0
    },
    empty: { textAlign: 'center', padding: 40, color: '#999' },
    badge: {
      display: 'inline-block', padding: '2px 10px', borderRadius: 12,
      fontSize: 12, marginLeft: 10
    }
  };

  const statusColors = {
    created: { bg: '#e3f2fd', color: '#1976d2', text: '待开始' },
    ongoing: { bg: '#fff3e0', color: '#f57c00', text: '进行中' },
    completed: { bg: '#e8f5e9', color: '#388e3c', text: '已结束' }
  };

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <div style={styles.logo}>🎙️</div>
        <h1 style={styles.title}>辩论AI系统</h1>
        <p style={styles.subtitle}>与AI进行实时语音辩论，提升你的辩论技巧</p>
      </div>

      <button
        style={styles.newBtn}
        onMouseOver={e => e.target.style.background = '#357abd'}
        onMouseOut={e => e.target.style.background = '#4a90d9'}
        onClick={() => navigate('/setup')}
      >
        + 新建辩论
      </button>

      <button
        style={styles.welcomeBtn}
        onClick={() => navigate('/welcome')}
      >
        🔊 进入欢迎语模式
      </button>

      <div style={styles.section}>
        <h2 style={styles.sectionTitle}>历史辩论</h2>
        {loading ? (
          <div style={styles.empty}>加载中...</div>
        ) : debates.length === 0 ? (
          <div style={styles.empty}>暂无历史辩论记录，点击上方按钮开始你的第一场辩论吧！</div>
        ) : (
          debates.map(d => {
            const status = statusColors[d.status] || statusColors.created;
            return (
              <div
                key={d.id}
                style={styles.card}
                onClick={() => {
                  if (d.status === 'created') navigate(`/upload/${d.id}`);
                  else if (d.status === 'ongoing') navigate(`/battle/${d.id}`);
                  else navigate(`/battle/${d.id}`);
                }}
              >
                <div style={styles.cardContent}>
                  <div style={styles.cardTitle}>
                    {d.topic}
                    <span style={{...styles.badge, background: status.bg, color: status.color}}>
                      {status.text}
                    </span>
                  </div>
                  <div style={styles.cardMeta}>
                    AI持方: {d.ai_position === 'positive' ? '正方' : '反方'} |
                    创建于: {new Date(d.created_at).toLocaleString()}
                  </div>
                </div>
                <button
                  style={styles.deleteBtn}
                  onClick={e => {
                    e.stopPropagation();
                    handleDelete(d.id, d.topic);
                  }}
                  title="删除辩论"
                >
                  删除
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export default HomePage;
