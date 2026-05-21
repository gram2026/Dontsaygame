// ============================================================
// 🎮 금칙어 게임 서버 (Forbidden Word Party Game Server)
// Node.js + Express + Socket.io
// ============================================================

const express = require('express');
const http    = require('http');
const { Server } = require('socket.io');
const path    = require('path');
const crypto  = require('crypto');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server);

app.use(express.static(__dirname));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

// ============================================================
// IN-MEMORY STORAGE
// ============================================================

const rooms = {};

// ============================================================
// CONSTANTS
// ============================================================

const ACTION_WORDS = [
  { id: 'solo5',    text: '채팅 5번 연속 혼자치기',   desc: '아무도 안 칠 때 혼자 5번 연속으로 치면 발각!' },
  { id: 'silent30', text: '채팅 30초 동안 안 치기',   desc: '30초 이상 침묵하면 발각!' },
  { id: 'burst3',   text: '채팅 3번을 5초 안에 치기', desc: '5초 안에 메시지 3개 보내면 발각!' },
];

const DEFAULT_FORBIDDEN_WORDS = [
  '아니', '근데', '진짜', '그니까', '맞아', '어', '헐', '와', '뭐', '왜', '어떻게', '사실',
];

const MAX_TOPIC_ROUNDS = 3;

const TIMERS = {
  submission: 20,
  voting:     25,
  topicVote:  20,
  playing:    240,
};

const WORD_POOL = [
  '강아지', '고양이', '피자', '치킨', '여행', '공부', '돈', '게임',
  '운동', '친구', '가족', '학교', '회사', '밥', '잠', '스마트폰',
  '유튜브', '날씨', '커피', '사랑', '취미', '노래', '영화', '드라마',
  '운전', '요리', '쇼핑', '맛집', '카페', '지하철', '택시', '아파트',
  '배달', '인스타그램', '연애', '결혼', '취업', '다이어트', '술', '담배',
];

const NICKNAME_ADJ  = ['귀여운','빠른','웃긴','멋진','신나는','졸린','배고픈','행복한','화난'];
const NICKNAME_NOUN = ['고양이','강아지','토끼','펭귄','곰돌이','여우','판다','개구리','햄스터'];

const TOPIC_POOL = [
  { text: '살면서 3등으로 후회 되는 순간',                       type: '대화' },
  { text: '나만 아는 꿀팁 하나',                                 type: '대화' },
  { text: '무인도에 딱 하나 가져간다면?',                         type: '대화' },
  { text: '지금 당장 여행 간다면 어디?',                         type: '대화' },
  { text: '10년 후 내 모습 예상',                                type: '대화' },
  { text: '인생에서 가장 웃겼던 순간',                            type: '대화' },
  { text: '은밀한 나의 취향',                                    type: '대화' },
  { text: '다시 태어난다면 하고 싶은 직업',                        type: '대화' },
  { text: '최근 꾼 이상한 꿈',                                   type: '대화' },
  { text: '나를 한 단어로 표현하면?',                             type: '대화' },
  { text: '평생 한 가지 음식만 먹는다면 뭐로?',                    type: '대화' },
  { text: '치킨 vs 피자, 하나만 평생 먹어야 한다면?',              type: '토론' },
  { text: '돈 많은 백수 vs 바쁜 전문직, 어느 쪽이 더 행복?',      type: '토론' },
  { text: '솔직한 친구 vs 착한 거짓말하는 친구',                   type: '토론' },
  { text: '외모 vs 성격, 첫 만남에서 더 중요한 건?',              type: '토론' },
  { text: '이성 간 "너 진짜 귀엽다" 멘트, 호감이다 VS 아니다',    type: '토론' },
  { text: '평생 여름 vs 평생 겨울',                              type: '토론' },
  { text: '더 불안한 애인의 말? "신경쓰지마" vs "나한테 할 말 없어?"', type: '토론' },
  { text: '자식 6명 vs 무(無)자식',                              type: '토론' },
  { text: '카톡 읽씹 vs 안읽씹, 어느 쪽이 더 나쁜가?',           type: '토론' },
];

