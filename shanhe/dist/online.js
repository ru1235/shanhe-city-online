const byId = (id) => document.getElementById(id);
const normalizedCode = (value) => value.toUpperCase().trim();
const validCode = (value) => /^[A-HJ-NP-Z2-9]{8}$/.test(value);
const storedKey = (code) => `shanhe-seat:${code}`;
const lastRoomKey = 'shanhe-last-room';
const storageAreas = ['sessionStorage', 'localStorage'];
const roomURL = (code) => new URL(`?room=${code}`, location.href);

let room = null;
let credential = null;
let sending = null;
let entering = false;
let pollTimer;
let syncing = false;
let clockOffset = 0;

function stateMessage(message) {
  byId(game ? 'arena-message' : 'lobby-message').textContent = message;
}

function setEntryMode(selected, code) {
  for (const mode of ['create', 'join', 'recover']) {
    byId(`${mode}-mode`).setAttribute('aria-pressed', String(mode === selected));
    byId(`${mode}-room`).hidden = mode !== selected;
  }
  if (code) {
    byId('join-room').elements.code.value = code;
    byId('recover-room').elements.code.value = code;
  }
}

function useStorage(area, run) {
  try { return run(window[area]); } catch { return null; }
}

function readSeat(code) {
  for (const area of storageAreas) {
    const token = useStorage(area, (storage) => storage.getItem(storedKey(code)));
    if (/^[a-f0-9]{64}$/.test(token ?? '')) return token;
  }
  return null;
}

function rememberSeat({ code, token }) {
  for (const area of storageAreas) useStorage(area, (storage) => {
    storage.setItem(storedKey(code), token);
    storage.setItem(lastRoomKey, code);
  });
}

function forgetSeat({ code, token }) {
  for (const area of storageAreas) useStorage(area, (storage) => {
    if (storage.getItem(storedKey(code)) !== token) return;
    storage.removeItem(storedKey(code));
    if (storage.getItem(lastRoomKey) === code) storage.removeItem(lastRoomKey);
  });
}

function recoveryAttempt(code) {
  const key = `shanhe-recovery-attempt:${code}`;
  for (const area of storageAreas) {
    const previous = useStorage(area, (storage) => storage.getItem(key));
    if (/^[a-f0-9]{32}$/.test(previous ?? '')) return previous;
  }
  const attempt = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  for (const area of storageAreas) useStorage(area, (storage) => storage.setItem(key, attempt));
  return attempt;
}

function showResumeButton() {
  const button = byId('resume-seat');
  const code = storageAreas.map((area) => useStorage(area, (storage) => storage.getItem(lastRoomKey)))
    .find((candidate) => candidate && validCode(candidate) && readSeat(candidate));
  button.hidden = !code || Boolean(credential);
  button.dataset.code = code ?? '';
  if (code) button.textContent = `继续上局 · ${code}`;
}

function resumeSeat(code) {
  if (credential || entering || !validCode(code)) return false;
  const token = readSeat(code);
  if (!token) return false;
  credential = { code, token };
  history.replaceState(null, '', roomURL(code));
  renderWaiting();
  byId('lobby-button').hidden = false;
  byId('lobby-button').textContent = '返回大厅';
  byId('lobby-button').dataset.action = 'pause-room';
  stateMessage('正在回到原座位…');
  scheduleSync(0);
  return true;
}

function showClock() {
  if (!room?.deadline || game?.phase === 'ended') return;
  const clock = byId('turn-clock');
  if (!clock) return;
  const seconds = Math.max(0, Math.ceil((room.deadline - Date.now() - clockOffset) / 1000));
  clock.textContent = `${seconds} 秒`;
  const debtClock = byId('debt-clock');
  if (debtClock) debtClock.textContent = ` · 剩余 ${seconds} 秒`;
  if (seconds === 0 && !sending && !motion && !syncing && document.visibilityState === 'visible') sendAction('timeout');
}

async function requestRoom(path, { body, token, revision } = {}) {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (revision) headers.set('If-None-Match', `"${revision}"`);
  if (body) headers.set('Content-Type', 'application/json');
  const response = await fetch(`/api/rooms${path}`, {
    method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store', signal: AbortSignal.timeout(9000),
  });
  if (response.status === 304) return null;
  let data;
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) {
    const error = new Error(data.error || '无法连接到房间服务，请重试。');
    error.status = response.status;
    error.reason = data.reason;
    throw error;
  }
  if (!data.room && !data.left && !data.chat) throw new Error('暂时无法连接到房间，请重试。');
  return data;
}

