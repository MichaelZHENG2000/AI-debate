const API_BASE = 'http://localhost:3001/api';

async function request(url, options = {}) {
  const res = await fetch(`${API_BASE}${url}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers
    }
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.message || '请求失败');
  }
  return data.data;
}

export const debateApi = {
  create: (topic, aiPosition) => request('/debate/create', {
    method: 'POST',
    body: JSON.stringify({ topic, aiPosition })
  }),

  start: (id) => request(`/debate/${id}/start`, { method: 'POST' }),

  get: (id) => request(`/debate/${id}`),

  list: () => request('/debate'),

  nextPhase: (id) => request(`/debate/${id}/next-phase`, { method: 'POST' }),

  getHistory: (id) => request(`/debate/${id}/history`),

  delete: (id) => request(`/debate/${id}`, { method: 'DELETE' }),

  asr: (id, audioBase64) => request(`/debate/${id}/asr`, {
    method: 'POST',
    body: JSON.stringify({ audio: audioBase64 })
  })
};

export const materialApi = {
  upload: (debateId, files) => {
    const formData = new FormData();
    formData.append('debateId', debateId);
    files.forEach(file => formData.append('files', file));

    return fetch(`${API_BASE}/material/upload`, {
      method: 'POST',
      body: formData
    }).then(res => res.json()).then(data => {
      if (!data.success) throw new Error(data.message);
      return data.data;
    });
  },

  list: (debateId) => request(`/material/${debateId}`),

  delete: (id) => request(`/material/${id}`, { method: 'DELETE' })
};

export const welcomeApi = {
  tts: (text) => request('/welcome/tts', {
    method: 'POST',
    body: JSON.stringify({ text })
  })
};