// ============================================================
// HELPERS
// ============================================================

function genRoomId() {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function randomNickname() {
  const a = NICKNAME_ADJ[Math.floor(Math.random() * NICKNAME_ADJ.length)];
  const n = NICKNAME_NOUN[Math.floor(Math.random() * NICKNAME_NOUN.length)];
  return `${a} ${n}`;
}

function pickSuggestions(count = 5) {
  return [...WORD_POOL].sort(() => Math.random() - 0.5).slice(0, count);
}

function sanitizeRoom(room) {
  return {
    roomId:  room.roomId,
    hostId:  room.hostId,
    phase:   room.phase,
    players: room.players.map(p => ({
      id:       p.id,
      nickname: p.nickname,
      mistakes: p.mistakes,
      isReady:  p.isReady,
      isHost:   p.isHost,
    })),
  };
}

function makePlayer(id, nickname, isHost) {
  return {
    id, nickname,
    mistakes:             0,
    isReady:              isHost,
    isHost,
    forbiddenItems:       [],
    originalForbiddenItems: [],
    lastChatTime:         null,
    recentChatTimes:      [],
    consecutiveCount:     0,
  };
}

// ============================================================
// TIMER MANAGEMENT
// ============================================================

const activeTimers = {};

function clearRoomTimer(roomId) {
  if (activeTimers[roomId]) {
    clearInterval(activeTimers[roomId].interval);
    clearTimeout(activeTimers[roomId].timeout);
    delete activeTimers[roomId];
  }
}

function startTimer(roomId, duration, onTick, onEnd) {
  clearRoomTimer(roomId);
  let remaining = duration;
  activeTimers[roomId] = {
    interval: setInterval(() => { remaining--; onTick(remaining); }, 1000),
    timeout:  setTimeout(() => { clearRoomTimer(roomId); onEnd(); }, duration * 1000),
  };
}

// ============================================================
// GAME PHASE FUNCTIONS
// ============================================================

// ── submission ─────────────────────────────────────────────

function startWordSetting(roomId, index) {
  const room = rooms[roomId];
  if (!room) return;

  room.settingIndex   = index;
  room.submittedWords = [];
  room.votes          = {};
  room.playerVotes    = {};
  room.votingItems    = [];
  room.phase          = 'submission';
  room.suggestions    = pickSuggestions(5);

  const target = room.players[index];
  io.to(roomId).emit('phase-change', {
    phase:        'submission',
    settingIndex: index,
    totalPlayers: room.players.length,
    target:       { id: target.id, nickname: target.nickname },
    suggestions:  room.suggestions,
    timer:        TIMERS.submission,
  });

  startTimer(roomId, TIMERS.submission,
    r  => io.to(roomId).emit('timer-tick', r),
    () => endSubmission(roomId),
  );
}

function endSubmission(roomId) {
  const room = rooms[roomId];
  if (!room || room.phase !== 'submission') return;

  // fallback if nobody submitted
  if (room.submittedWords.length === 0) {
    room.submittedWords.push({
      playerId: 'system',
      word: room.suggestions[Math.floor(Math.random() * room.suggestions.length)],
    });
  }

  // 제출된 단어 + 기본 금칙어 3개 + 행동금칙어 3개 = 통합 votingItems
  const uniqueWords = [...new Set(room.submittedWords.map(w => w.word))];
  const defaults = [...DEFAULT_FORBIDDEN_WORDS]
    .filter(w => !uniqueWords.map(x => x.toLowerCase()).includes(w.toLowerCase()))
    .sort(() => Math.random() - 0.5)
    .slice(0, 3);
  const allWords   = [...uniqueWords, ...defaults];
  const votingItems = [
    ...allWords.map(w => ({ type: 'word', value: w })),
    ...ACTION_WORDS.map(a => ({ type: 'action', id: a.id, text: a.text, desc: a.desc })),
  ];

  room.votes       = {};
  room.playerVotes = {};
  votingItems.forEach((_, i) => { room.votes[i] = 0; });
  room.votingItems = votingItems;
  room.phase       = 'voting';

  io.to(roomId).emit('phase-change', {
    phase: 'voting',
    votingItems,
    timer: TIMERS.voting,
  });

  startTimer(roomId, TIMERS.voting,
    r  => io.to(roomId).emit('timer-tick', r),
    () => endVoting(roomId),
  );
}

// ── voting ──────────────────────────────────────────────────

function endVoting(roomId) {
  const room = rooms[roomId];
  if (!room || room.phase !== 'voting') return;
  clearRoomTimer(roomId);

  // 득표 순 정렬 → top 2
  const ranked = Object.entries(room.votes)
    .sort(([, a], [, b]) => b - a)
    .map(([idx]) => room.votingItems[parseInt(idx)])
    .filter(Boolean);

  const seen = new Set();
  const topItems = [];
  for (const item of ranked) {
    const key = item.type === 'word' ? `w:${item.value}` : `a:${item.id}`;
    if (!seen.has(key)) { seen.add(key); topItems.push(item); }
    if (topItems.length >= 2) break;
  }
  if (topItems.length === 0) {
    topItems.push(room.votingItems[0] || { type: 'word', value: '진짜' });
  }

  const player = room.players[room.settingIndex];
  player.forbiddenItems         = topItems.map(i => ({ ...i, caught: false }));
  player.originalForbiddenItems = topItems.map(i => ({ ...i, caught: false }));

  const nextIndex = room.settingIndex + 1;
  if (nextIndex < room.players.length) {
    startWordSetting(roomId, nextIndex);
  } else {
    // 모든 플레이어 금칙어 설정 완료 → 주제 투표
    startTopicVote(roomId);
  }
}

// ── topic vote ──────────────────────────────────────────────

function startTopicVote(roomId) {
  const room = rooms[roomId];
  if (!room) return;

  room.topicRound = (room.topicRound || 0) + 1;
  const shuffled  = [...TOPIC_POOL].sort(() => Math.random() - 0.5).slice(0, 4);
  const topics    = [...shuffled, { text: '자유 주제', type: '자유' }];

  room.phase            = 'topic-vote';
  room.topics           = topics;
  room.topicVotes       = topics.map(() => 0);
  room.playerTopicVotes = {};

  io.to(roomId).emit('phase-change', {
    phase:      'topic-vote',
    topics,
    timer:      TIMERS.topicVote,
    topicRound: room.topicRound,
    maxRounds:  MAX_TOPIC_ROUNDS,
  });

  startTimer(roomId, TIMERS.topicVote,
    r  => io.to(roomId).emit('timer-tick', r),
    () => endTopicVote(roomId),
  );
}

function endTopicVote(roomId) {
  clearRoomTimer(roomId);
  const room = rooms[roomId];
  if (!room) return;

  const max    = Math.max(...room.topicVotes);
  let winIdx   = room.topicVotes.indexOf(max);
  if (max === 0) winIdx = room.topics.length - 1; // 투표 없으면 자유주제
  room.selectedTopic = room.topics[winIdx];

  startPlaying(roomId);
}

// ── playing ─────────────────────────────────────────────────

function startPlaying(roomId) {
  const room = rooms[roomId];
  if (!room) return;

  room.phase       = 'playing';
  room.chatHistory = [];
  room.lastSenderId = null;

  const now = Date.now();

  // 각 플레이어: originalForbiddenItems 복사 + 행동금칙어 추적 초기화
  room.players.forEach(p => {
    p.forbiddenItems    = (p.originalForbiddenItems || []).map(i => ({ ...i, caught: false }));
    p.lastChatTime      = now;
    p.recentChatTimes   = [];
    p.consecutiveCount  = 0;
  });

  // 각 플레이어에게 개별 emit (자신의 금칙어는 숨김, 타인 금칙어는 공개)
  room.players.forEach(player => {
    const othersForbiddenWords = room.players
      .filter(p => p.id !== player.id)
      .map(p => ({
        id:           p.id,
        nickname:     p.nickname,
        forbiddenItems: (p.forbiddenItems || []).map(i => ({
          type:  i.type,
          value: i.value,
          id:    i.id,
          text:  i.text,
          caught: i.caught,
        })),
      }));

    io.to(player.id).emit('phase-change', {
      phase:               'playing',
      timer:               TIMERS.playing,
      topic:               room.selectedTopic,
      topicRound:          room.topicRound,
      maxRounds:           MAX_TOPIC_ROUNDS,
      othersForbiddenWords,
    });
  });

  // silent30 주기적 체크 (5초마다)
  const silentCheckInterval = setInterval(() => {
    if (!rooms[roomId] || rooms[roomId].phase !== 'playing') {
      clearInterval(silentCheckInterval);
      return;
    }
    const checkNow = Date.now();
    room.players.forEach(p => {
      const silentItem = (p.forbiddenItems || []).find(i => !i.caught && i.id === 'silent30');
      if (!silentItem) return;
      if (p.lastChatTime && checkNow - p.lastChatTime >= 30000) {
        silentItem.caught = true;
        p.mistakes++;
        const mistakeCounts = Object.fromEntries(room.players.map(pl => [pl.id, pl.mistakes]));
        const caught = { id: p.id, nickname: p.nickname, word: silentItem.text, isAction: true };
        // 본인에게: caught=null (이펙트 없음)
        io.to(p.id).emit('mistake-update', { caught: null, mistakeCounts });
        // 나머지에게: caught 정보 포함
        io.to(roomId).except(p.id).emit('mistake-update', { caught, mistakeCounts });
        // 중복 발각 방지
        p.lastChatTime = checkNow;
      }
    });
  }, 5000);

  startTimer(roomId, TIMERS.playing,
    r  => io.to(roomId).emit('timer-tick', r),
    () => {
      clearInterval(silentCheckInterval);
      if (!rooms[roomId] || rooms[roomId].phase !== 'playing') return;
      if (room.topicRound < MAX_TOPIC_ROUNDS) {
        startTopicVote(roomId);
      } else {
        endGame(roomId);
      }
    },
  );
}

// ── game over ────────────────────────────────────────────────

function endGame(roomId) {
  const room = rooms[roomId];
  if (!room) return;
  clearRoomTimer(roomId);

  // 실수 적을수록 상위 (오름차순)
  const sorted = [...room.players].sort((a, b) => a.mistakes - b.mistakes);

  io.to(roomId).emit('game-over', {
    players: sorted.map(p => ({ id: p.id, nickname: p.nickname, mistakes: p.mistakes })),
  });

  // 6초 후 대기실로 리셋
  setTimeout(() => {
    if (!rooms[roomId]) return;
    room.phase        = 'waiting';
    room.settingIndex = 0;
    room.topicRound   = 0;
    room.players.forEach(p => {
      p.isReady              = false;
      p.mistakes             = 0;
      p.forbiddenItems       = [];
      p.originalForbiddenItems = [];
    });
    io.to(roomId).emit('room-state', sanitizeRoom(room));
  }, 6000);
}

// ============================================================
// SOCKET.IO EVENT HANDLERS
// ============================================================

io.on('connection', (socket) => {
  console.log(`✅ Connected: ${socket.id}`);

  // ----------------------------------------------------------
  // CREATE ROOM
  // ----------------------------------------------------------
  socket.on('create-room', ({ nickname }, callback) => {
    const roomId = genRoomId();
    const nick   = nickname?.trim() || randomNickname();
    const player = makePlayer(socket.id, nick, true);

    rooms[roomId] = {
      roomId,
      hostId:        socket.id,
      phase:         'waiting',
      settingIndex:  0,
      topicRound:    0,
      players:       [player],
      submittedWords: [],
      votes:         {},
      playerVotes:   {},
      votingItems:   [],
      topics:        [],
      topicVotes:    [],
      playerTopicVotes: {},
      selectedTopic: null,
      chatHistory:   [],
      suggestions:   [],
      lastSenderId:  null,
    };

    socket.join(roomId);
    socket.roomId   = roomId;
    socket.nickname = nick;

    console.log(`🏠 Room created: ${roomId} by ${nick}`);
    callback({ success: true, roomId, player, room: sanitizeRoom(rooms[roomId]) });
  });

  // ----------------------------------------------------------
  // JOIN ROOM
  // ----------------------------------------------------------
  socket.on('join-room', ({ roomId, nickname }, callback) => {
    const room = rooms[roomId];
    if (!room)                    return callback({ success: false, error: '방을 찾을 수 없어요 😢' });
    if (room.phase !== 'waiting') return callback({ success: false, error: '이미 게임이 진행 중이에요 🎮' });
    if (room.players.length >= 8) return callback({ success: false, error: '방이 가득 찼어요 (최대 8명) 😅' });

    const nick   = nickname?.trim() || randomNickname();
    const player = makePlayer(socket.id, nick, false);

    room.players.push(player);
    socket.join(roomId);
    socket.roomId   = roomId;
    socket.nickname = nick;

    callback({ success: true, roomId, player, room: sanitizeRoom(room) });
    socket.to(roomId).emit('player-joined', { player, room: sanitizeRoom(room) });

    console.log(`👋 ${nick} joined room ${roomId}`);
  });

  // ----------------------------------------------------------
  // TOGGLE READY
  // ----------------------------------------------------------
  socket.on('toggle-ready', () => {
    const room = rooms[socket.roomId];
    if (!room || room.phase !== 'waiting') return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player || player.isHost) return;
    player.isReady = !player.isReady;
    io.to(socket.roomId).emit('room-state', sanitizeRoom(room));
  });

  // ----------------------------------------------------------
  // START GAME
  // ----------------------------------------------------------
  socket.on('start-game', () => {
    const room = rooms[socket.roomId];
    if (!room || room.hostId !== socket.id || room.phase !== 'waiting') return;

    if (room.players.length < 2)
      return socket.emit('error-msg', '최소 2명이 필요해요! 친구를 초대하세요 👋');

    const nonHost = room.players.filter(p => !p.isHost);
    if (nonHost.length > 0 && !nonHost.every(p => p.isReady))
      return socket.emit('error-msg', '아직 준비 안 된 플레이어가 있어요! ⏳');

    // 순서 섞기 + 상태 초기화
    room.players = room.players.sort(() => Math.random() - 0.5);
    room.topicRound = 0;
    room.players.forEach(p => {
      p.mistakes             = 0;
      p.forbiddenItems       = [];
      p.originalForbiddenItems = [];
      p.lastChatTime         = null;
      p.recentChatTimes      = [];
      p.consecutiveCount     = 0;
    });

    startWordSetting(socket.roomId, 0);
  });

  // ----------------------------------------------------------
  // SUBMIT WORD (submission phase)
  // ----------------------------------------------------------
  socket.on('submit-word', ({ word }) => {
    const room = rooms[socket.roomId];
    if (!room || room.phase !== 'submission') return;

    const cleaned = word?.trim();
    if (!cleaned || cleaned.length > 20) return;

    const target = room.players[room.settingIndex];
    if (socket.id === target.id) return;

    // 1인 1제출
    room.submittedWords = room.submittedWords.filter(w => w.playerId !== socket.id);
    room.submittedWords.push({ playerId: socket.id, word: cleaned });

    const nonTargetCount = room.players.length - 1;
    io.to(socket.roomId).emit('submission-progress', {
      submitted: room.submittedWords.length,
      total:     nonTargetCount,
    });

    if (room.submittedWords.length >= nonTargetCount) {
      clearRoomTimer(socket.roomId);
      endSubmission(socket.roomId);
    }
  });

  // ----------------------------------------------------------
  // VOTE ITEM (unified — word or action, by index)
  // ----------------------------------------------------------
  socket.on('vote-item', ({ itemIndex }) => {
    const room = rooms[socket.roomId];
    if (!room || room.phase !== 'voting') return;

    const target = room.players[room.settingIndex];
    if (socket.id === target.id)            return;
    if (room.votes[itemIndex] === undefined) return;

    const prevVote = room.playerVotes[socket.id];

    if (prevVote === itemIndex) {
      // 같은 항목 재클릭 → 투표 취소
      delete room.playerVotes[socket.id];
      room.votes[itemIndex] = Math.max(0, room.votes[itemIndex] - 1);
    } else {
      // 다른 항목 클릭 → 이전 표 취소 후 새 투표
      if (prevVote !== undefined) {
        room.votes[prevVote] = Math.max(0, room.votes[prevVote] - 1);
      }
      room.playerVotes[socket.id] = itemIndex;
      room.votes[itemIndex]++;
    }

    const voteCount      = Object.keys(room.playerVotes).length;
    const nonTargetCount = room.players.length - 1;

    io.to(socket.roomId).emit('vote-progress', {
      votes: room.votes,
      count: voteCount,
      total: nonTargetCount,
    });

    if (voteCount >= nonTargetCount) endVoting(socket.roomId);
  });

  // ----------------------------------------------------------
  // ADD CUSTOM TOPIC
  // ----------------------------------------------------------
  socket.on('add-topic', ({ text }) => {
    const room = rooms[socket.roomId];
    if (!room || room.phase !== 'topic-vote') return;

    const cleaned = text?.trim();
    if (!cleaned || cleaned.length > 50) return;

    // 🥚 이스터에그: /0820 입력 시 주제 투표 즉시 종료
    if (cleaned === '/0820') {
      clearRoomTimer(socket.roomId);
      endTopicVote(socket.roomId);
      return;
    }

    const newTopic = { text: cleaned, type: '커스텀' };
    room.topics.push(newTopic);
    room.topicVotes.push(0);
    const newIndex = room.topics.length - 1;

    io.to(socket.roomId).emit('topic-added', { topic: newTopic, index: newIndex });
  });

  // ----------------------------------------------------------
  // VOTE TOPIC
  // ----------------------------------------------------------
  socket.on('vote-topic', ({ topicIndex }) => {
    const room = rooms[socket.roomId];
    if (!room || room.phase !== 'topic-vote') return;
    if (topicIndex < 0 || topicIndex >= room.topicVotes.length) return;

    const prevVote = room.playerTopicVotes[socket.id];

    if (prevVote === topicIndex) {
      // 같은 항목 재클릭 → 투표 취소
      delete room.playerTopicVotes[socket.id];
      room.topicVotes[topicIndex] = Math.max(0, room.topicVotes[topicIndex] - 1);
    } else {
      // 다른 항목 클릭 → 이전 표 자동 취소 후 새 투표
      if (prevVote !== undefined) {
        room.topicVotes[prevVote] = Math.max(0, room.topicVotes[prevVote] - 1);
      }
      room.playerTopicVotes[socket.id] = topicIndex;
      room.topicVotes[topicIndex]++;
    }

    io.to(socket.roomId).emit('topic-vote-progress', { votes: room.topicVotes });

    if (Object.keys(room.playerTopicVotes).length >= room.players.length) {
      clearRoomTimer(socket.roomId);
      endTopicVote(socket.roomId);
    }
  });

  // ----------------------------------------------------------
  // CHAT MESSAGE (playing phase)
  // ----------------------------------------------------------
  socket.on('chat-message', ({ message }) => {
    const room = rooms[socket.roomId];
    if (!room || room.phase !== 'playing') return;

    const msg = message?.trim();
    if (!msg || msg.length > 200) return;

    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    // 🥚 이스터에그: /0820 입력 시 현재 라운드 즉시 종료
    if (msg === '/0820') {
      clearRoomTimer(socket.roomId);
      if (room.topicRound < MAX_TOPIC_ROUNDS) startTopicVote(socket.roomId);
      else endGame(socket.roomId);
      return;
    }

    const now = Date.now();
    player.lastChatTime = now;

    // ── 단어 금칙어 감지 ────────────────────────────────────
    const caughtWord = (player.forbiddenItems || []).find(item =>
      !item.caught &&
      item.type === 'word' &&
      msg.toLowerCase().includes(item.value.toLowerCase())
    );

    // ── burst3 감지 ─────────────────────────────────────────
    player.recentChatTimes.push(now);
    player.recentChatTimes = player.recentChatTimes.filter(t => now - t <= 5000);
    const burst3Item = !caughtWord
      ? (player.forbiddenItems || []).find(i => !i.caught && i.id === 'burst3')
      : null;
    const caughtBurst = burst3Item && player.recentChatTimes.length >= 3 ? burst3Item : null;

    // ── solo5 감지 ──────────────────────────────────────────
    if (room.lastSenderId === socket.id) {
      player.consecutiveCount++;
    } else {
      room.lastSenderId       = socket.id;
      player.consecutiveCount = 1;
      // 다른 플레이어들 연속 카운트 리셋
      room.players.filter(p => p.id !== socket.id).forEach(p => { p.consecutiveCount = 0; });
    }
    const solo5Item = !caughtWord && !caughtBurst
      ? (player.forbiddenItems || []).find(i => !i.caught && i.id === 'solo5')
      : null;
    const caughtSolo = solo5Item && player.consecutiveCount >= 5 ? solo5Item : null;

    const finalCaught = caughtWord || caughtBurst || caughtSolo;

    // ── split emit ──────────────────────────────────────────
    const baseEntry = {
      playerId:  socket.id,
      nickname:  player.nickname,
      message:   msg,
      timestamp: now,
    };

    // 본인: isForbidden=false (자기가 걸렸는지 모름)
    socket.emit('new-message', { ...baseEntry, isForbidden: false, forbiddenWord: null });
    // 타인: 발각 여부 포함
    socket.to(socket.roomId).emit('new-message', {
      ...baseEntry,
      isForbidden:  !!finalCaught,
      forbiddenWord: finalCaught ? (finalCaught.value || finalCaught.text) : null,
    });

    // ── 발각 처리 ───────────────────────────────────────────
    if (finalCaught) {
      finalCaught.caught = true;
      player.mistakes++;

      const mistakeCounts = Object.fromEntries(room.players.map(p => [p.id, p.mistakes]));
      const caught = {
        id:       player.id,
        nickname: player.nickname,
        word:     finalCaught.value || finalCaught.text,
        isAction: finalCaught.type === 'action',
      };

      // 본인: caught=null (이펙트 없음)
      socket.emit('mistake-update', { caught: null, mistakeCounts });
      // 타인: 발각 정보 포함
      socket.to(socket.roomId).emit('mistake-update', { caught, mistakeCounts });
    }
  });

  // ----------------------------------------------------------
  // EMOJI REACTION
  // ----------------------------------------------------------
  socket.on('reaction', ({ emoji }) => {
    const room   = rooms[socket.roomId];
    const player = room?.players.find(p => p.id === socket.id);
    if (!player) return;
    io.to(socket.roomId).emit('reaction', { nickname: player.nickname, emoji });
  });

  // ----------------------------------------------------------
  // DISCONNECT
  // ----------------------------------------------------------
  socket.on('disconnect', () => {
    const room = rooms[socket.roomId];
    if (!room) return;

    const leaving = room.players.find(p => p.id === socket.id);
    if (!leaving) return;

    room.players = room.players.filter(p => p.id !== socket.id);
    console.log(`👋 ${leaving.nickname} left room ${socket.roomId}`);

    if (room.players.length === 0) {
      clearRoomTimer(socket.roomId);
      delete rooms[socket.roomId];
      return;
    }

    if (room.hostId === socket.id) {
      room.players[0].isHost = true;
      room.hostId = room.players[0].id;
      console.log(`👑 Host transferred to ${room.players[0].nickname}`);
    }

    io.to(socket.roomId).emit('player-left', {
      nickname: leaving.nickname,
      room:     sanitizeRoom(room),
    });

    if (room.phase !== 'waiting' && room.players.length < 2) {
      clearRoomTimer(socket.roomId);
      io.to(socket.roomId).emit('error-msg', '플레이어가 부족해서 게임이 종료됐어요 😢');
      endGame(socket.roomId);
    } else if (room.phase === 'waiting') {
      io.to(socket.roomId).emit('room-state', sanitizeRoom(room));
    }
  });
});

// ============================================================
// START SERVER
// ============================================================

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('');
  console.log('🎮 ================================');
  console.log('   금칙어 게임 서버 시작!');
  console.log(`   http://localhost:${PORT}`);
  console.log('🎮 ================================');
  console.log('');
});