function renderWaiting() {
  const waiting = byId('waiting-panel');
  waiting.hidden = !room || Boolean(game);
  byId('entry-panel').hidden = Boolean(credential);
  showResumeButton();
  if (!room || game) return;
  const { code, members, capacity, seat } = room;
  const host = seat === 0;
  const teamMode = room.mode === 'teams';
  const winLabel = room.winRule === 'assets' ? `${assetRaceRounds} 轮资产赛` : '破产赛';
  const ready = members.length >= (teamMode ? 4 : 2);
  const waitingMessage = teamMode && !ready ? '满 4 人后开赛。第 1、3 位为赤队，第 2、4 位为青队。'
    : host ? (ready ? '可以开赛。' : '至少 2 人才可开赛。') : '等待房主开始比赛。';
  const roster = members.map(({ name }, index) => `<li>${token(index)}<strong>${escapeText(name)}</strong>
    ${teamMode ? teamBadge(index) : ''}${index === 0 || index === seat ? `<small>${index === 0 ? '房主' : ''}${index === seat ? (index === 0 ? ' · 你' : '你') : ''}</small>` : ''}</li>`).join('');
  waiting.innerHTML = `<div class="room-kicker">${room.board === cityBoard.id ? '双圈城市棋盘' : '省份棋盘'} · ${members.length} / ${capacity} 人 · ${teamMode ? '双人组队' : '个人赛'} · ${winLabel}</div>
    <h2 class="room-code">${code}</h2>
    <div class="waiting-tools"><button type="button" class="soft-button" data-action="copy">复制邀请链接</button>
    <button type="button" class="soft-button" data-action="recovery-dialog">续局码</button></div>
    <ol class="room-roster">${roster}</ol>
    <p class="room-kicker">${waitingMessage}</p>
    <div class="dialog-actions"><button type="button" class="soft-button" data-action="lobby" ${sending ? 'disabled' : ''}>退出并释放座位</button>
    ${host ? `<button type="button" class="primary-button" data-action="start" ${sending || !ready ? 'disabled' : ''}>开始比赛</button>` : ''}</div>`;
}

function reflectRoom(next) {
  if (room?.code === next.code && room.revision >= next.revision) return;
  const old = game;
  const oldPhase = old?.phase;
  room = next;
  game = next.game;
  clockOffset = next.time - Date.now();
  const active = Boolean(game);
  byId('arena').hidden = !active;
  byId('lobby').hidden = active;
  const lobbyButton = byId('lobby-button');
  const ended = game?.phase === 'ended';
  lobbyButton.hidden = false;
  lobbyButton.textContent = ended ? '返回大厅' : '暂离房间';
  lobbyButton.dataset.action = ended ? 'lobby' : 'pause-room';
  byId('arena-code').textContent = `房间 ${room.code}`;
  if (active) {
    const board = boardFor(game);
    const sameTurn = old && old.current === game.current && old.round === game.round;
    const seat = old?.current;
    let from = old?.players[seat]?.position;
    const to = game.players[seat]?.position;
    const swapped = sameTurn && game.skill?.turn.swappedWith !== undefined && old.skill?.turn.swappedWith === undefined;
    if (swapped) {
      clearPawnFeedback();
      render();
    } else if (['roll', 'move', 'transfer'].includes(oldPhase) && from !== undefined && to !== undefined && from !== to) {
      const destinationRoute = routeFor(board, to);
      if (oldPhase === 'transfer' && routeFor(board, from) !== destinationRoute) {
        from = board.tiles[from].destination ?? from;
      }
      const steps = (to - from + destinationRoute.length) % destinationRoute.length;
      if (sameTurn && !game.players[seat].bankrupt && game.phase !== 'ended' && !reducedMotion.matches &&
          routeFor(board, from) === destinationRoute && steps > 0 && steps <= 14) {
        animateMove(seat, from, to);
      } else {
        motion = null;
        showLanding(seat, to);
        render();
      }
    } else {
      if (motion && (game.phase === 'ended' || game.players[motion.seat].bankrupt ||
          game.players[motion.seat].position !== motion.destination)) motion = null;
      render();
    }
    if (oldPhase && oldPhase !== 'ended' && game.phase === 'ended' && !elements.dialog.open) showResult();
  }
  renderWaiting();
  placeRoomChat();
  stateMessage('');
}

function leaveRoom(message = '', forget = false, recoverCode = '') {
  clearTimeout(pollTimer);
  if (forget && credential) forgetSeat(credential);
  room = null;
  game = null;
  credential = null;
  resetRoomChat();
  clearPawnFeedback();
  if (elements.dialog.open) elements.dialog.close();
  history.replaceState(null, '', recoverCode ? roomURL(recoverCode) : location.pathname);
  byId('arena').hidden = true;
  byId('lobby-button').hidden = true;
  byId('lobby').hidden = false;
  byId('arena-message').textContent = '';
  setEntryMode(recoverCode ? 'recover' : 'create', recoverCode);
  renderWaiting();
  stateMessage(message);
}

