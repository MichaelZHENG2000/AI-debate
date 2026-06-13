require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const express = require('express');
const cors = require('cors');
const http = require('http');
const path = require('path');

const debateRoutes = require('./routes/debateRoutes');
const materialRoutes = require('./routes/materialRoutes');
const welcomeRoutes = require('./routes/welcomeRoutes');
const WebSocketService = require('./services/websocketService');
const Database = require('./utils/database');

const app = express();
const server = http.createServer(app);

// 初始化数据库
const db = new Database();
db.init();

// 全局数据库实例
app.locals.db = db;

// 中间件
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// 静态文件
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// API路由
app.use('/api/debate', debateRoutes);
app.use('/api/material', materialRoutes);
app.use('/api/welcome', welcomeRoutes);

// 健康检查
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 错误处理
app.use((err, req, res, next) => {
  console.error('Error:', err);
  res.status(err.status || 500).json({
    success: false,
    message: err.message || '服务器内部错误'
  });
});

// WebSocket服务
const wsService = new WebSocketService(server, db);

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`辩论AI系统后端服务已启动，端口: ${PORT}`);
  console.log(`API地址: http://localhost:${PORT}`);
});
