const elements = Object.fromEntries(['board', 'legend', 'round', 'footprints', 'turn-person', 'dice',
  'turn-message', 'turn-actions', 'my-location', 'my-location-value', 'movement-announcement',
  'players', 'mode-label', 'log', 'dialog', 'dialog-body', 'close-dialog']
  .map((id) => [id, document.getElementById(id)]));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let game = null;
let motion = null;
let landing = null;
let landingTimer;
let locatedTile;
let locateTimer;
let almanacTerm = '';
let returnFocus;

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, (symbol) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[symbol]);
}

function regionStyle(region) {
  return `--region-color:${region.color};--region-wash:${region.wash}`;
}

function token(index, label = playerStyles[index].mark) {
  const style = playerStyles[index];
  return `<span class="token" style="--token-color:${style.color}" aria-hidden="true">${label}</span>`;
}

function gridPosition(index, size) {
  const side = size - 1;
  if (index <= side) return [size, index + 1];
  if (index <= 2 * side) return [size - (index - side), size];
  if (index <= 3 * side) return [1, size - (index - 2 * side)];
  return [1 + (index - 3 * side), 1];
}

const boardArt = elements.board.querySelector('.board-art');
let displayedBoard;
let boardTiles = [];

function makeBoardTile(tile, index, route) {
  const button = document.createElement('button');
  const [row, column] = gridPosition(index - route.from, route.size);
  button.type = 'button';
  button.style.gridArea = `${row} / ${column}`;
  button.className = `tile ${tile.type === 'province' ? 'tile-province' : 'tile-special'} tile-${tile.type}`;
  if (tile.type === 'province') {
    const region = regions[tile.region];
    button.style.setProperty('--region-color', region.color);
    button.style.setProperty('--region-wash', region.wash);
    const compact = tile.short === tile.name ? '' : `<span class="tile-short">${tile.short}</span>`;
    button.innerHTML = `<span class="tile-name"><span class="tile-full">${tile.name}</span>${compact}</span>
      <span class="tile-culture">${tile.culture}</span><span class="tile-cost"></span>`;
  } else {
    const shortLabel = tile.type === 'transfer' ? '<span class="tile-mini-label">换乘</span>' : '';
    button.innerHTML = `<span class="tile-icon" aria-hidden="true">${tile.icon}</span>
      <span class="tile-name">${tile.name}</span><span class="tile-culture">${tile.caption}</span>${shortLabel}`;
  }
  button.insertAdjacentHTML('beforeend', `<span class="marker-owned" hidden></span><span class="markers" aria-hidden="true"></span>
    <span class="my-pawn" aria-hidden="true" hidden>你</span><span class="moving-pawn" aria-hidden="true" hidden></span>
    <span class="tile-landing" aria-hidden="true" hidden>落点</span><span class="home-pin" aria-hidden="true" hidden>本</span>
    <span class="reservation-pin" aria-hidden="true" hidden>留</span>`);
  button.addEventListener('click', () => showTile(index));
  return button;
}

function mountBoard(board) {
  if (displayedBoard === board) return;
  displayedBoard = board;
  elements.board.replaceChildren(boardArt);
  const double = board.routes.length === 2;
  elements.board.dataset.layout = double ? 'double' : 'single';
  document.getElementById('board-kicker').textContent = double ? '城市双圈' : '中国风物之旅';
  document.getElementById('board-subtitle').textContent = double ? '外圈 39 城 · 内圈 24 城' : '掷骰游中国，落子识风物';
  const tracks = [elements.board];
  if (double) {
    const inner = document.createElement('div');
    inner.className = 'inner-track';
    inner.append(boardArt);
    elements.board.append(inner);
    tracks.push(inner);
  }
  boardTiles = board.tiles.map((tile, index) => {
    const route = routeFor(board, index);
    const button = makeBoardTile(tile, index, route);
    tracks[board.routes.indexOf(route)].append(button);
    return button;
  });
  const trackLegend = double ? '<span class="legend-item track-key"><span class="transfer-key" aria-hidden="true">换</span>经过南站或东站可换圈</span>' : '';
  elements.legend.innerHTML = trackLegend + Object.values(regions).map((region) =>
    `<span class="legend-item"><span class="legend-color" style="${regionStyle(region)}"></span>${region.name}</span>`).join('');
}

