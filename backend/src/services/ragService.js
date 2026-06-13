/**
 * 轻量级 RAG 服务
 * 纯 Node.js 实现 TF-IDF + 余弦相似度，零额外依赖
 */

const STOPWORDS = new Set([
  '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '一个', '上', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没有', '看', '好', '自己', '这', '那', '有', '个', '之', '与', '及', '等', '或', '但', '而', '因为', '所以', '如果', '即使', '虽然', '于是', '因此', '从而', '并且', '而且', '或者', '还是', '要么', '假如', '假定', '譬如', '例如', '比如', '像是', '像', '等等', '云云', '也罢', '也好', '的话', '罢了', '而已', '的', '地', '得', '着', '了', '过', '被', '把', '让', '向', '往', '从', '自', '自从', '当', '到', '给', '为', '为了', '为着', '除了', '除开', '除去', '有关', '相关', '关于', '至于', '对于', '对', '比', '跟', '同', '和', '与', '及', '以及', '或', '或者', '还是', '既', '既然', '基于', '鉴于', '由于', '由', '根据', '按照', '依照', '遵照', '遵循', '本着', '以', '用', '通过', '经过', '随着', '随', '趁', '趁着', '当着', '沿着', '顺着', '冒着', '凭着', '靠着', '挨着', '接着', '沿着', '凭着',
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'ought', 'need', 'dare', 'used', 'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'as', 'into', 'through', 'during', 'before', 'after', 'above', 'below', 'between', 'under', 'again', 'further', 'then', 'once', 'here', 'there', 'when', 'where', 'why', 'how', 'all', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very', 'just', 'and', 'but', 'or', 'yet', 'if', 'unless', 'because', 'while', 'whereas', 'although', 'though', 'even', 'whether', 'either', 'neither', 'both', 'this', 'that', 'these', 'those', 'it', 'its', 'they', 'them', 'their', 'we', 'us', 'our', 'you', 'your', 'he', 'him', 'his', 'she', 'her', 'i', 'me', 'my',
]);

class RagService {
  constructor(db) {
    this.db = db;
  }

  /**
   * 将文本切分为语义块
   * 策略：段落 → 句子 → 强制截断
   */
  splitIntoChunks(text) {
    if (!text || text.trim().length === 0) return [];

    const MAX_CHUNK_SIZE = 500;
    const MIN_CHUNK_SIZE = 30;

    const paragraphs = text.split(/\n\s*\n/);
    const chunks = [];
    let buffer = '';

    const flushBuffer = () => {
      const trimmed = buffer.trim();
      if (trimmed.length >= MIN_CHUNK_SIZE) {
        chunks.push(trimmed);
      } else if (trimmed.length > 0 && chunks.length > 0) {
        chunks[chunks.length - 1] += '\n' + trimmed;
      } else if (trimmed.length > 0) {
        chunks.push(trimmed);
      }
      buffer = '';
    };

    for (const para of paragraphs) {
      const trimmedPara = para.trim();
      if (!trimmedPara) continue;

      if (trimmedPara.length <= MAX_CHUNK_SIZE) {
        if (buffer.length + trimmedPara.length + 1 <= MAX_CHUNK_SIZE) {
          buffer += (buffer ? '\n' : '') + trimmedPara;
        } else {
          flushBuffer();
          buffer = trimmedPara;
        }
      } else {
        flushBuffer();
        // 段落过长，按句子切分
        const sentences = trimmedPara.split(/([。！？；])/);
        let current = '';
        for (let i = 0; i < sentences.length; i++) {
          const s = sentences[i];
          if (!s) continue;
          if (current.length + s.length <= MAX_CHUNK_SIZE) {
            current += s;
          } else {
            if (current.length >= MIN_CHUNK_SIZE) {
              chunks.push(current);
            } else if (current.length > 0 && chunks.length > 0) {
              chunks[chunks.length - 1] += current;
            }
            // 句子仍然过长，强制截断
            if (s.length > MAX_CHUNK_SIZE) {
              for (let j = 0; j < s.length; j += MAX_CHUNK_SIZE) {
                const piece = s.slice(j, j + MAX_CHUNK_SIZE);
                if (piece.length >= MIN_CHUNK_SIZE) {
                  chunks.push(piece);
                } else if (chunks.length > 0) {
                  chunks[chunks.length - 1] += piece;
                } else {
                  chunks.push(piece);
                }
              }
              current = '';
            } else {
              current = s;
            }
          }
        }
        if (current.length >= MIN_CHUNK_SIZE) {
          chunks.push(current);
        } else if (current.length > 0 && chunks.length > 0) {
          chunks[chunks.length - 1] += current;
        }
      }
    }

    flushBuffer();
    return chunks;
  }

