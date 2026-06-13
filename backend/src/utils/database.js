const sqlite3 = require('sqlite3').verbose();
const path = require('path');

class Database {
  constructor() {
    this.db = null;
  }

  init() {
    const dbPath = path.join(__dirname, '../../data/debate.db');
    require('fs').mkdirSync(path.dirname(dbPath), { recursive: true });

    this.db = new sqlite3.Database(dbPath);

    this.db.serialize(() => {
      // 辩论会话表
      this.db.run(`
        CREATE TABLE IF NOT EXISTS debates (
          id TEXT PRIMARY KEY,
          topic TEXT NOT NULL,
          ai_position TEXT NOT NULL,
          user_position TEXT NOT NULL,
          current_phase INTEGER DEFAULT 0,
          status TEXT DEFAULT 'created',
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // 辩论材料表
      this.db.run(`
        CREATE TABLE IF NOT EXISTS materials (
          id TEXT PRIMARY KEY,
          debate_id TEXT NOT NULL,
          filename TEXT NOT NULL,
          original_name TEXT NOT NULL,
          file_type TEXT NOT NULL,
          file_path TEXT NOT NULL,
          extracted_text TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (debate_id) REFERENCES debates(id)
        )
      `);

      // 辩论消息记录表
      this.db.run(`
        CREATE TABLE IF NOT EXISTS messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          debate_id TEXT NOT NULL,
          phase INTEGER NOT NULL,
          speaker TEXT NOT NULL,
          content TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (debate_id) REFERENCES debates(id)
        )
      `);

      // 材料切分向量表（RAG检索用）
      this.db.run(`
        CREATE TABLE IF NOT EXISTS material_chunks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          material_id TEXT NOT NULL,
          debate_id TEXT NOT NULL,
          chunk_text TEXT NOT NULL,
          chunk_index INTEGER NOT NULL,
          tf_vector TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (material_id) REFERENCES materials(id)
        )
      `);
    });

    return this;
  }

  run(sql, params = []) {
    return new Promise((resolve, reject) => {
      this.db.run(sql, params, function(err) {
        if (err) reject(err);
        else resolve({ id: this.lastID, changes: this.changes });
      });
    });
  }

  get(sql, params = []) {
    return new Promise((resolve, reject) => {
      this.db.get(sql, params, (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });
  }

  all(sql, params = []) {
    return new Promise((resolve, reject) => {
      this.db.all(sql, params, (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    });
  }
}

module.exports = Database;