function renderBoard() {
  const board = boardFor(game);
  mountBoard(board);
  boardTiles.forEach((button, index) => {
    const tile = board.tiles[index];
    const holding = game.holdings[index];
    const route = routeFor(board, index);
    const parts = [tile.name, route.label, tile.culture ?? tile.caption].filter(Boolean);
    const mine = game.players[room.seat].home === index;
    const reservation = game.skill?.reservation;
    const reserved = reservation?.position === index;
    button.classList.toggle('is-home', mine);
    button.querySelector('.home-pin').hidden = !mine;
    button.querySelector('.reservation-pin').hidden = !reserved;
    if (mine) parts.push('你的本命城市');
    if (reserved) parts.push(`${game.players[reservation.seat].name}预留`);
    if (tile.type === 'province') {
      const cost = button.querySelector('.tile-cost');
      const ownerBadge = button.querySelector('.marker-owned');
      cost.textContent = holding ? `租${money(rentFor(game, index))}` : money(tile.price);
      cost.classList.toggle('tile-rent', Boolean(holding));
      button.classList.toggle('is-owned', Boolean(holding));
      ownerBadge.hidden = !holding;
      if (holding) {
        const owner = playerStyles[holding.owner];
        button.style.setProperty('--marker-owner', owner.color);
        ownerBadge.textContent = `${owner.mark}${holding.level + 1}`;
        parts.push(`店主 ${game.players[holding.owner].name}`, cost.textContent);
      } else {
        parts.push(`开店 ${cost.textContent}`);
      }
    }
    button.dataset.placeLabel = parts.join('，');
  });
  renderBoardPawns();
}

function pawnPosition(seat) {
  const player = game.players[seat];
  if (player.bankrupt) return null;
  return motion?.seat === seat ? motion.position : player.position;
}

function positionName(board, position) {
  const route = routeFor(board, position);
  return [route.label, board.tiles[position].name].filter(Boolean).join(' · ');
}

function renderBoardPawns() {
  const positions = game.players.map((_, seat) => pawnPosition(seat));
  const mine = positions[room.seat];
  const active = game.phase === 'ended' ? null : positions[game.current];
  const moving = motion && positions[motion.seat] === motion.position ? motion : null;
  boardTiles.forEach((button, index) => {
    const occupants = positions.flatMap((position, seat) => position === index ? [seat] : []);
    const isMine = mine === index;
    const mover = moving?.position === index ? moving.seat : null;
    const arrived = landing?.position === index ? landing.seat : null;
    button.classList.toggle('is-current', active === index);
    button.classList.toggle('is-mine', isMine);
    button.classList.toggle('is-moving', mover !== null);
    button.classList.toggle('is-landing', arrived !== null);
    button.style.setProperty('--marker-color', playerStyles[mover ?? arrived ?? game.current].color);
    button.querySelector('.my-pawn').hidden = !isMine || mover === room.seat;
    const movingPawn = button.querySelector('.moving-pawn');
    movingPawn.hidden = mover === null;
    if (mover !== null) {
      movingPawn.innerHTML = token(mover, mover === room.seat ? '你' : playerStyles[mover].mark);
    }
    const arrival = button.querySelector('.tile-landing');
    arrival.hidden = arrived === null;
    if (arrived !== null) arrival.textContent = arrived === room.seat ? '你的落点' : '落点';

    const parked = occupants.filter((seat) => seat !== room.seat && seat !== mover);
    const parkedKey = parked.join(',');
    if (button.dataset.parked !== parkedKey) {
      button.querySelector('.markers').innerHTML = parked.map((seat) => token(seat)).join('');
      button.dataset.parked = parkedKey;
    }
    const parts = [button.dataset.placeLabel];
    if (isMine) parts.push('你的棋子在这里');
    if (arrived !== null) parts.push(arrived === room.seat ? '你的落点' : `${game.players[arrived].name}的落点`);
    if (occupants.length) parts.push(`在此旅人 ${occupants.map((seat) => game.players[seat].name).join('、')}`);
    button.setAttribute('aria-label', parts.join('，'));
  });
  const locate = elements['my-location'];
  const place = mine === null ? '已破产 · 观战中' : positionName(displayedBoard, mine);
  locate.disabled = mine === null;
  locate.setAttribute('aria-label', mine === null ? '已破产，正在观战' : `定位我的棋子，${place}`);
  elements['my-location-value'].textContent = place;
}

