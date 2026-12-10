function cardMarkup(id, controls = '') {
  const card = skillCards[id];
  const column = (id - 1) % 5;
  const row = Math.floor((id - 1) / 5);
  return `<article class="skill-card" data-card-type="${card.type}">
    <div class="skill-card-top"><span>${String(id).padStart(2, '0')}</span><span>${card.type}</span></div>
    <div class="skill-art" style="--art-x:${column * 25}%;--art-y:${row * 100 / 3}%" aria-hidden="true"></div>
    <h3>${card.name}</h3>
    <p>${card.description}</p>
    ${controls}
  </article>`;
}

function showSkillLibrary() {
  const cards = Object.keys(skillCards).map((id) => cardMarkup(Number(id))).join('');
  showDialog('技能卡图鉴', `<p class="dialog-summary">01 至 04 是首次开店牌。05 至 20 是升级时的公共牌池。</p>
    <div class="skill-grid">${cards}</div>`);
}

function showSkillHand() {
  if (!game?.skill) return;
  showDialog('我的技能卡', '<div id="hand-panel"></div><p class="room-message" id="card-feedback" role="status"></p>');
  renderSkillHand();
}

function skillChoiceLabel(type, value) {
  if (type === 'player') {
    const player = game.players[value];
    return `${escapeText(player.name)} · ${positionName(boardFor(game), player.position)}`;
  }
  if (type === 'city') return boardFor(game).tiles[value].name;
  if (type === 'die') return `第 ${value + 1} 颗 · ${game.dice[value]} 点`;
  return `少走 ${value} 格`;
}

function cardActionMarkup(id) {
  const settings = skillControls(game, room.seat, id);
  if (!settings) return '<span class="skill-unavailable">当前时机不可用</span>';
  const inputLabel = { player: '选择旅人', city: '选择城市', die: '选择骰子', steps: '减少步数' }[settings.type];
  const field = settings.options ? `<label class="field skill-option">${inputLabel}
    <select name="value" aria-label="${inputLabel}">${settings.options.map((value) =>
      `<option value="${value}">${skillChoiceLabel(settings.type, value)}</option>`).join('')}</select></label>` : '';
  return `<form class="skill-use" data-card-form="${id}">${field}<button type="submit" class="primary-button">使用${skillCards[id].name}</button></form>`;
}

function renderSkillHand() {
  const panel = byId('hand-panel');
  if (!panel) return;
  const mine = game.players[room.seat];
  const choice = game.current === room.seat ? game.skill.choice : null;
  const picks = choice?.options;
  const selected = mine.hand ?? [];
  const heading = choice ? `<p class="dialog-summary">${boardFor(game).tiles[mine.home].name} · ${choice.level} 级奖励，选择一张加入手牌。</p>` :
    `<p class="dialog-summary">已领取 ${mine.homeLevels.length} / 3 张。${game.current === room.seat && game.skill.turn.used ? '本回合已经用过一张。' : '每回合可用一张。'}</p>`;
  const cards = picks
    ? picks.map((id) => cardMarkup(id, `<button type="button" class="primary-button" data-claim-card="${id}">选${skillCards[id].name}</button>`))
    : selected.map((id) => cardMarkup(id, cardActionMarkup(id)));
  const markup = heading + (cards.length ? `<div class="skill-grid">${cards.join('')}</div>` :
    '<p class="play-copy">开设或升级本命城市的店铺即可领牌。</p>') +
    '<div class="dialog-actions"><button type="button" class="soft-button" data-open="skill-library">查看全部技能卡</button></div>';
  if (panel.cardMarkup !== markup) {
    const selections = new Map(Array.from(panel.querySelectorAll('[data-card-form] select'), (select) =>
      [select.form.dataset.cardForm, select.value]));
    panel.innerHTML = markup;
    panel.cardMarkup = markup;
    for (const select of panel.querySelectorAll('[data-card-form] select')) {
      const value = selections.get(select.form.dataset.cardForm);
      if (Array.from(select.options).some((option) => option.value === value)) select.value = value;
    }
  }
  panel.querySelectorAll('form button, [data-claim-card]').forEach((button) => {
    button.disabled = Boolean(sending || motion);
  });
}

function showDebt() {
  showDialog('店铺还款', '<div id="debt-panel"></div><p class="room-message" id="debt-feedback" role="status"></p>');
  renderDebtPanel();
  showClock();
}

