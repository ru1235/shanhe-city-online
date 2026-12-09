const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const roomLifetime = 7 * 24 * 60 * 60 * 1000;
const activeRoomExpiry = Date.UTC(9999, 11, 31);
const turnDuration = 90 * 1000;
const roomPattern = /^[A-HJ-NP-Z2-9]{8}$/;
const tokenPattern = /^[a-f0-9]{64}$/;
const recoveryPattern = /^[a-f0-9]{32}$/;
const chatLimit = 50;
const chatCooldown = 1200;

class RoomError extends Error {
  constructor(status, message, reason) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

function reply(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function randomBytes(size) {
  return crypto.getRandomValues(new Uint8Array(size));
}

function randomFraction() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
}

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function digest(token) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}

function roomCode() {
  return Array.from(randomBytes(8), (byte) => alphabet[byte % alphabet.length]).join('');
}

function nickname(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  if ([...cleaned].length > 14) throw new RoomError(400, '昵称最多 14 个字符。');
  return cleaned || fallback;
}

async function payload(request) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) throw new RoomError(403, '请在联机大厅操作。');
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) throw new RoomError(400, '请求格式有误。');
  const reader = request.body?.getReader();
  if (!reader) throw new RoomError(400, '请求格式有误。');
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2048) {
      await reader.cancel();
      throw new RoomError(413, '请求内容过长。');
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const data = JSON.parse(text + decoder.decode());
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new RoomError(400, '请求格式有误。');
  }
}

function visibleGame(game, seat) {
  if (!game?.skill) return game;
  const choice = game.skill.choice;
  return {
    ...game,
    skill: { ...game.skill, choice: game.current === seat || !choice ? choice : { level: choice.level } },
    players: game.players.map((player, index) => ({
      ...player, hand: index === seat ? player.hand : [], handCount: player.hand.length,
    })),
  };
}

function snapshot(code, revision, state, seat) {
  return {
    code, revision, seat, capacity: state.capacity, board: state.board ?? originalBoard.id,
    mode: state.mode ?? 'classic',
    winRule: state.winRule ?? 'bankruptcy',
    deadline: state.deadline, debtGrace: Boolean(state.debtGrace), time: Date.now(),
    members: state.members.map(({ name }) => ({ name })), game: visibleGame(state.game, seat),
  };
}

async function findRoom(db, code, now, includeChat = false) {
  const query = includeChat
    ? 'SELECT rooms.revision, rooms.state, room_chats.revision AS chat_revision, room_chats.messages FROM rooms LEFT JOIN room_chats ON rooms.code = room_chats.code WHERE rooms.code = ? AND rooms.expires > ?'
    : 'SELECT revision, state FROM rooms WHERE code = ? AND expires > ?';
  const row = await db.prepare(query).bind(code, now).first();
  if (!row) throw new RoomError(404, '没有找到房间。请核对房间码或请房主重新建房。');
  return {
    revision: row.revision, state: JSON.parse(row.state),
    chatRevision: row.chat_revision ?? 0, chatMessages: row.messages,
  };
}

function readRoomChanges(request, code, revision, state, seat, chatRevision, chatMessages) {
  const tag = request.headers.get('If-None-Match') ?? '';
  const [, previousRoom, previousChat] = tag.match(/^"(\d+)(?::(\d+))?"$/) ?? [];
  const sameRoom = Number(previousRoom) === revision;
  const sameChat = previousRoom && previousChat === undefined || Number(previousChat) === chatRevision;
  if (sameRoom && sameChat) return new Response(null, { status: 304, headers: { 'Cache-Control': 'no-store' } });
  return reply({
    room: sameRoom ? undefined : snapshot(code, revision, state, seat),
    chat: sameChat ? undefined : { revision: chatRevision, messages: JSON.parse(chatMessages ?? '[]') },
  });
}

async function postRoomChat(db, request, code, member, now) {
  const { message } = await payload(request);
  const text = typeof message === 'string' ? message.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim() : '';
  if (!text || [...text].length > 240) throw new RoomError(400, '请输入 1 至 240 个字符。');
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const row = await db.prepare('SELECT revision, messages FROM room_chats WHERE code = ?').bind(code).first();
    const revision = (row?.revision ?? 0) + 1;
    const messages = JSON.parse(row?.messages ?? '[]');
    if (messages.some((line) => line.name === member.name && now - line.time < chatCooldown)) {
      throw new RoomError(429, '发送太快，请稍等一下。');
    }
    const next = [...messages.slice(-(chatLimit - 1)), { id: revision, name: member.name, text, time: now }];
    const saved = row ? await db.prepare('UPDATE room_chats SET revision = ?, messages = ? WHERE code = ? AND revision = ?')
      .bind(revision, JSON.stringify(next), code, row.revision).run()
      : await db.prepare('INSERT INTO room_chats (code, messages) VALUES (?, ?) ON CONFLICT (code) DO NOTHING')
        .bind(code, JSON.stringify(next)).run();
    if (saved.meta.changes === 1) return reply({ chat: { revision, messages: next } }, 201);
  }
  throw new RoomError(409, '聊天正在更新，请再试一次。');
}