function focusMyPawn() {
  if (!game || !room) return;
  focusBoardTile(pawnPosition(room.seat));
}

function focusBoardTile(position) {
  const tile = boardTiles[position];
  if (!tile) return;
  clearTimeout(locateTimer);
  locatedTile?.classList.remove('is-located');
  locatedTile = tile;
  tile.classList.add('is-located');
  tile.focus({ preventScroll: true });
  tile.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
  locateTimer = setTimeout(() => {
    tile.classList.remove('is-located');
    locatedTile = null;
  }, 2400);
}

function clearPawnFeedback() {
  clearTimeout(landingTimer);
  clearTimeout(locateTimer);
  landing = null;
  motion = null;
  locatedTile?.classList.remove('is-located');
  locatedTile = null;
  elements['movement-announcement'].textContent = '';
}

function showLanding(seat, position) {
  clearTimeout(landingTimer);
  landing = { seat, position };
  const name = seat === room.seat ? '你' : game.players[seat].name;
  elements['movement-announcement'].textContent = `${name}抵达${positionName(boardFor(game), position)}。`;
  landingTimer = setTimeout(() => {
    landing = null;
    if (game) renderBoardPawns();
  }, 3200);
}

const pipPositions = [[], [5], [1, 9], [1, 5, 9], [1, 3, 7, 9], [1, 3, 5, 7, 9], [1, 3, 4, 6, 7, 9]];

function diceMarkup(value, rolling) {
  const pips = pipPositions[value].map((place) => {
    const row = Math.ceil(place / 3);
    const column = (place - 1) % 3 + 1;
    return `<span class="pip" style="grid-area:${row}/${column}"></span>`;
  }).join('');
  return `<div class="die${rolling ? ' rolling' : ''}" data-value="${value}" aria-hidden="true">${pips}</div>`;
}

function turnButton(label, action, primary = false, disabled = false) {
  return `<button type="button" class="${primary ? 'primary-button' : 'soft-button'}" data-action="${action}"${disabled ? ' disabled' : ''}>${label}</button>`;
}

function resultSummary(ranking) {
  if (game.endReason === 'assets') {
    const leaders = assetLeaders(game);
    const names = leaders.map(({ name }) => escapeText(name)).join('、');
    return { title: `${names}${leaders.length === 1 ? '获胜' : '并列第一'}`,
      detail: `${assetRaceRounds} 轮资产赛 · 最高总资产 ${money(leaders[0].worth)}` };
  }
  if (isTeamGame(game)) {
    return game.winnerTeam === null ? { title: '两队均已破产', detail: '' }
      : { title: `${teams[game.winnerTeam].name}获胜`, detail: '对手全队已破产' };
  }
  if (game.winner === null) return { title: '所有旅人均已破产', detail: '' };
  if (game.winner !== undefined) {
    return { title: `${escapeText(game.players[game.winner].name)}获胜`, detail: '最后一位留在场上的旅人' };
  }
  const winners = ranking.filter((entry) => entry.worth === ranking[0].worth);
  const names = winners.map(({ player }) => escapeText(player.name)).join('、');
  return {
    title: `${names}${winners.length === 1 ? '获胜' : '并列榜首'}`,
    detail: `最高总资产 ${money(ranking[0].worth)}`,
  };
}

