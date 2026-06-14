const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');

const dbDir = process.env.PROJECT_DOMAIN ? path.join(__dirname, '.data') : __dirname;
if (process.env.PROJECT_DOMAIN && !fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir);
}
const dbPath = path.join(dbDir, 'database.sqlite');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Database connection failed:', err.message);
  } else {
    console.log('Connected to the SQLite database.');
  }
});

// 비밀번호 해싱 함수 (SHA-256)
function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// 테이블 초기화 함수
function initDb() {
  db.serialize(() => {
    // Foreign Key 활성화
    db.run('PRAGMA foreign_keys = ON;');

    // 1. 회원(users) 테이블 생성
    db.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at DATETIME DEFAULT (datetime('now', 'localtime'))
      )
    `, (err) => {
      if (err) {
        console.error('Error creating users table:', err.message);
      } else {
        console.log('users table ready.');
        // 강사 사전 계정 생성
        insertDefaultTeacher();
      }
    });

    // 2. 매매일지(journals) 테이블 생성 (user_id 외래키 연결)
    db.run(`
      CREATE TABLE IF NOT EXISTS journals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        writer TEXT NOT NULL,
        trading_type TEXT NOT NULL,
        chart_image TEXT,
        content TEXT NOT NULL,
        result TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT '피드백 대기',
        created_at DATETIME DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `, (err) => {
      if (err) {
        console.error('Error creating journals table:', err.message);
      } else {
        console.log('journals table ready with user_id foreign key.');
      }
    });

    // 3. 강사피드백(feedbacks) 테이블 생성
    db.run(`
      CREATE TABLE IF NOT EXISTS feedbacks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        journal_id INTEGER NOT NULL UNIQUE,
        content TEXT NOT NULL,
        sticker TEXT NOT NULL,
        created_at DATETIME DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (journal_id) REFERENCES journals(id) ON DELETE CASCADE
      )
    `, (err) => {
      if (err) {
        console.error('Error creating feedbacks table:', err.message);
      } else {
        console.log('feedbacks table ready.');
        // feedbacks 테이블 마이그레이션 실행 (feedback_image 컬럼 동적 추가)
        migrateFeedbacksTable();
      }
    });
  });
}

// feedbacks 테이블 마이그레이션 (기존 데이터 보존하며 컬럼 추가)
function migrateFeedbacksTable() {
  db.all(`PRAGMA table_info(feedbacks);`, [], (err, columns) => {
    if (err) {
      console.error('Error checking feedbacks table info:', err.message);
      return;
    }

    const hasFeedbackImage = columns.some(col => col.name === 'feedback_image');

    if (!hasFeedbackImage) {
      db.run(`ALTER TABLE feedbacks ADD COLUMN feedback_image TEXT;`, (err) => {
        if (err) {
          console.error('Error adding feedback_image column to feedbacks table:', err.message);
        } else {
          console.log('Successfully migrated feedbacks table: added feedback_image column.');
        }
      });
    } else {
      console.log('feedbacks table is already up to date.');
    }
  });
}

// 강사 사전 계정 인입
function insertDefaultTeacher() {
  const teacherUsername = 'teacher';
  const hashedPassword = hashPassword('teacher123');
  
  db.get(`SELECT id FROM users WHERE username = ?`, [teacherUsername], (err, row) => {
    if (err) {
      console.error('Error checking teacher existence:', err.message);
      return;
    }
    
    if (!row) {
      db.run(`
        INSERT INTO users (username, password, name, role, status)
        VALUES (?, ?, '마스터 강사', 'teacher', 'approved')
      `, [teacherUsername, hashedPassword], (err) => {
        if (err) {
          console.error('Error inserting default teacher:', err.message);
        } else {
          console.log('Default teacher account created successfully. (username: teacher / pw: teacher123)');
        }
      });
    }
  });
}

module.exports = {
  db,
  initDb,
  hashPassword
};