  /**
   * 分词：保留中文字符和英文单词，过滤停用词
   */
  tokenize(text) {
    if (!text) return [];

    // 去掉标点、数字，保留中文和英文
    const cleaned = text
      .replace(/[\u4e00-\u9fa5]/g, ' $& ') // 中文字符单独分词
      .replace(/[^\u4e00-\u9fa5a-zA-Z\s]/g, ' ') // 去掉其他字符
      .toLowerCase();

    const terms = cleaned
      .split(/\s+/)
      .map(t => t.trim())
      .filter(t => t.length > 0 && !STOPWORDS.has(t));

    return terms;
  }

  /**
   * 计算 TF-IDF 向量
   * @param {string[]} chunks - 文本块数组
   * @returns {Object[]} 每个 chunk 的 TF-IDF 向量对象数组
   */
  computeTfVectors(chunks) {
    if (!chunks || chunks.length === 0) return [];

    // 1. 对所有 chunk 分词
    const tokenizedChunks = chunks.map(c => this.tokenize(c));

    // 2. 统计文档频率 DF
    const df = {};
    for (const terms of tokenizedChunks) {
      const seen = new Set(terms);
      for (const term of seen) {
        df[term] = (df[term] || 0) + 1;
      }
    }

    const N = chunks.length;

    // 3. 计算每个 chunk 的 TF-IDF 向量
    const vectors = [];
    for (const terms of tokenizedChunks) {
      const tf = {};
      for (const term of terms) {
        tf[term] = (tf[term] || 0) + 1;
      }

      const vector = {};
      for (const term of Object.keys(tf)) {
        const idf = Math.log((N + 1) / ((df[term] || 1) + 1)) + 1;
        vector[term] = tf[term] * idf;
      }

      // L2 归一化
      const norm = Math.sqrt(Object.values(vector).reduce((sum, v) => sum + v * v, 0));
      if (norm > 0) {
        for (const term of Object.keys(vector)) {
          vector[term] /= norm;
        }
      }

      vectors.push(vector);
    }

    return vectors;
  }

  /**
   * 将 chunk 存入数据库
   */
  async saveChunks(materialId, debateId, chunks, vectors) {
    for (let i = 0; i < chunks.length; i++) {
      await this.db.run(
        'INSERT INTO material_chunks (material_id, debate_id, chunk_text, chunk_index, tf_vector) VALUES (?, ?, ?, ?, ?)',
        [materialId, debateId, chunks[i], i, JSON.stringify(vectors[i])]
      );
    }
  }

  /**
   * 删除资料时清理对应 chunks
   */
  async deleteChunksByMaterial(materialId) {
    await this.db.run(
      'DELETE FROM material_chunks WHERE material_id = ?',
      [materialId]
    );
  }

  /**
   * 删除辩论时清理该辩论下所有 chunks
   */
  async deleteChunksByDebate(debateId) {
    await this.db.run(
      'DELETE FROM material_chunks WHERE debate_id = ?',
      [debateId]
    );
  }

  /**
   * 检索最相关的材料片段
   * @param {string} debateId - 辩论ID
   * @param {string} query - 查询文本
   * @param {number} topK - 返回 topK 个片段
   * @param {number} maxLength - 返回文本总长度上限
   * @returns {Promise<string>} 拼接后的相关文本
   */
  async search(debateId, query, topK = 3, maxLength = 2500) {
    const rows = await this.db.all(
      'SELECT chunk_text, tf_vector FROM material_chunks WHERE debate_id = ? ORDER BY chunk_index',
      [debateId]
    );

    if (!rows || rows.length === 0) return '';

    // 计算 query 的 TF 向量
    const queryTerms = this.tokenize(query);
    const queryTf = {};
    for (const term of queryTerms) {
      queryTf[term] = (queryTf[term] || 0) + 1;
    }

    // 计算 query 与各 chunk 的余弦相似度
    const scores = [];
    for (let i = 0; i < rows.length; i++) {
      let vector;
      try {
        vector = JSON.parse(rows[i].tf_vector);
      } catch {
        continue;
      }

      // 余弦相似度 = 点积（因为 chunk 向量已 L2 归一化）
      let score = 0;
      for (const term of Object.keys(queryTf)) {
        if (vector[term]) {
          score += queryTf[term] * vector[term];
        }
      }

      scores.push({ index: i, score, text: rows[i].chunk_text });
    }

    // 按相似度降序排列
    scores.sort((a, b) => b.score - a.score);

    // 取 topK，控制总长度
    const selected = [];
    let totalLen = 0;
    for (const item of scores.slice(0, topK)) {
      if (totalLen + item.text.length > maxLength) {
        // 尝试截断到上限
        const remaining = maxLength - totalLen;
        if (remaining > 50) {
          selected.push(item.text.substring(0, remaining));
          totalLen += remaining;
        }
        break;
      }
      selected.push(item.text);
      totalLen += item.text.length;
    }

    return selected.join('\n\n---\n\n');
  }
}

module.exports = RagService;