function turnContent() {
  const player = currentPlayer(game);
  const board = boardFor(game);
  const tile = board.tiles[player.position];
  const mine = game.current === room.seat;
  const locked = !mine || sending;
  if (motion) return [`${escapeText(game.players[motion.seat].name)}的棋子正在移动…`, ''];
  if (game.phase === 'ended') {
    const { title, detail } = resultSummary(standings(game));
    return [`<strong>${title}</strong>${detail ? `<span class="message-detail">${detail}</span>` : ''}`,
      turnButton('查看结算', 'result', true) + turnButton('返回大厅', 'lobby')];
  }
  if (game.phase === 'debt') {
    const reason = game.result?.kind === 'rent' ? '租金' : game.result?.kind === 'event' ? '事件费用' : '技能欠款';
    const description = mine ? '选择店铺降级或出售。' : `等待${escapeText(player.name)}选择如何还款。`;
    return [`<strong>${reason}还差 ${money(debtShortfall(game))}</strong><span class="message-detail">${description}${room.debtGrace ? ' 正在等待重连。' : ''}</span>`,
      mine ? '<button type="button" class="primary-button" data-open="debt">选择还款方式</button>' : ''];
  }
  if (game.phase === 'skill-pick') {
    const description = mine ? '已获得选牌机会，挑一张加入手牌。' : `等待${escapeText(player.name)}选择技能卡。`;
    return [`<strong>本命城市 · ${game.skill.choice.level} 级</strong><span class="message-detail">${description}</span>`,
      mine ? '<button type="button" class="primary-button" data-open="skill-hand">选择技能卡</button>' : ''];
  }
  if (game.phase === 'rent') {
    const { amount, owner } = game.result;
    const discount = mine && skillControls(game, room.seat, 8)
      ? `<button type="button" class="soft-button" data-use-card="8"${locked ? ' disabled' : ''}>使用租金折扣</button>` : '';
    return [`<strong>应付租金 ${money(amount)}</strong><span class="message-detail">付给 ${escapeText(game.players[owner].name)}。</span>`,
      turnButton(`支付 ${money(amount)}`, 'pay-rent', true, locked) + discount];
  }
  if (game.phase === 'roll') {
    const message = mine ? '轮到你了，先掷骰子。' : `等待${escapeText(player.name)}掷骰。`;
    return [message, turnButton(mine ? '掷骰子' : '等待对手', 'roll', true, locked)];
  }
  if (game.phase === 'move') {
    const total = diceTotal(game);
    const steps = movementSteps(game);
    const detail = mine ? '点「前进」移动棋子。' : `等待${escapeText(player.name)}移动棋子。`;
    const adjustment = steps === total ? '' : ` · 技能调整为 ${steps} 格`;
    return [`<strong>掷出 ${total} 点${adjustment}</strong><span class="message-detail">${detail}</span>`,
      turnButton(`前进 ${steps} 格`, 'move', true, locked)];
  }
  if (game.phase === 'transfer') {
    const { remaining } = game.result;
    const next = routeFor(board, tile.destination).label;
    const routeMessage = remaining ? `还有 ${remaining} 步，选好路线后继续。` : '选择下一回合从哪一圈出发。';
    const canTransfer = player.cash >= transferFare;
    const message = `${routeMessage} 换圈 ${money(transferFare)}。${mine && !canTransfer ? '当前旅费不足。' : ''}`;
    return [`<strong>${tile.name}</strong><span class="message-detail">${message}</span>`,
      turnButton(`换乘到${next} · ${money(transferFare)}`, 'switch', true, locked || !canTransfer) + turnButton('留在本圈', 'stay', false, locked)];
  }
  if (game.phase === 'quiz') {
    const question = questions[game.result.question];
    const actions = question.answers.flatMap((answer, id) => id === game.result.hiddenOption ? [] :
      [`<button class="soft-button quiz-option" type="button" data-action="answer" data-option="${id}"${locked ? ' disabled' : ''}>${answer}</button>`]).join('');
    return [`<strong>${question.question}</strong><span class="message-detail">答对奖励 ${money(quizBonus + (game.result.extra ?? 0))}</span>`, actions];
  }
  const result = game.result;
  const end = turnButton('结束回合', 'next', true, locked);
  let detail = result.detail;
  let actions = end;
  if (game.phase === 'offer') {
    const canBuy = player.cash >= result.cost;
    if (result.kind === 'buy') detail = `开店费用 ${money(result.cost)} · 租金 ${money(rentFor(game, player.position, { owner: game.current, level: 0 }))}`;
    if (!canBuy) detail += '。现有旅费不足。';
    const label = result.kind === 'buy' ? '开店' : '升级';
    actions = turnButton(`${label} ${money(result.cost)}`, 'buy', true, locked || !canBuy) + turnButton('跳过并结束', 'next', false, locked);
  }
  if (tile.type === 'province') actions += turnButton('查看风物', 'culture');
  return [`<strong>${escapeText(result.title)}</strong><span class="message-detail">${escapeText(detail)}</span>`, actions];
}

