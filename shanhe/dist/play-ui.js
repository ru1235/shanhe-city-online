function teamBadge(seat) {
  const { name, color, wash } = teams[teamOf(seat)];
  return `<span class="team-badge" style="--team-color:${color};--team-wash:${wash}">${name}</span>`;
}

function myTeammate() {
  return game.players.findIndex((_, seat) => seat !== room.seat && teamOf(seat) === teamOf(room.seat));
}

function showMission() {
  showDialog('文化任务', '<div id="mission-card"></div>');
  renderMission();
}

function renderMission() {
  const panel = byId('mission-card');
  if (!panel) return;
  const mission = game.players[room.seat].mission;
  const card = missionCards[mission.card];
  const board = boardFor(game);
  panel.innerHTML = `<p class="dialog-summary"><strong>${card.name}</strong> · ${mission.visited.length}/${card.stops.length} 城集章</p>
    <p class="play-copy">${mission.completed ? `任务完成，已领取 ${money(missionReward)}。`
      : `路过或停在下列城市即可集章。集齐后领取 ${money(missionReward)}。`}</p>
    <ul class="mission-stops">${card.stops.map((position) => {
      const tile = board.tiles[position];
      const stamped = mission.visited.includes(position);
      return `<li><div><strong>${tile.name}</strong><small>${routeFor(board, position).label} · ${tile.culture}</small></div>
        <span class="mission-stamp${stamped ? ' is-stamped' : ''}">${stamped ? '已集章' : '待到访'}</span></li>`;
    }).join('')}</ul>`;
}

function updateSelectOptions(select, options) {
  if (select.shopOptions === options) return;
  const selection = select.value;
  select.shopOptions = options;
  select.innerHTML = options;
  if (Array.from(select.options).some((option) => option.value === selection)) select.value = selection;
}

function renderTradeShops(container, seat) {
  const board = boardFor(game);
  const rows = Object.entries(game.holdings).flatMap(([position, { owner, level }]) => {
    if (owner !== seat) return [];
    const tile = board.tiles[position];
    return [`<label class="trade-shop"><input type="checkbox" value="${position}"><span>${tile.name} · ${tile.shop}（${level + 1} 级）</span></label>`];
  }).join('');
  if (container.tradeSeat === seat && container.tradeShops === rows) return;
  const selected = container.tradeSeat === seat ? new Set(Array.from(container.querySelectorAll(':checked'), (input) => input.value)) : new Set();
  container.innerHTML = rows || '<p class="play-copy">暂无店铺</p>';
  container.tradeSeat = seat;
  container.tradeShops = rows;
  for (const checkbox of container.querySelectorAll('input')) checkbox.checked = selected.has(checkbox.value);
}

function tradeLine(trade) {
  const { id, from, to } = trade;
  const received = to === room.seat;
  const other = escapeText(game.players[received ? from : to].name);
  const board = boardFor(game);
  const [fromAssets, toAssets] = tradeAssets(trade);
  const myAssets = tradeAssetSummary(board, received ? toAssets : fromAssets) || '无';
  const theirAssets = tradeAssetSummary(board, received ? fromAssets : toAssets) || '无';
  const button = (action, label, primary = false) => `<button type="button" class="${primary ? 'primary-button' : 'soft-button'}" data-trade-action="${action}" data-trade-id="${id}">${label}</button>`;
  return `<li><strong>${received ? `来自 ${other}` : `已发给 ${other}`}</strong><p>你给出 ${myAssets}<br>你收到 ${theirAssets}</p>
    <div class="trade-actions">${received ? button('trade-accept', '同意成交', true) + button('trade-decline', '拒绝')
      : button('trade-cancel', '撤回提案')}</div></li>`;
}

function showTrades() {
  showDialog('交易与赠送', `<p class="dialog-summary">每一方都可以给旅费、给店铺或留空。对方同意后生效。</p>
    <ul id="trade-inbox" class="trade-inbox" aria-label="待处理的交易"></ul>
    <form id="trade-form" class="setup-form">
      <label class="field">交易对象<select name="recipient" required></select></label>
      <div class="trade-terms">
        <fieldset><legend>我给出</legend>
          <label class="field">旅费<input type="number" name="fromCash" min="0" step="1" placeholder="0"></label>
          <div id="trade-from-shops" class="trade-shops"></div>
        </fieldset>
        <fieldset><legend>对方给出</legend>
          <label class="field">旅费<input type="number" name="toCash" min="0" step="1" placeholder="0"></label>
          <div id="trade-to-shops" class="trade-shops"></div>
        </fieldset>
      </div>
      <button type="submit" class="primary-button">发送交易提案</button>
    </form>
    <p id="trade-note" class="play-copy"></p>
    <p id="trade-feedback" class="room-message" role="status"></p>`);
  renderTrades();
}

