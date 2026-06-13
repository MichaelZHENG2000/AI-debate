const express = require('express');
const router = express.Router();
const DebateService = require('../services/debateService');

// 创建辩论
router.post('/create', async (req, res) => {
  try {
    const { topic, aiPosition } = req.body;

    if (!topic || topic.length < 5 || topic.length > 100) {
      return res.status(400).json({
        success: false,
        message: '辩题长度必须在5-100字之间'
      });
    }

    if (!['positive', 'negative'].includes(aiPosition)) {
      return res.status(400).json({
        success: false,
        message: 'AI持方必须是positive或negative'
      });
    }

    const debateService = new DebateService(req.app.locals.db);
    const debate = await debateService.createDebate(topic, aiPosition);

    res.json({ success: true, data: debate });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 开始辩论
router.post('/:id/start', async (req, res) => {
  try {
    const debateService = new DebateService(req.app.locals.db);
    const debate = await debateService.startDebate(req.params.id);
    res.json({ success: true, data: debate });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 获取辩论信息
router.get('/:id', async (req, res) => {
  try {
    const debateService = new DebateService(req.app.locals.db);
    const debate = await debateService.getDebate(req.params.id);

    if (!debate) {
      return res.status(404).json({ success: false, message: '辩论不存在' });
    }

    res.json({ success: true, data: debate });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 进入下一阶段
router.post('/:id/next-phase', async (req, res) => {
  try {
    const debateService = new DebateService(req.app.locals.db);
    const result = await debateService.nextPhase(req.params.id);
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 获取辩论历史
router.get('/:id/history', async (req, res) => {
  try {
    const debateService = new DebateService(req.app.locals.db);
    const history = await debateService.getHistory(req.params.id);
    res.json({ success: true, data: history });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 获取辩论列表
router.get('/', async (req, res) => {
  try {
    const db = req.app.locals.db;
    const debates = await db.all(
      'SELECT * FROM debates ORDER BY created_at DESC LIMIT 50'
    );
    res.json({ success: true, data: debates });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ASR语音识别（用户上传音频，返回转写文本）
router.post('/:id/asr', async (req, res) => {
  try {
    const { audio } = req.body; // base64 encoded PCM audio
    if (!audio) {
      return res.status(400).json({ success: false, message: '缺少音频数据' });
    }

    const debateService = new DebateService(req.app.locals.db);
    const audioBuffer = Buffer.from(audio, 'base64');
    const text = await debateService.transcribeAudio(audioBuffer);

    res.json({ success: true, data: { text } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 删除辩论
router.delete('/:id', async (req, res) => {
  try {
    const debateService = new DebateService(req.app.locals.db);
    await debateService.deleteDebate(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