async function updateRoom(db, code, revision, state, now) {
  const expires = state.game && state.game.phase !== 'ended' ? activeRoomExpiry : now + roomLifetime;
  const updated = await db.prepare('UPDATE rooms SET revision = revision + 1, state = ?, expires = ? WHERE code = ? AND revision = ? AND expires > ?')
    .bind(JSON.stringify(state), expires, code, revision, now).run();
  return updated.meta.changes === 1;
}

async function createRoom(db, request, now, ctx) {
  const data = await payload(request);
  if (![2, 3, 4].includes(data.capacity)) throw new RoomError(400, '请选择有效的人数上限。');
  const token = hex(randomBytes(32));
  const key = await digest(token);
  const board = data.board === cityBoard.id ? cityBoard.id : originalBoard.id;
  const mode = data.mode ?? 'classic';
  if (mode !== 'classic' && (mode !== 'teams' || board !== cityBoard.id || data.capacity !== 4)) {
    throw new RoomError(400, '双人组队需要使用城市棋盘并开设四人房间。');
  }
  const winRule = data.winRule ?? 'bankruptcy';
  if (!['bankruptcy', 'assets'].includes(winRule)) throw new RoomError(400, '请选择有效的胜负规则。');
  const state = { capacity: data.capacity, board, mode, winRule, deadline: null, game: null,
    members: [{ name: nickname(data.name, playerStyles[0].nickname), key }] };
  for (let i = 0; i < 4; i += 1) {
    const code = roomCode();
    const wrote = await db.prepare('INSERT OR IGNORE INTO rooms (code, state, expires) VALUES (?, ?, ?)')
      .bind(code, JSON.stringify(state), now + roomLifetime).run();
    if (wrote.meta.changes === 1) {
      ctx?.waitUntil(db.prepare('DELETE FROM rooms WHERE code IN (SELECT code FROM rooms WHERE expires <= ? LIMIT 30)').bind(now).run().catch(() => {}));
      return reply({ token, room: snapshot(code, 1, state, 0) }, 201);
    }
  }
  throw new RoomError(503, '房间暂时无法建立，请重试。');
}

async function joinRoom(db, request, code, now) {
  const data = await payload(request);
  const token = hex(randomBytes(32));
  const key = await digest(token);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { revision, state } = await findRoom(db, code, now);
    if (state.game) throw new RoomError(409, '本局已经开始。原玩家可以用续局码回到原座位。', 'ROOM_STARTED');
    const seat = state.members.length;
    if (seat >= state.capacity) throw new RoomError(409, '房间已满，请加入其他房间。');
    const name = nickname(data.name, playerStyles[seat].nickname);
    if (state.members.some((member) => member.name === name)) throw new RoomError(409, '这个昵称已被使用，请换一个。');
    state.members.push({ name, key });
    if (await updateRoom(db, code, revision, state, now)) return reply({ token, room: snapshot(code, revision + 1, state, seat) }, 201);
  }
  throw new RoomError(409, '房间成员正在变动，请重试。');
}

async function reviseMember(db, code, now, matches, changes, invalidMessage) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { revision, state } = await findRoom(db, code, now);
    const seat = state.members.findIndex(matches);
    if (seat === -1) throw new RoomError(403, invalidMessage);
    if (changes.key && state.members[seat].key === changes.key) return snapshot(code, revision, state, seat);
    Object.assign(state.members[seat], changes);
    if (await updateRoom(db, code, revision, state, now)) return snapshot(code, revision + 1, state, seat);
  }
  throw new RoomError(409, '房间正在更新，请重试。');
}

async function issueRecovery(db, request, code, now, key) {
  await payload(request);
  const recovery = hex(randomBytes(16));
  const recoveryKey = await digest(recovery);
  const room = await reviseMember(db, code, now, (member) => member.key === key,
    { recoveryKey }, '这个席位已失效，请用新的续局码回房。');
  return reply({ recovery, room });
}

