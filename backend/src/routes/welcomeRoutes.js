const express = require('express');
const DoubaoAdapter = require('../services/doubaoAdapter');

const router = express.Router();

// TTS语音合成：将文本转为OGG Opus音频
router.post('/tts', async (req, res) => {
  try {
    const { text } = req.body;

    if (!text || text.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: '欢迎语文本不能为空'
      });
    }

    if (text.length > 1000) {
      return res.status(400).json({
        success: false,
        message: '欢迎语文本不能超过1000字'
      });
    }

    const doubao = new DoubaoAdapter();
    const result = await doubao.synthesizeSpeech(text.trim());

    // Mock模式：无真实音频
    if (result.mock) {
      return res.json({
        success: true,
        data: { audio: null, mock: true },
        message: '当前为模拟模式，未生成真实语音'
      });
    }

    const base64Audio = result.toString('base64');

    res.json({
      success: true,
      data: { audio: base64Audio, mock: false }
    });
  } catch (err) {
    console.error('[Welcome TTS] 错误:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
