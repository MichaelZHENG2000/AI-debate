const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const RagService = require('../services/ragService');

const router = express.Router();

// 文件上传配置
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../../uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${uuidv4()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: 20 * 1024 * 1024, // 20MB
    files: 10
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
      'image/jpeg',
      'image/png'
    ];

    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('不支持的文件类型，请上传PDF、Word、TXT或图片文件'));
    }
  }
});

// 上传辩论资料
router.post('/upload', upload.array('files', 10), async (req, res) => {
  try {
    const { debateId } = req.body;

    if (!debateId) {
      return res.status(400).json({
        success: false,
        message: '缺少debateId参数'
      });
    }

    const db = req.app.locals.db;
    const rag = new RagService(db);
    const results = [];

    for (const file of req.files) {
      const id = uuidv4();
      const fileType = file.mimetype.startsWith('image/') ? 'image' : 'document';

      // 提取文本内容（保留完整原文，不再截断）
      let extractedText = null;
      try {
        extractedText = await extractText(file);
      } catch (err) {
        console.error('文档解析失败:', err);
      }

      await db.run(
        'INSERT INTO materials (id, debate_id, filename, original_name, file_type, file_path, extracted_text) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, debateId, file.filename, file.originalname, fileType, file.path, extractedText]
      );

      // 对提取的文本进行 RAG 切分和向量化
      if (extractedText && extractedText.trim().length > 0) {
        try {
          const chunks = rag.splitIntoChunks(extractedText);
          if (chunks.length > 0) {
            const vectors = rag.computeTfVectors(chunks);
            await rag.saveChunks(id, debateId, chunks, vectors);
            console.log(`[RAG] 资料 ${file.originalname} 切分为 ${chunks.length} 个 chunk`);
          }
        } catch (err) {
          console.error('[RAG] 资料切分失败:', err);
        }
      }

      results.push({
        id,
        originalName: file.originalname,
        fileType,
        extractedText: extractedText ? extractedText.substring(0, 200) + '...' : null
      });
    }

    res.json({ success: true, data: results });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 获取辩论资料列表
router.get('/:debateId', async (req, res) => {
  try {
    const db = req.app.locals.db;
    const materials = await db.all(
      'SELECT id, original_name, file_type, extracted_text, created_at FROM materials WHERE debate_id = ?',
      [req.params.debateId]
    );
    res.json({ success: true, data: materials });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 删除资料
router.delete('/:id', async (req, res) => {
  try {
    const db = req.app.locals.db;
    const material = await db.get('SELECT * FROM materials WHERE id = ?', [req.params.id]);

    if (!material) {
      return res.status(404).json({ success: false, message: '资料不存在' });
    }

    // 删除文件
    if (fs.existsSync(material.file_path)) {
      fs.unlinkSync(material.file_path);
    }

    // 级联删除对应的 material_chunks
    const rag = new RagService(db);
    await rag.deleteChunksByMaterial(req.params.id);

    await db.run('DELETE FROM materials WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 提取文档文本
async function extractText(file) {
  const ext = path.extname(file.originalname).toLowerCase();

  if (ext === '.txt') {
    return fs.readFileSync(file.path, 'utf-8');
  }

  if (ext === '.pdf') {
    try {
      const pdfParse = require('pdf-parse');
      const dataBuffer = fs.readFileSync(file.path);
      const data = await pdfParse(dataBuffer);
      return data.text;
    } catch {
      return '[PDF解析失败]';
    }
  }

  if (ext === '.docx' || ext === '.doc') {
    try {
      const mammoth = require('mammoth');
      const result = await mammoth.extractRawText({ path: file.path });
      return result.value;
    } catch {
      return '[Word文档解析失败]';
    }
  }

  if (['.jpg', '.jpeg', '.png'].includes(ext)) {
    try {
      const Tesseract = require('tesseract.js');
      const result = await Tesseract.recognize(file.path, 'chi_sim');
      return result.data.text;
    } catch {
      return '[图片OCR识别失败]';
    }
  }

  return null;
}

module.exports = router;