function renderTurn() {
  const player = currentPlayer(game);
  const position = pawnPosition(game.current) ?? player.position;
  const board = boardFor(game);
  const place = board.tiles[position];
  const route = routeFor(board, position);
  const roundLabel = game.winRule === 'assets' ? `第 ${game.round} / ${assetRaceRounds} 轮` : `第 ${game.round} 轮`;
  elements.round.innerHTML = game.phase === 'ended' ? '旅程结束' : `${roundLabel}<span id="turn-clock"></span>`;
  elements['turn-person'].innerHTML = game.phase === 'ended' ? '<strong>行程结算</strong>' : `${token(game.current)}<div>
    <div class="person-name">${escapeText(player.name)}</div>
    <div class="person-place">${game.current === room.seat ? '你 · ' : ''}${route.label || '当前位置'} · ${place.name}</div></div>`;
  const [first, second] = game.dice || [0, 0];
  const rolling = sending === 'roll' && game.phase === 'roll';
  elements.dice.setAttribute('aria-label', game.dice ? `骰子点数 ${first} 和 ${second}` : (rolling ? '正在掷骰' : '等待掷骰'));
  elements.dice.innerHTML = diceMarkup(first, rolling) + diceMarkup(second, rolling);
  const [message, actions] = turnContent();
  elements['turn-message'].innerHTML = message;
  const area = elements['turn-actions'];
  const focused = area.contains(document.activeElement);
  area.innerHTML = actions;
  if (focused && !motion && !sending && !elements.dialog.open) area.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  showClock();
}

function renderPlayers() {
  const survivors = game.players.filter((player) => !player.bankrupt).length;
  elements['mode-label'].textContent = `${isTeamGame(game) ? '组队 · ' : ''}${survivors} / ${game.players.length} 人在场`;
  elements.players.innerHTML = game.players.map((player, i) => {
    const active = game.current === i && game.phase !== 'ended';
    const role = room.seat === i ? '你 · ' : '';
    const home = Number.isInteger(player.home) ? ` · 本命 ${boardFor(game).tiles[player.home].name}` : '';
    const status = player.bankrupt ? '已破产 · 观战' : `${holdingsCount(game, i)} 店${home}${player.handCount ? ` · ${player.handCount} 牌` : ''}`;
    return `<div class="player-row${active ? ' is-active' : ''}${player.bankrupt ? ' is-bankrupt' : ''}">${token(i)}
      <div><div class="person-name">${escapeText(player.name)}${isTeamGame(game) ? ` ${teamBadge(i)}` : ''}</div><div class="person-place">${role}${status}</div></div>
      ${player.bankrupt ? '' : `<div class="balance${player.cash < 0 ? ' negative' : ''}">${money(player.cash)}<small>总资产 ${money(netWorth(game, i))}</small></div>`}</div>`;
  }).join('');
}