function renderTrades() {
  const form = byId('trade-form');
  if (!form) return;
  const seat = room.seat;
  const mine = game.players[seat];
  const active = game.phase !== 'ended' && !mine.bankrupt && !isSettlingDebt(game, seat);
  const visibleTrades = game.trades.filter(({ from, to }) => from === seat || to === seat);
  const inbox = byId('trade-inbox');
  const rows = visibleTrades.map(tradeLine).join('');
  if (inbox.tradeRows !== rows) {
    inbox.innerHTML = rows;
    inbox.tradeRows = rows;
  }
  inbox.querySelectorAll('button').forEach((button) => { button.disabled = sending || !active; });

  const pending = visibleTrades.some(({ from }) => from === seat);
  const { recipient, fromCash, toCash } = form.elements;
  const available = game.players.flatMap((player, index) =>
    index !== seat && isPlaying(game, index) && !isSettlingDebt(game, index)
      ? [`<option value="${index}">${escapeText(player.name)}</option>`] : []).join('');
  updateSelectOptions(recipient, available);
  form.hidden = !active || !available || pending;
  const target = available ? Number(recipient.value) : null;
  if (form.tradeTarget !== target) toCash.value = '';
  form.tradeTarget = target;
  fromCash.max = Math.max(0, mine.cash);
  toCash.max = Math.max(0, game.players[target]?.cash ?? 0);
  renderTradeShops(byId('trade-from-shops'), seat);
  renderTradeShops(byId('trade-to-shops'), target);
  form.querySelector('button').disabled = Boolean(sending || form.hidden);
  byId('trade-note').textContent = !active ? '本局已无法发起交易。'
    : pending ? '等待对方处理。你可以先撤回提案，再重新报价。'
    : !available ? '当前没有可交易的旅人。'
    : `可用旅费 · 你 ${money(Number(fromCash.max))} · 对方 ${money(Number(toCash.max))}`;
}

function showAid() {
  showDialog('支援队友', `<p class="dialog-summary">队友 <strong>${escapeText(game.players[myTeammate()].name)}</strong></p>
    <form id="aid-form" class="setup-form">
      <label class="field">转赠金额（旅费）<input type="number" name="amount" min="1" step="1" required></label>
      <button type="submit" class="primary-button">确认转赠</button>
    </form>
    <p id="aid-note" class="play-copy"></p>
    <p id="aid-feedback" class="room-message" role="status"></p>`);
  renderAid();
}

function renderAid() {
  const form = byId('aid-form');
  if (!form) return;
  const cash = game.players[room.seat].cash;
  const available = game.phase !== 'ended' && receivesAid(game, room.seat, myTeammate());
  form.hidden = !available;
  form.elements.amount.max = cash;
  form.querySelector('button').disabled = sending || cash < 1;
  byId('aid-note').textContent = available ? `可用旅费 ${money(cash)}` : '当前无法向队友转赠旅费。';
}

function renderPlayTools() {
  const mine = game.players[room.seat];
  const mission = mine.mission;
  byId('match-tools').hidden = !mission;
  if (!mission) return;
  const active = game.phase !== 'ended' && !mine.bankrupt;
  const count = game.trades.filter(({ to }) => to === room.seat).length;
  byId('mission-button').textContent = mission.completed ? '文化任务 · 已完成'
    : `文化任务 · ${mission.visited.length}/${missionCards[mission.card].stops.length}`;
  const trade = byId('trade-button');
  trade.hidden = !active || isSettlingDebt(game, room.seat);
  trade.textContent = count ? `交易与赠送 · ${count} 条待处理` : '交易与赠送';
  trade.classList.toggle('has-proposals', count > 0);
  byId('aid-button').hidden = !active || !receivesAid(game, room.seat, myTeammate());
  if (!elements.dialog.open) return;
  renderMission();
  renderTrades();
  renderAid();
}

Object.assign(openers, { mission: showMission, trade: showTrades, aid: showAid });

document.addEventListener('change', (event) => {
  if (event.target.form?.id === 'trade-form' && event.target.name === 'recipient') renderTrades();
});

document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-trade-action]');
  if (!button) return;
  const feedback = byId('trade-feedback');
  const { tradeAction: action, tradeId: id } = button.dataset;
  const notices = { 'trade-accept': '交易已成交。', 'trade-decline': '已拒绝提案。', 'trade-cancel': '已撤回提案。' };
  if (await sendAction(action, { id: Number(id) }, feedback)) feedback.textContent = notices[action];
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (form.id === 'trade-form') {
    event.preventDefault();
    const readAssets = (side) => ({
      shops: Array.from(form.querySelectorAll(`#trade-${side}-shops :checked`), (input) => Number(input.value)),
      cash: form.elements[`${side}Cash`].valueAsNumber || 0,
    });
    const fromAssets = readAssets('from');
    const toAssets = readAssets('to');
    const feedback = byId('trade-feedback');
    if (!fromAssets.cash && !toAssets.cash && !fromAssets.shops.length && !toAssets.shops.length) {
      feedback.textContent = '请至少填写一笔旅费或勾选一家店铺。';
      return;
    }
    const to = Number(form.elements.recipient.value);
    if (await sendAction('trade-propose', { to, fromAssets, toAssets }, feedback)) {
      form.reset();
      feedback.textContent = '提案已发出，等待对方确认。';
    }
  } else if (form.id === 'aid-form') {
    event.preventDefault();
    const amount = form.elements.amount.valueAsNumber;
    const feedback = byId('aid-feedback');
    if (await sendAction('team-aid', { to: myTeammate(), amount }, feedback)) {
      form.reset();
      feedback.textContent = `已向队友转赠 ${money(amount)}。`;
    }
  }
});
