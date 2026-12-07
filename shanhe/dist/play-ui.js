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

function shopOptionMarkup(seat, own) {
  const board = boardFor(game);
  return Object.entries(game.holdings).flatMap(([position, { owner, level }]) => {
    if (!isPlaying(game, owner) || isSettlingDebt(game, owner) || (owner === seat) !== own) return [];
    const tile = board.tiles[position];
    return [`<option value="${position}">${tile.name} · ${tile.shop}（${level + 1} 级）${own ? '' : ` · ${escapeText(game.players[owner].name)}`}</option>`];
  }).join('');
}

function updateSelectOptions(select, options) {
  if (select.shopOptions === options) return;
  const selection = select.value;
  select.shopOptions = options;
  select.innerHTML = options;
  if (Array.from(select.options).some((option) => option.value === selection)) select.value = selection;
}

function tradeLine(trade) {
  const { id, from, to, wanted, kind, price, offered } = trade;
  const received = to === room.seat;
  const other = escapeText(game.players[received ? from : to].name);
  const board = boardFor(game);
  const exchange = kind === 'cash' ? `出价 ${money(price)} 购买${board.tiles[wanted].shop}`
    : `用${board.tiles[offered].shop}交换${board.tiles[wanted].shop}`;
  const payer = kind === 'mixed' ? escapeText(game.players[cashPayer(trade)].name) : '';
  const terms = kind === 'mixed' ? `${exchange}，${payer} 补付 ${money(price)}` : exchange;
  const button = (action, label, primary = false) => `<button type="button" class="${primary ? 'primary-button' : 'soft-button'}" data-trade-action="${action}" data-trade-id="${id}">${label}</button>`;
  return `<li><strong>${received ? `来自 ${other}` : `已发给 ${other}`}</strong><p>${terms}</p>
    <div class="trade-actions">${received ? button('trade-accept', '同意成交', true) + button('trade-decline', '拒绝')
      : button('trade-cancel', '撤回提案')}</div></li>`;
}

function showTrades() {
  showDialog('店铺交易', `<p class="dialog-summary">对方同意后，旅费和店铺才会转移。</p>
    <ul id="trade-inbox" class="trade-inbox" aria-label="待处理的交易"></ul>
    <form id="trade-form" class="setup-form">
      <label class="field">想要的店铺<select name="wanted" required></select></label>
      <label class="field">交易方式<select name="kind"><option value="cash">用旅费购买</option><option value="swap">交换店铺</option><option value="mixed">店铺加旅费</option></select></label>
      <label class="field" id="trade-price">出价（旅费）<input type="number" name="price" min="1" step="1" required></label>
      <label class="field" id="trade-offered" hidden>用来交换的店铺<select name="offered" required></select></label>
      <label class="field" id="trade-payer" hidden>谁补旅费<select name="payer"><option value="from">我补旅费</option><option value="to">对方补旅费</option></select></label>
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
  const { wanted, kind, price, offered, payer } = form.elements;
  const available = shopOptionMarkup(seat, false);
  const own = shopOptionMarkup(seat, true);
  updateSelectOptions(wanted, available);
  updateSelectOptions(offered, own);
  const paysCash = kind.value !== 'swap';
  const offersShop = kind.value !== 'cash';
  const mixed = kind.value === 'mixed';
  const recipient = game.holdings[Number(wanted.value)]?.owner;
  const theirCash = mixed && payer.value === 'to';
  const cash = theirCash ? (game.players[recipient]?.cash ?? 0) : mine.cash;
  form.hidden = !active || !available || pending;
  byId('trade-price').hidden = !paysCash;
  byId('trade-offered').hidden = !offersShop;
  byId('trade-payer').hidden = !mixed;
  price.disabled = !paysCash;
  price.max = Math.max(0, cash);
  offered.disabled = !offersShop;
  payer.disabled = !mixed;
  const needsShop = offersShop && !own;
  const canOffer = !needsShop && (!paysCash || cash > 0);
  form.querySelector('button').disabled = sending || !canOffer;
  byId('trade-note').textContent = !active ? '本局已无法发起交易。'
    : pending ? '等待对方处理。你可以先撤回提案，再重新报价。'
    : !available ? '其他旅人开店后，你就可以向他们报价。'
    : needsShop ? '你需要先经营一间店铺才能交换。'
    : canOffer ? `${theirCash ? '对方' : '你'}的旅费 ${money(cash)}` : '付款方旅费不足。';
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
  trade.textContent = count ? `店铺交易 · ${count} 条待处理` : '店铺交易';
  trade.classList.toggle('has-proposals', count > 0);
  byId('aid-button').hidden = !active || !receivesAid(game, room.seat, myTeammate());
  if (!elements.dialog.open) return;
  renderMission();
  renderTrades();
  renderAid();
}

Object.assign(openers, { mission: showMission, trade: showTrades, aid: showAid });

document.addEventListener('change', (event) => {
  if (event.target.form?.id === 'trade-form' && ['kind', 'wanted', 'payer'].includes(event.target.name)) renderTrades();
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
    const { wanted, kind, price, offered, payer } = form.elements;
    const position = Number(wanted.value);
    const to = game.holdings[position]?.owner;
    const terms = { price: price.valueAsNumber, offered: Number(offered.value), payer: payer.value };
    const feedback = byId('trade-feedback');
    if (await sendAction('trade-propose', { wanted: position, to, kind: kind.value, ...terms }, feedback)) {
      price.value = '';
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