function scheduleSync(delay = document.hidden ? 4000 : 1600) {
  clearTimeout(pollTimer);
  if (credential) pollTimer = setTimeout(syncRoom, delay);
}

async function syncRoom() {
  if (!credential || syncing || sending) {
    scheduleSync();
    return;
  }
  syncing = true;
  const connection = credential;
  try {
    const revision = room ? `${room.revision}:${roomChatRevision}` : undefined;
    const result = await requestRoom(`/${connection.code}`, { token: connection.token, revision });
    if (credential !== connection) return;
    if (result) {
      if (!room) rememberSeat(connection);
      if (result.room) reflectRoom(result.room);
      if (result.chat) receiveRoomChat(result.chat);
    } else stateMessage('');
  } catch (error) {
    if (credential !== connection) return;
    if ([401, 403, 404].includes(error.status)) {
      leaveRoom(error.message, true, error.status === 404 ? '' : connection.code);
      return;
    }
    stateMessage('连接暂时中断，正在重连…');
  } finally {
    syncing = false;
    scheduleSync();
  }
}

async function sendAction(action, values = {}, feedback) {
  if (!room || !credential || sending) return false;
  const head = room.revision;
  const connection = credential;
  const focusAfterRoll = action === 'roll' && elements['turn-actions'].contains(document.activeElement);
  sending = action;
  if (game && action !== 'timeout') renderTurn();
  if (game) {
    renderPlayTools();
    renderSkillUi();
  }
  if (!game) renderWaiting();
  try {
    const result = await requestRoom(`/${room.code}/action`, {
      token: connection.token, body: { ...values, action, revision: head },
    });
    if (credential !== connection) return false;
    if (result.left) leaveRoom('', true);
    else reflectRoom(result.room);
    return true;
  } catch (error) {
    if (credential === connection) {
      const message = error.status ? error.message : '连接暂时中断，请重试。';
      if (feedback?.isConnected) feedback.textContent = message;
      else stateMessage(message);
    }
    return false;
  } finally {
    sending = null;
    if (game) {
      renderTurn();
      renderPlayTools();
      renderSkillUi();
      if (focusAfterRoll && document.activeElement === document.body && !elements.dialog.open) {
        elements['turn-actions'].querySelector('[data-action="move"]:not(:disabled)')?.focus({ preventScroll: true });
      }
    }
    else renderWaiting();
    scheduleSync(250);
  }
}

async function enterRoom(form) {
  const button = form.querySelector('button[type="submit"]');
  if (button.disabled || credential || entering) return;
  const data = new FormData(form);
  const creating = form.id === 'create-room';
  const recovering = form.id === 'recover-room';
  const code = creating ? '' : normalizedCode(data.get('code'));
  if (!creating && !validCode(code)) {
    stateMessage('请输入有效的 8 位房间码。');
    return;
  }
  if (!creating && !recovering && resumeSeat(code)) return;
  const recovery = recovering ? data.get('recovery').toLowerCase().replace(/[\s-]/g, '') : '';
  if (recovering && !/^[a-f0-9]{32}$/.test(recovery)) {
    stateMessage('请粘贴完整的 32 位续局码。');
    return;
  }
  entering = true;
  const name = data.get('name');
  const path = creating ? '' : `/${code}/${recovering ? 'recover' : 'join'}`;
  button.disabled = true;
  stateMessage(creating ? '正在创建房间…' : recovering ? '正在回到原座位…' : '正在加入房间…');
  try {
    const mode = data.get('mode');
    const body = creating ? { name, capacity: mode === 'teams' ? 4 : Number(data.get('capacity')), board: cityBoard.id, mode, winRule: data.get('winRule') }
      : recovering ? { recovery, attempt: recoveryAttempt(code) } : { name };
    const result = await requestRoom(path, { body });
    credential = { code: result.room.code, token: result.token };
    rememberSeat(credential);
    if (recovering) {
      for (const area of storageAreas) useStorage(area, (storage) => storage.removeItem(`shanhe-recovery-attempt:${code}`));
      form.elements.recovery.value = '';
    }
    history.replaceState(null, '', roomURL(credential.code));
    reflectRoom(result.room);
    scheduleSync();
  } catch (error) {
    if (error.reason === 'ROOM_STARTED') setEntryMode('recover', code);
    stateMessage(error.status ? error.message : '无法连接到房间服务，请重试。');
  } finally {
    button.disabled = false;
    entering = false;
  }
}