async function recoverRoom(db, request, code, now) {
  const { recovery, attempt } = await payload(request);
  if (typeof recovery !== 'string' || !recoveryPattern.test(recovery)) throw new RoomError(400, '请核对 32 位续局码。');
  if (attempt !== undefined && (typeof attempt !== 'string' || !recoveryPattern.test(attempt))) {
    throw new RoomError(400, '续局请求无效，请刷新后重试。');
  }
  const recoveryKey = await digest(recovery);
  // A browser retry after a lost response must get back the same seat token.
  const token = attempt ? await digest(`shanhe-recovery:${code}:${recovery}:${attempt}`) : hex(randomBytes(32));
  const key = await digest(token);
  const room = await reviseMember(db, code, now, (member) => member.recoveryKey === recoveryKey || member.key === key,
    { key, recoveryKey: null }, '续局码无效或已使用，请在原设备重新生成。');
  return reply({ token, room });
}

const tradeResponses = ['trade-accept', 'trade-decline', 'trade-cancel'];

function applyPlayerAction(game, seat, data) {
  const { action, answer } = data;
  if (action === 'trade-propose') return proposeTrade(game, seat, data);
  if (tradeResponses.includes(action)) return respondToTrade(game, seat, data.id, action);
  if (action === 'team-aid') return giveTeamAid(game, seat, data.to, data.amount);
  if (seat !== game.current) return false;
  if (action === 'use-skill') return useSkill(game, seat, data.id, data.value, randomFraction);
  if (action === 'claim-skill') return claimSkill(game, data.id);
  if (action === 'debt-sell' || action === 'debt-downgrade') {
    return settleDebtWithShop(game, data.position, action === 'debt-downgrade');
  }
  if (action === 'roll') return rollDice(game, randomFraction);
  if (action === 'move') return movePawn(game, randomFraction);
  if (action === 'switch' || action === 'stay') return chooseRoute(game, action === 'switch', randomFraction);
  if (action === 'buy') return acceptOffer(game, randomFraction);
  if (action === 'pay-rent') return payRent(game);
  if (action === 'answer' && Number.isInteger(answer) && answer >= 0 && answer < 3) return answerQuiz(game, answer);
  if (action === 'next') return nextTurn(game);
  return false;
}

function autoFinishTurn(game) {
  const seat = game.current;
  if (game.phase === 'roll') rollDice(game, randomFraction);
  if (game.phase === 'move') movePawn(game, randomFraction);
  if (game.current !== seat) return;
  if (game.phase === 'transfer') chooseRoute(game, false, randomFraction);
  if (game.current !== seat) return;
  if (game.phase === 'rent') payRent(game);
  if (game.current !== seat) return;
  if (game.phase === 'quiz') answerQuiz(game, -1);
  if (game.phase === 'skill-pick') {
    const { options } = game.skill.choice;
    claimSkill(game, options[Math.floor(randomFraction() * options.length)]);
  }
  nextTurn(game);
}

function applyRoomAction(state, seat, data, now) {
  const { action } = data;
  const mode = state.mode ?? 'classic';
  const minimumPlayers = mode === 'teams' ? 4 : 2;
  if (action === 'start' && seat === 0 && !state.game && state.members.length >= minimumPlayers) {
    delete state.limit;
    state.game = newGame(state.members.map((member) => member.name), state.board ?? originalBoard.id,
      { mode, winRule: state.winRule, rng: randomFraction });
    state.deadline = now + turnDuration;
    return true;
  }
  const game = state.game;
  if (!game || game.phase === 'ended') return false;
  const previousPlayer = game.current;
  const previousPhase = game.phase;
  if (now >= state.deadline) {
    if (action !== 'timeout') return false;
    if (game.phase === 'debt') {
      if (!state.debtGrace) {
        state.debtGrace = true;
        state.deadline = now + turnDuration;
        record(game, `等待${currentPlayer(game).name}选择还款方式，追加 90 秒重连时间。`);
        return true;
      }
      failDebt(game, true);
    } else {
      record(game, `${currentPlayer(game).name} 超时，本回合自动结算。`);
      autoFinishTurn(game);
    }
  } else if (!applyPlayerAction(game, seat, data)) {
    return false;
  }
  clearInvalidTrades(game);
  if (game.phase === 'ended') {
    state.deadline = null;
    delete state.debtGrace;
  } else if (game.current !== previousPlayer ||
      (game.phase === 'debt' || previousPhase === 'debt') &&
      (game.phase !== previousPhase || action === 'debt-sell' || action === 'debt-downgrade')) {
    state.deadline = now + turnDuration;
    delete state.debtGrace;
  }
  return true;
}

