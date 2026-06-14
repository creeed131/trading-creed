const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { db, initDb, hashPassword } = require('./db');

const app = express();
const PORT = 5000;

// CORS 설정
app.use(cors());

// JSON 및 URL-encoded 바디 파서
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// uploads 폴더 생성 및 정적 경로 지정
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir);
}
app.use('/uploads', express.static(uploadsDir));

// DB 초기화
initDb();

// Multer 설정 (이미지 파일 업로드)
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    // 고유 파일명 생성
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname);
    cb(null, 'chart-' + uniqueSuffix + ext);
  }
});

// 이미지 파일 필터링
const fileFilter = (req, file, cb) => {
  const allowedTypes = /jpeg|jpg|png|gif|webp/;
  const mimeType = allowedTypes.test(file.mimetype);
  const extName = allowedTypes.test(path.extname(file.originalname).toLowerCase());

  if (mimeType && extName) {
    return cb(null, true);
  }
  cb(new Error('이미지 파일(jpg, jpeg, png, gif, webp)만 업로드할 수 있습니다.'));
};

const upload = multer({ 
  storage: storage,
  fileFilter: fileFilter,
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB 제한
});

/* ========================================================
   [인증 (Authentication) API]
   ======================================================== */

// API: 회원가입 (수강생은 기본 'pending' 대기 상태)
app.post('/api/auth/register', (req, res) => {
  const { username, password, name, role } = req.body;

  if (!username || !password || !name || !role) {
    return res.status(400).json({ error: '필수 입력 정보가 누락되었습니다. (아이디, 비밀번호, 이름, 역할)' });
  }

  if (role !== 'student' && role !== 'teacher') {
    return res.status(400).json({ error: '잘못된 역할(Role) 선택입니다.' });
  }

  // 강사 회원가입 차단
  if (role === 'teacher') {
    return res.status(400).json({ error: '강사 계정은 회원가입할 수 없습니다. 관리자에게 문의해 주세요.' });
  }

  const hashedPassword = hashPassword(password);
  const status = 'pending'; // 신규 수강생은 승인 대기 상태

  const query = `
    INSERT INTO users (username, password, name, role, status)
    VALUES (?, ?, ?, ?, ?)
  `;

  db.run(query, [username, hashedPassword, name, role, status], function(err) {
    if (err) {
      if (err.message.includes('UNIQUE constraint failed')) {
        return res.status(400).json({ error: '이미 사용 중인 아이디입니다.' });
      }
      console.error('Registration error:', err.message);
      return res.status(500).json({ error: '회원가입 중 오류가 발생했습니다.' });
    }
    res.status(201).json({
      message: '회원가입이 완료되었습니다. 강사 승인 완료 후 서비스 로그인이 가능합니다.',
      userId: this.lastID
    });
  });
});

// API: 로그인
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: '아이디와 비밀번호를 모두 입력해 주세요.' });
  }

  const hashedPassword = hashPassword(password);
  const query = `
    SELECT id, username, password, name, role, status 
    FROM users 
    WHERE username = ?
  `;

  db.get(query, [username], (err, user) => {
    if (err) {
      console.error('Login database error:', err.message);
      return res.status(500).json({ error: '로그인 처리 중 데이터베이스 오류가 발생했습니다.' });
    }

    if (!user || user.password !== hashedPassword) {
      return res.status(401).json({ error: '아이디 또는 비밀번호가 일치하지 않습니다.' });
    }

    // 수강생 승인 상태 검사
    if (user.role === 'student' && user.status === 'pending') {
      return res.status(403).json({ 
        error: '아직 승인 대기 상태인 수강생 계정입니다. 강사의 수강 승인 완료 후 로그인이 가능합니다.' 
      });
    }

    // 민감 정보 패스워드 제외 후 사용자 정보 리턴
    res.json({
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      status: user.status
    });
  });
});

/* ========================================================
   [수강생 관리 (강사 전용) API]
   ======================================================== */

// API: 전체 수강생 목록 조회
app.get('/api/users/students', (req, res) => {
  const query = `
    SELECT id, username, name, role, status, created_at 
    FROM users 
    WHERE role = 'student'
    ORDER BY id ASC
  `;

  db.all(query, [], (err, rows) => {
    if (err) {
      console.error('Error fetching students:', err.message);
      return res.status(500).json({ error: '수강생 목록을 가져오는 중 오류가 발생했습니다.' });
    }
    res.json(rows);
  });
});

// API: 승인 대기 중인 수강생 목록 조회
app.get('/api/users/pending', (req, res) => {
  const query = `
    SELECT id, username, name, role, status, created_at 
    FROM users 
    WHERE status = 'pending' AND role = 'student'
    ORDER BY id ASC
  `;

  db.all(query, [], (err, rows) => {
    if (err) {
      console.error('Error fetching pending users:', err.message);
      return res.status(500).json({ error: '승인 대기 유저를 가져오는 중 오류가 발생했습니다.' });
    }
    res.json(rows);
  });
});