function logMarkup(entries) {
  return entries.map((entry) => `<li${entry.player == null ? '' : ` style="--marker-color:${playerStyles[entry.player].color}"`}>
    <span>${escapeText(entry.text)}</span></li>`).join('');
}

function render() {
  renderBoard();
  renderTurn();
  renderPlayers();
  renderPlayTools();
  renderSkillUi();
  elements.footprints.textContent = `风物足迹 ${game.visited.length} / ${boardFor(game).places}`;
  elements.log.innerHTML = logMarkup(game.log.slice(0, 3));
}

function animateMove(seat, start, destination) {
  clearTimeout(landingTimer);
  landing = null;
  const moving = { seat, position: start, destination };
  const route = routeFor(boardFor(game), start);
  motion = moving;
  render();
  function step() {
    if (motion !== moving) return;
    moving.position = stepPosition(route, moving.position);
    if (moving.position === destination) {
      motion = null;
      showLanding(seat, destination);
      render();
    } else {
      renderBoardPawns();
      setTimeout(step, 115);
    }
  }
  setTimeout(step, 145);
}

function showDialog(title, body, kicker = '') {
  elements['dialog-body'].innerHTML = `${kicker ? `<p class="dialog-kicker">${kicker}</p>` : ''}<h2 id="dialog-title">${title}</h2>${body}`;
  if (!elements.dialog.open) {
    returnFocus = document.activeElement;
    elements.dialog.showModal();
  }
  elements.dialog.scrollTop = 0;
  elements['close-dialog'].focus({ preventScroll: true });
}

function showTile(index, fromAlmanac = false) {
  const board = infoBoard();
  const tile = board.tiles[index];
  const route = routeFor(board, index);
  const ring = route.label ? `${route.label} · ` : '';
  const back = fromAlmanac ? '<div class="dialog-actions"><button type="button" class="soft-button" data-open="almanac">返回风物图鉴</button></div>' : '';
  if (tile.type !== 'province') {
    const next = tile.type === 'transfer' ? `<p class="dialog-summary">换乘目的地 ${routeFor(board, tile.destination).label}${tile.name}</p>` : '';
    showDialog(tile.name, `<p class="dialog-fact">${tile.story}</p>${next}`, `${ring}旅途站点`);
    return;
  }
  const region = regions[tile.region];
  const holding = game?.holdings[index];
  const shopStatus = holding ? `${escapeText(game.players[holding.owner].name)} · ${holding.level + 1} 级` : '等待开店';
  const rent = holding ? rentFor(game, index) : tile.rent;
  const homePlayer = game?.players.find((player) => player.home === index);
  const homeHint = homePlayer ? `<p class="play-copy">${escapeText(homePlayer.name)}的本命城市。由本人持有时租金加 20%。</p>` : '';
  const visited = game?.visited.includes(index) ? ' · 已到访' : '';
  showDialog(tile.name, `<p class="dialog-summary">可经营店铺　<strong>${tile.shop}</strong></p>${homeHint}
    <div class="dialog-fact" style="${regionStyle(region)}"><span class="dialog-culture">${tile.culture}</span>${tile.story}</div>
    <dl class="property-stats"><div><dt>开店费用</dt><dd>${money(tile.price)}</dd></div>
    <div><dt>${holding ? '当前租金' : '基础租金'}</dt><dd>${money(rent)}</dd></div><div><dt>店铺状态</dt><dd>${shopStatus}</dd></div></dl>${back}`,
  `${ring}${region.name}${visited}`);
}