function upgradeRoom(state, now) {
  const game = state.game;
  if (!game || game.phase === 'ended' || game.limit === undefined) return false;
  const previousPlayer = game.current;
  const previousPhase = game.phase;
  upgradeFixedRoundGame(game);
  delete state.limit;
  if (game.phase === 'ended') state.deadline = null;
  else if (game.current !== previousPlayer || game.phase === 'debt' && previousPhase !== 'debt') state.deadline = now + turnDuration;
  return true;
}

async function roomRequest(request, env, ctx) {
  const db = env.DB;
  if (!db) throw new RoomError(503, '联机服务正在准备，请稍后再试。');
  const now = Date.now();
  const pathname = new URL(request.url).pathname;
  if (pathname === '/api/rooms' && request.method === 'POST') return createRoom(db, request, now, ctx);
  const [, code, operation] = pathname.match(/^\/api\/rooms\/([^/]+)(?:\/(join|action|recovery|recover|chat))?$/) ?? [];
  if (!code || !roomPattern.test(code)) throw new RoomError(404, '房间码无效。');
  if (operation === 'join' && request.method === 'POST') return joinRoom(db, request, code, now);
  if (operation === 'recover' && request.method === 'POST') return recoverRoom(db, request, code, now);

  const token = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  if (!tokenPattern.test(token)) throw new RoomError(401, '请先加入房间。');
  const key = await digest(token);
  if (operation === 'recovery' && request.method === 'POST') return issueRecovery(db, request, code, now, key);
  const polling = !operation && request.method === 'GET';
  let { revision, state, chatRevision, chatMessages } = await findRoom(db, code, now, polling);
  const seat = state.members.findIndex((member) => member.key === key);
  if (seat === -1) throw new RoomError(403, '这个席位已失效。已有新续局码时，可用它回房。');
  if (operation === 'chat' && request.method === 'POST') return postRoomChat(db, request, code, state.members[seat], now);
  if (upgradeRoom(state, now)) {
    if (!(await updateRoom(db, code, revision, state, now))) throw new RoomError(409, '房间已更新，正在同步。');
    revision += 1;
  }
  if (polling) return readRoomChanges(request, code, revision, state, seat, chatRevision, chatMessages);
  if (operation !== 'action' || request.method !== 'POST') throw new RoomError(405, '不支持此操作。');

  const data = await payload(request);
  if (data.revision !== revision) throw new RoomError(409, '房间已更新，正在同步。');
  if (data.action === 'leave' && !state.game) {
    state.members.splice(seat, 1);
    if (state.members.length === 0) {
      const deleted = await db.prepare('DELETE FROM rooms WHERE code = ? AND revision = ?').bind(code, revision).run();
      if (deleted.meta.changes !== 1) throw new RoomError(409, '房间已更新，正在同步。');
      return reply({ left: true });
    }
  } else if (!applyRoomAction(state, seat, data, now)) {
    throw new RoomError(409, '当前无法执行这个操作，正在同步房间。');
  }
  if (!(await updateRoom(db, code, revision, state, now))) throw new RoomError(409, '房间已更新，正在同步。');
  if (data.action === 'leave') return reply({ left: true });
  return reply({ room: snapshot(code, revision + 1, state, seat) });
}

export default {
  async fetch(request, env, ctx) {
    const pathname = new URL(request.url).pathname;
    if (pathname.startsWith('/api/')) {
      try {
        return await roomRequest(request, env, ctx);
      } catch (error) {
        if (error instanceof RoomError) return reply({ error: error.message, reason: error.reason }, error.status);
        console.error('Room request failed', error.message);
        return reply({ error: '联机服务暂时不可用，请重试。' }, 503);
      }
    }
    const asset = WEB_ASSETS[pathname === '/' ? '/index.html' : pathname];
    if (!asset || !Object.hasOwn(WEB_ASSETS, pathname === '/' ? '/index.html' : pathname)) return new Response('Not found', { status: 404 });
    const body = asset.type === 'image/jpeg' ? Uint8Array.from(atob(asset.body), (letter) => letter.charCodeAt(0)) : asset.body;
    return new Response(request.method === 'HEAD' ? null : body, { headers: {
      'Content-Type': asset.type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    } });
  },
};