// API: 수강생 승인 처리
app.post('/api/users/:id/approve', (req, res) => {
  const userId = parseInt(req.params.id);

  const query = `
    UPDATE users 
    SET status = 'approved' 
    WHERE id = ? AND role = 'student'
  `;

  db.run(query, [userId], function(err) {
    if (err) {
      console.error('Error approving user:', err.message);
      return res.status(500).json({ error: '수강생 승인 처리 중 오류가 발생했습니다.' });
    }
    if (this.changes === 0) {
      return res.status(404).json({ error: '해당 대기 중인 수강생을 찾을 수 없습니다.' });
    }
    res.json({ message: '성공적으로 수강생을 승인 완료했습니다.' });
  });
});

// API: 수강생 삭제 처리 (관련 매매일지 및 피드백 이미지 실물 파일 정리 포함)
app.delete('/api/users/:id', (req, res) => {
  const userId = parseInt(req.params.id);

  // 1. 해당 유저가 작성한 매매일지의 차트 이미지 파일 조회
  const getJournalsQuery = `SELECT chart_image FROM journals WHERE user_id = ?`;
  
  // 2. 해당 유저가 작성한 매매일지에 달린 강사 피드백의 교정 차트 이미지 파일 조회
  const getFeedbacksQuery = `
    SELECT f.feedback_image 
    FROM feedbacks f 
    JOIN journals j ON f.journal_id = j.id 
    WHERE j.user_id = ?
  `;

  db.all(getJournalsQuery, [userId], (err, journals) => {
    if (err) {
      console.error('Error fetching user journals for file deletion:', err.message);
      return res.status(500).json({ error: '수강생 삭제를 위한 임시 데이터 조회 중 오류가 발생했습니다.' });
    }

    db.all(getFeedbacksQuery, [userId], (err, feedbacks) => {
      if (err) {
        console.error('Error fetching user feedbacks for file deletion:', err.message);
        return res.status(500).json({ error: '수강생 삭제를 위한 임시 데이터 조회 중 오류가 발생했습니다.' });
      }

      // 실물 파일 삭제 수행 (매매일지 차트 이미지)
      if (Array.isArray(journals)) {
        journals.forEach((journal) => {
          if (journal.chart_image) {
            const absolutePath = path.join(__dirname, journal.chart_image);
            if (fs.existsSync(absolutePath)) {
              try {
                fs.unlinkSync(absolutePath);
                console.log(`Deleted chart image file: ${absolutePath}`);
              } catch (e) {
                console.error(`Failed to delete chart image file: ${absolutePath}`, e.message);
              }
            }
          }
        });
      }

      // 실물 파일 삭제 수행 (강사 교정 차트 이미지)
      if (Array.isArray(feedbacks)) {
        feedbacks.forEach((feedback) => {
          if (feedback.feedback_image) {
            const absolutePath = path.join(__dirname, feedback.feedback_image);
            if (fs.existsSync(absolutePath)) {
              try {
                fs.unlinkSync(absolutePath);
                console.log(`Deleted feedback correction image file: ${absolutePath}`);
              } catch (e) {
                console.error(`Failed to delete feedback correction image file: ${absolutePath}`, e.message);
              }
            }
          }
        });
      }

      // 3. 데이터베이스에서 수강생 삭제 (SQLite FOREIGN KEY 제약에 의해 journals, feedbacks는 ON DELETE CASCADE 됨)
      const deleteUserQuery = `
        DELETE FROM users 
        WHERE id = ? AND role = 'student'
      `;

      db.run(deleteUserQuery, [userId], function(err) {
        if (err) {
          console.error('Error deleting user from database:', err.message);
          return res.status(500).json({ error: '수강생 삭제 중 데이터베이스 오류가 발생했습니다.' });
        }
        if (this.changes === 0) {
          return res.status(404).json({ error: '삭제할 대상 수강생을 찾을 수 없습니다.' });
        }
        res.json({ message: '성공적으로 수강생 및 관련 데이터를 완전히 삭제했습니다.' });
      });
    });
  });
});

/* ========================================================
   [매매일지 (Journal) API]
   ======================================================== */

// API 1: 매매일지 목록 조회 (JOIN 쿼리에 f.feedback_image 추가)
app.get('/api/journals', (req, res) => {
  const { userId, role } = req.query;

  if (!userId || !role) {
    return res.status(400).json({ error: '사용자 정보 및 권한 파라미터가 누락되었습니다.' });
  }

  let query = `
    SELECT 
      j.id, 
      j.user_id,
      j.writer, 
      j.trading_type, 
      j.chart_image, 
      j.content, 
      j.result, 
      j.status, 
      j.created_at,
      f.id AS feedback_id,
      f.content AS feedback_content,
      f.sticker AS feedback_sticker,
      f.feedback_image AS feedback_image,
      f.created_at AS feedback_created_at
    FROM journals j
    LEFT JOIN feedbacks f ON j.id = f.journal_id
  `;

  const queryParams = [];

  // 수강생 권한인 경우: 본인이 작성한 일지만 노출
  if (role === 'student') {
    query += ` WHERE j.user_id = ? `;
    queryParams.push(parseInt(userId));
  }

  query += ` ORDER BY j.id DESC `;

  db.all(query, queryParams, (err, rows) => {
    if (err) {
      console.error('Error fetching journals:', err.message);
      return res.status(500).json({ error: '데이터를 가져오는 중 오류가 발생했습니다.' });
    }
    res.json(rows);
  });
});

