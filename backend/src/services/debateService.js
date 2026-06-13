const { v4: uuidv4 } = require('uuid');
const DoubaoAdapter = require('./doubaoAdapter');
const RagService = require('./ragService');

class DebateService {
  constructor(db) {
    this.db = db;
    this.doubao = new DoubaoAdapter();
    this.rag = new RagService(db);
    this.activeDebates = new Map(); // 内存中的辩论状态
  }

  async createDebate(topic, aiPosition) {
    const id = uuidv4();
    const userPosition = aiPosition === 'positive' ? 'negative' : 'positive';

    await this.db.run(
      'INSERT INTO debates (id, topic, ai_position, user_position) VALUES (?, ?, ?, ?)',
      [id, topic, aiPosition, userPosition]
    );

    this.activeDebates.set(id, {
      id,
      topic,
      aiPosition,
      userPosition,
      currentPhase: 0,
      status: 'created',
      context: [],
      materials: []
    });

    return { id, topic, aiPosition, userPosition };
  }

  async startDebate(debateId) {
    const debate = await this.getDebate(debateId);
    if (!debate) throw new Error('辩论不存在');

    debate.status = 'ongoing';
    debate.currentPhase = 1;

    await this.db.run(
      'UPDATE debates SET status = ?, current_phase = ? WHERE id = ?',
      ['ongoing', 1, debateId]
    );

    this.activeDebates.set(debateId, debate);
    return debate;
  }

  async getDebate(debateId) {
    const row = await this.db.get('SELECT * FROM debates WHERE id = ?', [debateId]);
    if (!row) return null;

    const materials = await this.db.all(
      'SELECT * FROM materials WHERE debate_id = ?',
      [debateId]
    );

    return {
      ...row,
      currentPhase: Number(row.current_phase),
      aiPosition: row.ai_position,
      userPosition: row.user_position,
      materials
    };
  }

  async generateSpeech(debateId, phase, position) {
    const debate = await this.getDebate(debateId);
    if (!debate) throw new Error('辩论不存在');

    // 使用 RAG 检索与当前辩题和持方相关的材料片段
    const query = `${debate.topic} ${position === 'positive' ? '支持' : '反对'}`;
    const materials = await this.rag.search(debateId, query, 3);

    const topic = debate.topic;

    const speech = await this.doubao.generateSpeech(topic, position, phase, materials);

    // 记录消息
    await this.db.run(
      'INSERT INTO messages (debate_id, phase, speaker, content) VALUES (?, ?, ?, ?)',
      [debateId, phase, 'AI', speech]
    );

    return speech;
  }

  async generateSpeechStream(debateId, phase, position, callbacks, signal = null) {
    const debate = await this.getDebate(debateId);
    if (!debate) throw new Error('辩论不存在');

    const query = `${debate.topic} ${position === 'positive' ? '支持' : '反对'}`;
    const materials = await this.rag.search(debateId, query, 3);

    let context = '';
    if (phase === 4 || phase === 5) {
      const messages = await this.db.all(
        'SELECT * FROM messages WHERE debate_id = ? ORDER BY created_at',
        [debateId]
      );
      context = messages.map(m => `[${m.phase}阶段] ${m.speaker}: ${m.content}`).join('\n');
    }

    const { onTextChunk, onAudioChunk, onComplete, onError } = callbacks;
    const textChunks = [];
    const audioChunks = [];

    await this.doubao.generateSpeechStream(debate.topic, position, phase, materials, {
      onTextChunk: (text) => {
        if (signal?.aborted) return;
        textChunks.push(text);
        onTextChunk(text);
      },
      onAudioChunk: (audio) => {
        if (signal?.aborted) return;
        audioChunks.push(audio);
        onAudioChunk(audio);
      },
      onComplete: (fullText) => {
        if (signal?.aborted) return;
        this.db.run(
          'INSERT INTO messages (debate_id, phase, speaker, content) VALUES (?, ?, ?, ?)',
          [debateId, phase, 'AI', fullText]
        );
        onComplete(fullText, Buffer.concat(audioChunks));
      },
      onError
    }, context, signal);
  }

