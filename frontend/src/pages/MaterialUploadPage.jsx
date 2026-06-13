import React, { useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { materialApi } from '../services/api';

function MaterialUploadPage() {
  const { debateId } = useParams();
  const navigate = useNavigate();
  const [files, setFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    setDragOver(false);
    const dropped = Array.from(e.dataTransfer.files);
    addFiles(dropped);
  }, []);

  const handleFileSelect = useCallback((e) => {
    const selected = Array.from(e.target.files);
    addFiles(selected);
    e.target.value = '';
  }, []);

  function addFiles(newFiles) {
    setError('');
    const valid = [];
    const allowed = ['.pdf', '.doc', '.docx', '.txt', '.jpg', '.jpeg', '.png'];

    for (const file of newFiles) {
      const ext = '.' + file.name.split('.').pop().toLowerCase();
      if (!allowed.includes(ext)) {
        setError(`不支持的文件类型: ${file.name}`);
        continue;
      }
      if (file.size > 20 * 1024 * 1024) {
        setError(`文件过大: ${file.name} (最大20MB)`);
        continue;
      }
      valid.push(file);
    }

    setFiles(prev => {
      const combined = [...prev, ...valid];
      if (combined.length > 10) {
        setError('最多上传10个文件');
        return combined.slice(0, 10);
      }
      return combined;
    });
  }

  function removeFile(index) {
    setFiles(prev => prev.filter((_, i) => i !== index));
  }

  async function handleUpload() {
    if (files.length === 0) {
      navigate(`/battle/${debateId}`);
      return;
    }

    setUploading(true);
    setError('');
    try {
      await materialApi.upload(debateId, files);
      navigate(`/battle/${debateId}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  const styles = {
    container: { maxWidth: 600, margin: '0 auto', padding: '40px 20px' },
    backBtn: {
      background: 'none', border: 'none', color: '#4a90d9',
      cursor: 'pointer', fontSize: 15, marginBottom: 20, padding: 0
    },
    title: { fontSize: 24, fontWeight: 'bold', color: '#1a1a2e', marginBottom: 8 },
    subtitle: { fontSize: 14, color: '#888', marginBottom: 24 },
    dropZone: {
      border: `2px dashed ${dragOver ? '#4a90d9' : '#ccc'}`,
      borderRadius: 16, padding: '40px 20px', textAlign: 'center',
      background: dragOver ? '#e3f2fd' : '#fff',
      transition: 'all 0.2s', cursor: 'pointer', marginBottom: 20
    },
    dropIcon: { fontSize: 40, marginBottom: 12 },
    fileInput: { display: 'none' },
    fileList: { marginBottom: 20 },
    fileItem: {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '12px 16px', background: '#fff', borderRadius: 10,
      marginBottom: 8, boxShadow: '0 1px 4px rgba(0,0,0,0.06)'
    },
    fileName: { fontSize: 14, color: '#333', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    fileSize: { fontSize: 12, color: '#888', marginLeft: 10, marginRight: 10 },
    removeBtn: {
      background: 'none', border: 'none', color: '#d32f2f',
      cursor: 'pointer', fontSize: 18, padding: '0 4px'
    },
    actions: { display: 'flex', gap: 12 },
    btn: {
      flex: 1, padding: '14px', fontSize: 16, borderRadius: 12,
      cursor: 'pointer', border: 'none', fontWeight: '600'
    },
    skipBtn: { background: '#f0f0f0', color: '#666' },
    startBtn: { background: '#4a90d9', color: '#fff' },
    error: { color: '#d32f2f', fontSize: 14, marginBottom: 16, textAlign: 'center' }
  };

  return (
    <div style={styles.container}>
      <button style={styles.backBtn} onClick={() => navigate('/setup')}>
        ← 返回设置
      </button>
      <h1 style={styles.title}>上传辩论资料</h1>
      <p style={styles.subtitle}>上传文档或图片作为AI辩论的参考资料（可选，最多10个）</p>

      {error && <div style={styles.error}>{error}</div>}

      <div
        style={styles.dropZone}
        onDragOver={e => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => document.getElementById('fileInput').click()}
      >
        <div style={styles.dropIcon}>📁</div>
        <div style={{ fontSize: 15, color: '#666', marginBottom: 8 }}>
          点击或拖拽文件到此处上传
        </div>
        <div style={{ fontSize: 12, color: '#999' }}>
          支持 PDF、Word、TXT、JPG、PNG，单个文件 ≤ 20MB
        </div>
      </div>

      <input
        id="fileInput"
        type="file"
        multiple
        style={styles.fileInput}
        onChange={handleFileSelect}
        accept=".pdf,.doc,.docx,.txt,.jpg,.jpeg,.png"
      />

      {files.length > 0 && (
        <div style={styles.fileList}>
          {files.map((file, i) => (
            <div key={i} style={styles.fileItem}>
              <span style={styles.fileName}>{file.name}</span>
              <span style={styles.fileSize}>{(file.size / 1024 / 1024).toFixed(1)} MB</span>
              <button style={styles.removeBtn} onClick={() => removeFile(i)}>×</button>
            </div>
          ))}
        </div>
      )}

      <div style={styles.actions}>
        <button
          style={{...styles.btn, ...styles.skipBtn}}
          onClick={() => navigate(`/battle/${debateId}`)}
          disabled={uploading}
        >
          跳过上传
        </button>
        <button
          style={{...styles.btn, ...styles.startBtn, opacity: uploading ? 0.7 : 1}}
          onClick={handleUpload}
          disabled={uploading}
        >
          {uploading ? '上传中...' : files.length > 0 ? '上传并开始辩论' : '开始辩论'}
        </button>
      </div>
    </div>
  );
}

export default MaterialUploadPage;