function showRules() {
  const cityMap = infoBoard() === cityBoard;
  const routing = cityMap ? '从左下角在外圈启程，沿底边向右行进。外圈绕行补给 ¥200，内圈绕行补给 ¥130。' : `从左下角启程，按骰子点数沿棋盘底边向右行进。每次经过或抵达启程格领取 ${money(passBonus)}。`;
  const transfer = cityMap ? `<li><strong>换乘。</strong>外圈有 39 城，内圈有 24 城。经过或停在南站、东站时，支付 ${money(transferFare)} 可换到另一圈，留在本圈免费。剩余点数在选定路线继续行走，一次掷骰只做一次换乘选择。</li>` : '';
  const matchRules = cityMap ? `<li><strong>文化任务。</strong>新对局开始时每位旅人抽一条三城路线。路过或停在目标城市都可集章，集齐一次性领取 ${money(missionReward)}。</li>
    <li><strong>交易与赠送。</strong>双方各自填写愿意给出的旅费和店铺。一方可以留空，另一方免费赠送。对方同意后同时转移资产，店铺保留等级。还债中的旅人也可以交易，资金足够时自动还清。</li>
    <li><strong>本命城市。</strong>开局随机分配不同城市。任何旅人都能在空地开店。由本命旅人持有该城店铺时，从 1 级起租金加 20%。</li>
    <li><strong>技能卡。</strong>亲自开设本命城市的店铺可从 01 至 04 中自选一张。每次升到新等级从 05 至 20 的余牌随机翻两张选一张，最多领三张。全桌每张牌只有一份，打出后退场，每个回合最多用一张。</li>
    <li><strong>技能欠款。</strong>扣费交给银行，余额可以为负。下次自己的回合掷骰前，用店铺降级或出售来还款。群扣也影响队友。</li>
    <li><strong>双人组队。</strong>四人房可选组队。第 1、3 位为赤队，第 2、4 位为青队。队友可互赠旅费，资产赛按全队总资产排名。</li>` : '';
  showDialog('游戏规则', `<ol class="rules-list">
    <li><strong>出发。</strong>每位旅人起步有 ${money(startCash)}。先掷骰看点数，再点「前进」走棋。${routing}</li>${transfer}
    <li><strong>经营。</strong>停在空地可以开设本地文化店铺。停在别人的店铺要付租金。</li>
    <li><strong>升级和租金。</strong>再次停在自己的店铺可以升级，最高 3 级。1、2、3 级收取基础租金的 ${rentMultipliers.join('、')} 倍。开店和升级需要足额旅费。</li>
    <li><strong>探访。</strong>特殊站点会触发市集、节庆、工坊、补给或文化问答。点棋盘上的地块可查看风物介绍。</li>
    ${matchRules}<li><strong>还款与破产。</strong>现金付不起时，房主自己选择出售店铺或降一级。银行按剩余店铺投入或该级实际升级费的 70% 返还。付清后继续对局，资产用完仍付不清就破产。每次还款操作有 90 秒，超时后另有 90 秒重连，仍未操作则弃局。</li>
    <li><strong>胜负。</strong>破产赛没有轮数上限。${assetRaceRounds} 轮资产赛每轮由在场玩家各走一回合，第 ${assetRaceRounds} 轮结束后，现金加店铺当前投入的总资产最高者获胜，同分并列。只剩一名玩家或一支队伍时提前获胜。</li>
    </ol><p class="dialog-summary">邀请 2–4 人联机。每个回合最多 90 秒，超时会自动结算回合。</p>
    ${cityMap ? '<div class="dialog-actions"><button type="button" class="soft-button" data-open="skill-library">技能卡图鉴</button></div>' : ''}`);
}

function infoBoard() {
  return room?.board === originalBoard.id && !game ? originalBoard : boardFor(game);
}

