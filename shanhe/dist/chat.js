let roomChatRevision = 0;
let roomChatUnread = 0;
let sendingChat = false;

const chatPanel = document.getElementById('room-chat');
const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');
const chatStatus = document.getElementById('chat-status');
const chatList = document.getElementById('chat-list');
const chatEmpty = document.getElementById('chat-empty');
const chatCount = document.getElementById('chat-count');
const chatSendButton = chatForm.querySelector('button');
const chatTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

function placeRoomChat() {
  const target = document.getElementById(game ? 'arena-chat' : 'lobby-chat');
  if (chatPanel.parentElement !== target) {
    const focused = document.activeElement === chatInput;
    target.append(chatPanel);
    if (focused && chatPanel.open) chatInput.focus({ preventScroll: true });
  }
  chatPanel.hidden = !room;
}

function resetRoomChat() {
  roomChatRevision = 0;
  roomChatUnread = 0;
  sendingChat = false;
  chatPanel.open = false;
  chatList.replaceChildren();
  chatEmpty.hidden = false;
  chatInput.value = '';
  chatStatus.textContent = '';
  chatSendButton.disabled = false;
  updateChatCount();
  placeRoomChat();
}

function updateChatCount() {
  chatCount.hidden = roomChatUnread === 0;
  chatCount.textContent = roomChatUnread ? `${roomChatUnread} 条新消息` : '';
}

chatPanel.addEventListener('toggle', () => {
  if (!chatPanel.open) return;
  roomChatUnread = 0;
  updateChatCount();
  chatList.scrollTop = chatList.scrollHeight;
});

function receiveRoomChat({ revision, messages }) {
  if (revision <= roomChatRevision) return;
  const follow = !chatPanel.open || chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 40;
  const myName = room.members[room.seat].name;
  const firstId = messages[0]?.id ?? revision;
  while (chatList.firstElementChild && Number(chatList.firstElementChild.dataset.messageId) < firstId) {
    chatList.firstElementChild.remove();
  }
  for (const message of messages) {
    if (message.id <= roomChatRevision) continue;
    const item = document.createElement('li');
    item.dataset.messageId = message.id;
    item.classList.toggle('chat-mine', message.name === myName);
    const meta = document.createElement('div');
    meta.className = 'chat-meta';
    const name = document.createElement('strong');
    name.textContent = message.name;
    const time = document.createElement('time');
    time.dateTime = new Date(message.time).toISOString();
    time.textContent = chatTime.format(message.time);
    const body = document.createElement('p');
    body.textContent = message.text;
    meta.append(name, time);
    item.append(meta, body);
    chatList.append(item);
    if (!chatPanel.open && message.name !== myName) roomChatUnread += 1;
  }
  roomChatRevision = revision;
  chatEmpty.hidden = messages.length > 0;
  updateChatCount();
  if (follow) chatList.scrollTop = chatList.scrollHeight;
}

chatForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!room || !credential || sendingChat) return;
  const raw = chatInput.value;
  const message = raw.trim();
  if (!message || [...message].length > 240) {
    chatStatus.textContent = '请输入 1 至 240 个字符。';
    return;
  }
  const connection = credential;
  sendingChat = true;
  chatSendButton.disabled = true;
  chatStatus.textContent = '';
  try {
    const result = await requestRoom(`/${connection.code}/chat`, { body: { message }, token: connection.token });
    if (credential !== connection) return;
    receiveRoomChat(result.chat);
    if (chatInput.value === raw) chatInput.value = '';
    chatList.scrollTop = chatList.scrollHeight;
  } catch (error) {
    if (credential === connection) chatStatus.textContent = error.message || '消息未发送，请重试。';
  } finally {
    if (credential === connection) {
      sendingChat = false;
      chatSendButton.disabled = false;
    }
  }
});