function renderDebtPanel() {
  const panel = byId('debt-panel');
  if (!panel) return;
  const mine = game.players[room.seat];
  if (!isSettlingDebt(game, room.seat)) {
    panel.innerHTML = `<p class="dialog-summary">${mine.bankrupt ? '本次还款未完成，你已破产。' : `欠款结清。当前旅费 ${money(mine.cash)}。`}</p>
      <div class="dialog-actions"><button type="button" class="primary-button" data-action="close">返回棋盘</button></div>`;
    panel.debtMarkup = '';
    return;
  }
  const board = boardFor(game);
  const items = debtShops(game).map(({ position, refund, downgrade }) => {
    const tile = board.tiles[position];
    const level = game.holdings[position].level + 1;
    const label = `出售${tile.shop}，回收 ${money(refund)}`;
    return `<li><div><strong>${tile.name} · ${tile.shop}</strong><small>${level} 级店铺</small></div>
      <div class="debt-actions">
        ${downgrade === null ? '' : `<button type="button" class="soft-button" data-debt-downgrade="${position}" aria-label="${tile.shop}降到 ${level - 1} 级，收回 ${money(downgrade)}">降一级 · +${money(downgrade)}</button>`}
        <button type="button" class="soft-button" data-debt-sell="${position}" aria-label="${label}">卖整店 · +${money(refund)}</button>
      </div></li>`;
  });
  const notice = room.debtGrace ? '还款已进入重连宽限，超时按弃局处理。' : '选择要降级或卖掉的店铺，资金足够时自动付清。';
  const incoming = game.trades?.filter(({ to }) => to === room.seat).length ?? 0;
  const trades = game.trades ? `<button type="button" class="soft-button" data-open="trade">${incoming ? `查看交易 · ${incoming} 条提案` : '交易与赠送'}</button>` : '';
  const markup = `<p class="dialog-summary">还差 <strong>${money(debtShortfall(game))}</strong> · 银行回收 70%<span id="debt-clock"></span></p>
    <p class="play-copy">${notice}</p>${trades}<ul class="debt-list">${items.join('')}</ul>`;
  if (panel.debtMarkup !== markup) {
    panel.innerHTML = markup;
    panel.debtMarkup = markup;
  }
  panel.querySelectorAll('[data-debt-sell], [data-debt-downgrade]').forEach((button) => { button.disabled = Boolean(sending); });
}

function renderSkillUi() {
  const mine = game.players[room.seat];
  if (elements.dialog.open) renderDebtPanel();
  byId('journey-kit').hidden = !game.skill;
  if (!game.skill) return;
  const home = boardFor(game).tiles[mine.home];
  const boosted = game.holdings[mine.home]?.owner === room.seat;
  byId('home-name').textContent = home.name;
  byId('home-button').setAttribute('aria-label', `定位本命城市 ${home.name}${boosted ? '，该店租金增加 20%' : ''}`);
  byId('home-button').title = boosted ? '该店租金增加 20%' : '定位本命城市';
  const canClaim = game.current === room.seat && game.phase === 'skill-pick';
  byId('hand-button').classList.toggle('can-claim', canClaim);
  byId('hand-count').textContent = canClaim ? '可选牌' : `${mine.hand.length} 张`;
  if (elements.dialog.open) renderSkillHand();
}

Object.assign(openers, { 'skill-library': showSkillLibrary, 'skill-hand': showSkillHand, debt: showDebt });

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!form.dataset.cardForm) return;
  event.preventDefault();
  if (motion) return;
  const feedback = byId('card-feedback');
  const id = Number(form.dataset.cardForm);
  const value = form.elements.value ? Number(form.elements.value.value) : undefined;
  if (await sendAction('use-skill', { id, value }, feedback)) {
    if (feedback.isConnected && elements.dialog.open) elements.dialog.close();
    stateMessage(`已使用「${skillCards[id].name}」。`);
  }
});

document.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button || motion) return;
  const { claimCard, useCard, debtSell, debtDowngrade } = button.dataset;
  if (claimCard !== undefined) {
    const feedback = byId('card-feedback');
    const id = Number(claimCard);
    if (await sendAction('claim-skill', { id }, feedback)) feedback.textContent = `「${skillCards[id].name}」已加入手牌。`;
  }
  if (useCard !== undefined) await sendAction('use-skill', { id: Number(useCard) });
  if (debtSell !== undefined) await sendAction('debt-sell', { position: Number(debtSell) }, byId('debt-feedback'));
  if (debtDowngrade !== undefined) await sendAction('debt-downgrade', { position: Number(debtDowngrade) }, byId('debt-feedback'));
});