// API 2: 특정 매매일지 상세 조회
app.get('/api/journals/:id', (req, res) => {
  const query = `
    SELECT 
      j.id, 
      j.user_id,
      j.writer, 
      j.trading_type, 
      j.chart_image, 
      j.content, 
      j.result, 
      j.status, 
      j.created_at,
      f.id AS feedback_id,
      f.content AS feedback_content,
      f.sticker AS feedback_sticker,
      f.feedback_image AS feedback_image,
      f.created_at AS feedback_created_at
    FROM journals j
    LEFT JOIN feedbacks f ON j.id = f.journal_id
    WHERE j.id = ?
  `;

  db.get(query, [req.params.id], (err, row) => {
    if (err) {
      console.error('Error fetching journal:', err.message);
      return res.status(500).json({ error: '데이터를 가져오는 중 오류가 발생했습니다.' });
    }
    if (!row) {
      return res.status(404).json({ error: '해당 매매일지를 찾을 수 없습니다.' });
    }
    res.json(row);
  });
});

// API 3: 매매일지 작성 (수강생 폼 제출)
app.post('/api/journals', upload.single('chart_image'), (req, res) => {
  const { user_id, writer, trading_type, content, result } = req.body;
  
  if (!user_id || !writer || !trading_type || !content || !result) {
    return res.status(400).json({ 
      error: '필수 필드가 누락되었습니다. (사용자 ID, 작성자, 타점 종류, 매매 복기, 손익 결과)' 
    });
  }

  const chart_image = req.file ? `/uploads/${req.file.filename}` : null;

  const query = `
    INSERT INTO journals (user_id, writer, trading_type, chart_image, content, result, status)
    VALUES (?, ?, ?, ?, ?, ?, '피드백 대기')
  `;

  db.run(query, [parseInt(user_id), writer, trading_type, chart_image, content, result], function(err) {
    if (err) {
      console.error('Error inserting journal:', err.message);
      return res.status(500).json({ error: '매매일지를 저장하는 중 오류가 발생했습니다.' });
    }
    res.status(201).json({
      id: this.lastID,
      user_id: parseInt(user_id),
      writer,
      trading_type,
      chart_image,
      content,
      result,
      status: '피드백 대기'
    });
  });
});

// API 4: 강사 피드백 추가 (교정용 수기 이미지 업로드 대응)
app.post('/api/journals/:id/feedback', upload.single('feedback_image'), (req, res) => {
  const journalId = parseInt(req.params.id);
  const { content, sticker } = req.body;

  if (!content || !sticker) {
    return res.status(400).json({ error: '피드백 내용과 스티커를 입력해야 합니다.' });
  }

  // 업로드된 파일 경로
  const feedback_image = req.file ? `/uploads/${req.file.filename}` : null;

  db.serialize(() => {
    // feedbacks 테이블에 등록 및 갱신 (이미지 첨부 포함)
    const feedbackQuery = `
      INSERT INTO feedbacks (journal_id, content, sticker, feedback_image)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(journal_id) DO UPDATE SET
        content = excluded.content,
        sticker = excluded.sticker,
        feedback_image = COALESCE(excluded.feedback_image, feedbacks.feedback_image),
        created_at = datetime('now', 'localtime')
    `;

    db.run(feedbackQuery, [journalId, content, sticker, feedback_image], function(err) {
      if (err) {
        console.error('Error saving feedback:', err.message);
        return res.status(500).json({ error: '피드백을 저장하는 중 오류가 발생했습니다.' });
      }

      // 해당 매매일지 상태를 '피드백 완료'로 업데이트
      const updateJournalQuery = `
        UPDATE journals
        SET status = '피드백 완료'
        WHERE id = ?
      `;

      db.run(updateJournalQuery, [journalId], function(err) {
        if (err) {
          console.error('Error updating journal status:', err.message);
          return res.status(500).json({ error: '매매일지 상태를 업데이트하는 중 오류가 발생했습니다.' });
        }

        res.json({
          message: '피드백이 성공적으로 등록되었습니다.',
          feedback: {
            journal_id: journalId,
            content,
            sticker,
            feedback_image
          }
        });
      });
    });
  });
});

// 프론트엔드 정적 파일 서빙 (Glitch 배포용)
const distDir = path.join(__dirname, 'dist');
app.use(express.static(distDir));

// React SPA 라우팅 대응 (API가 아닌 모든 요청은 index.html 반환)
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) {
    return next();
  }
  res.sendFile(path.join(distDir, 'index.html'));
});

// 에러 처리 미들웨어
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: `업로드 에러: ${err.message}` });
  }
  res.status(500).json({ error: err.message || '서버 오류가 발생했습니다.' });
});

// 서버 구동
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