async function copyInvitation() {
  if (!room) return;
  const url = roomURL(room.code).href;
  try {
    await navigator.clipboard.writeText(url);
    stateMessage('已复制邀请链接。');
  } catch {
    showDialog('邀请朋友', `<p class="dialog-summary">房间码 <strong>${room.code}</strong></p>
      <label class="field">邀请链接<input class="share-field" readonly value="${escapeText(url)}"></label>`);
    document.querySelector('.share-field').select();
  }
}

function showRecoveryDialog() {
  if (!credential || !room) return;
  showDialog('跨设备续局', `<p class="dialog-summary">换设备或浏览器前，生成并保存自己的续局码。在另一端打开房间邀请链接，点「续局回房」并粘贴。续局码仅供自己使用，每次使用后失效。</p>
    <div id="recovery-content"><div class="dialog-actions"><button type="button" class="primary-button" data-action="issue-recovery">生成新续局码</button></div></div>
    <p id="recovery-status" class="room-message" role="status"></p>`);
}

async function generateRecovery(button) {
  if (!credential || button.disabled) return;
  const connection = credential;
  const content = byId('recovery-content');
  const status = byId('recovery-status');
  button.disabled = true;
  status.textContent = '正在生成续局码…';
  try {
    const data = await requestRoom(`/${connection.code}/recovery`, { body: {}, token: connection.token });
    if (credential !== connection) return;
    reflectRoom(data.room);
    if (!elements.dialog.open || byId('recovery-content') !== content) return;
    content.innerHTML = `<label class="field">你的续局码<input id="recovery-code" class="share-field recovery-input" readonly value="${escapeText(data.recovery)}"></label>
      <div class="dialog-actions"><button type="button" class="primary-button" data-action="copy-recovery">复制续局码</button></div>`;
    status.textContent = '';
    content.querySelector('button').focus();
  } catch (error) {
    status.textContent = error.status ? error.message : '暂时无法生成续局码，请重试。';
  } finally {
    button.disabled = false;
  }
}

async function copyRecovery() {
  const input = byId('recovery-code');
  const status = byId('recovery-status');
  if (!input || !status) return;
  try {
    await navigator.clipboard.writeText(input.value);
    status.textContent = '续局码已复制。';
  } catch {
    input.focus();
    input.select();
    status.textContent = '续局码已选中，可以手动复制。';
  }
}

document.addEventListener('submit', (event) => {
  if (!['create-room', 'join-room', 'recover-room'].includes(event.target.id)) return;
  event.preventDefault();
  enterRoom(event.target);
});

const createForm = byId('create-room');
function updateCapacity() {
  const teamMode = createForm.elements.mode.value === 'teams';
  if (teamMode) createForm.elements.capacity.value = '4';
  createForm.elements.capacity.disabled = teamMode;
}
createForm.elements.mode.addEventListener('change', updateCapacity);
updateCapacity();

document.addEventListener('click', (event) => {
  const clicked = event.target.closest('button');
  if (!clicked) return;
  const action = clicked.dataset.action;
  if (['create-mode', 'join-mode', 'recover-mode'].includes(action)) {
    const from = action === 'recover-mode' ? byId('join-room') : byId('recover-room');
    setEntryMode(action.slice(0, -5), from.elements.code.value);
    stateMessage('');
  }
  if (action === 'resume-room') resumeSeat(clicked.dataset.code);
  if (action === 'recovery-dialog') showRecoveryDialog();
  if (action === 'issue-recovery') generateRecovery(clicked);
  if (action === 'copy-recovery') copyRecovery();
  if (action === 'pause-room') {
    const note = game ? '座位已保留，比赛继续计时。可点「继续上局」回来。' : '座位已保留，可点「继续上局」回来。';
    leaveRoom(room ? note : '');
  }
  if (action === 'copy') copyInvitation();
  if (action === 'lobby') {
    if (room && !game) sendAction('leave');
    else leaveRoom('', game?.phase === 'ended');
  }
  if (action === 'start') sendAction('start');
  if (game && !motion && game.current === room.seat && ['roll', 'move', 'buy', 'answer', 'next', 'switch', 'stay', 'pay-rent'].includes(action)) {
    sendAction(action, action === 'answer' ? { answer: Number(clicked.dataset.option) } : {});
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) scheduleSync(0);
});
setInterval(showClock, 1000);

const invitedCode = normalizedCode(new URL(location.href).searchParams.get('room') ?? '');
if (validCode(invitedCode)) {
  setEntryMode('join', invitedCode);
  resumeSeat(invitedCode);
}
showResumeButton();