  async generateRebuttal(debateId, userSpeech) {
    const debate = await this.getDebate(debateId);
    if (!debate) throw new Error('辩论不存在');

    const messages = await this.db.all(
      'SELECT * FROM messages WHERE debate_id = ? ORDER BY created_at DESC LIMIT 10',
      [debateId]
    );
    // 按时间正序排列
    messages.reverse();
    const context = messages.map(m => `${m.speaker}: ${m.content}`).join('\n');

    // 使用 RAG 检索与用户发言相关的反驳材料
    const query = `${debate.topic} ${userSpeech}`;
    const materials = await this.rag.search(debateId, query, 3);

    const rebuttal = await this.doubao.generateRebuttal(debate.topic, debate.ai_position, userSpeech, context, materials);

    // 记录用户消息和AI回复
    await this.db.run(
      'INSERT INTO messages (debate_id, phase, speaker, content) VALUES (?, ?, ?, ?)',
      [debateId, 3, '用户', userSpeech]
    );
    await this.db.run(
      'INSERT INTO messages (debate_id, phase, speaker, content) VALUES (?, ?, ?, ?)',
      [debateId, 3, 'AI', rebuttal]
    );

    return rebuttal;
  }

  async generateRebuttalStream(debateId, userSpeech, callbacks, options = {}, signal = null) {
    const { recordUser = true } = options;
    const debate = await this.getDebate(debateId);
    if (!debate) throw new Error('辩论不存在');

    const messages = await this.db.all(
      'SELECT * FROM messages WHERE debate_id = ? ORDER BY created_at DESC LIMIT 10',
      [debateId]
    );
    messages.reverse();
    const context = messages.map(m => `${m.speaker}: ${m.content}`).join('\n');

    const query = `${debate.topic} ${userSpeech}`;
    const materials = await this.rag.search(debateId, query, 3);

    const { onTextChunk, onAudioChunk, onComplete, onError } = callbacks;
    const textChunks = [];
    const audioChunks = [];

    await this.doubao.generateRebuttalStream(debate.topic, debate.ai_position, userSpeech, context, materials, {
      onTextChunk: (text) => {
        if (signal?.aborted) return;
        textChunks.push(text);
        onTextChunk(text);
      },
      onAudioChunk: (audio) => {
        if (signal?.aborted) return;
        audioChunks.push(audio);
        onAudioChunk(audio);
      },
      onComplete: async (fullText) => {
        if (signal?.aborted) return;
        if (recordUser) {
          await this.db.run(
            'INSERT INTO messages (debate_id, phase, speaker, content) VALUES (?, ?, ?, ?)',
            [debateId, 3, '用户', userSpeech]
          );
        }
        await this.db.run(
          'INSERT INTO messages (debate_id, phase, speaker, content) VALUES (?, ?, ?, ?)',
          [debateId, 3, 'AI', fullText]
        );
        onComplete(fullText, Buffer.concat(audioChunks));
      },
      onError
    }, signal);
  }

  async nextPhase(debateId) {
    const debate = await this.getDebate(debateId);
    if (!debate) throw new Error('辩论不存在');

    if (debate.currentPhase >= 5) {
      await this.db.run(
        'UPDATE debates SET status = ?, current_phase = ? WHERE id = ?',
        ['completed', 5, debateId]
      );
      return { phase: 5, status: 'completed' };
    }

    const nextPhase = debate.currentPhase + 1;
    await this.db.run(
      'UPDATE debates SET current_phase = ? WHERE id = ?',
      [nextPhase, debateId]
    );

    return { phase: nextPhase, status: 'ongoing' };
  }

  async getHistory(debateId) {
    return this.db.all(
      'SELECT * FROM messages WHERE debate_id = ? ORDER BY created_at',
      [debateId]
    );
  }

  async transcribeAudio(audioBuffer) {
    return this.doubao.callAsr(audioBuffer);
  }

  async deleteDebate(debateId) {
    // 1. 删除 RAG 中的 material_chunks
    await this.rag.deleteChunksByDebate(debateId);

    // 2. 删除辩论消息记录
    await this.db.run('DELETE FROM messages WHERE debate_id = ?', [debateId]);

    // 3. 删除上传的文件和 materials 记录
    const materials = await this.db.all('SELECT * FROM materials WHERE debate_id = ?', [debateId]);
    for (const material of materials) {
      if (require('fs').existsSync(material.file_path)) {
        require('fs').unlinkSync(material.file_path);
      }
    }
    await this.db.run('DELETE FROM materials WHERE debate_id = ?', [debateId]);

    // 4. 删除辩论本身
    await this.db.run('DELETE FROM debates WHERE id = ?', [debateId]);

    // 5. 清理内存中的状态
    this.activeDebates.delete(debateId);
  }
}

module.exports = DebateService;