function showAlmanac() {
  const board = infoBoard();
  const entries = board.tiles.flatMap((tile, index) => {
    if (tile.type !== 'province') return [];
    const seen = game?.visited.includes(index) ? '<span class="visited">已到访</span>' : '';
    const ring = routeFor(board, index).label;
    return [`<button class="almanac-tile" type="button" style="${regionStyle(regions[tile.region])}" data-tile="${index}">
      <strong>${tile.name}</strong><small>${ring ? `${ring} · ` : ''}${tile.culture}</small>${seen}</button>`];
  });
  const places = board === cityBoard ? '座城市' : '个地区';
  const description = game ? `本局已到访 ${game.visited.length} / ${board.places} ${places}。` : `收录 ${board.places} ${places}的风物。`;
  showDialog('风物图鉴', `<p class="dialog-summary">${description}点击条目查看详情。</p>
    <input type="search" class="almanac-search" aria-label="搜索地名、风物或店铺" placeholder="搜索地名、风物或店铺" autocomplete="off">
    <div class="almanac-grid">${entries.join('')}</div><p class="dialog-summary" id="no-matches" hidden>没有找到匹配的风物。</p>
    <p class="source-notes">文化资料<br><a href="https://www.ihchina.cn/project.html?tid=3" target="_blank" rel="noopener">中国非物质文化遗产网</a>　
    <a href="https://whc.unesco.org/en/statesparties/cn/" target="_blank" rel="noopener">世界遗产中心</a>　
    <a href="https://www.icho.hk/sc/web/icho/representative_list_cantoneseopera.html" target="_blank" rel="noopener">香港非遗办事处</a>　
    <a href="https://www.cdqq.gov.mo/zh-hant/home-coming/living/cuture-sport/" target="_blank" rel="noopener">澳门文化资料</a></p>`);
  const input = elements['dialog-body'].querySelector('input');
  const buttons = elements['dialog-body'].querySelectorAll('[data-tile]');
  function filter() {
    almanacTerm = input.value;
    const term = almanacTerm.trim();
    let count = 0;
    for (const button of buttons) {
      const index = Number(button.dataset.tile);
      const tile = board.tiles[index];
      button.hidden = !`${tile.name}${tile.culture}${tile.shop}${regions[tile.region].name}${routeFor(board, index).label}`.includes(term);
      if (!button.hidden) count += 1;
    }
    document.getElementById('no-matches').hidden = count > 0;
  }
  input.value = almanacTerm;
  input.addEventListener('input', filter);
  filter();
}

function showResult() {
  if (game.phase !== 'ended') return;
  const ranking = standings(game);
  const { title, detail } = resultSummary(ranking);
  const rows = isTeamGame(game) ? teamStandings(game).map(({ id, name, color, seats, worth, survivors }) =>
    `<li style="--marker-color:${color}"><span><strong>${name}${id === game.winnerTeam ? ' · 胜出' : ''}</strong>
      · 总资产 ${money(worth)} · ${survivors} 人在场<br>${seats.map((seat) => escapeText(game.players[seat].name)).join('、')}</span></li>`)
    : ranking.map(({ player, id, worth }) => `<li style="--marker-color:${playerStyles[id].color}">
      <span><strong>${escapeText(player.name)}</strong> · ${player.bankrupt ? '已破产' : `${money(worth)} 总资产 · ${holdingsCount(game, id)} 间店铺`}</span></li>`);
  showDialog('旅程结算', `<p class="dialog-summary"><strong>${title}</strong>${detail ? ` · ${detail}` : ''}</p>
    <ol class="activity ranking">${rows.join('')}</ol>
    <div class="dialog-actions"><button type="button" class="primary-button" data-action="lobby">返回大厅</button></div>`);
}

const openers = {
  almanac: showAlmanac,
  log: () => showDialog('旅途手记', `<ol class="activity ranking">${logMarkup(game.log.slice(0, logLimit))}</ol>`),
  rules: showRules,
};

document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.open) {
    if (!elements.dialog.open) almanacTerm = '';
    openers[button.dataset.open]();
    return;
  }
  if (button.dataset.tile !== undefined) {
    showTile(Number(button.dataset.tile), true);
    return;
  }
  if (button.id === 'close-dialog' || button.dataset.action === 'close') elements.dialog.close();
  if (button.dataset.action === 'result') showResult();
  if (button.dataset.action === 'culture') showTile(currentPlayer(game).position);
  if (button.dataset.action === 'locate-player') focusMyPawn();
  if (button.dataset.action === 'locate-home' && game) focusBoardTile(game.players[room.seat].home);
});

elements.dialog.addEventListener('close', () => {
  if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
});
