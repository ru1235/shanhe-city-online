const playerStyles = [
  { color: '#ad4736', mark: '赤', nickname: '赤羽旅人' },
  { color: '#316c58', mark: '青', nickname: '青岚旅人' },
  { color: '#445e89', mark: '蓝', nickname: '蓝舟旅人' },
  { color: '#8a5c28', mark: '金', nickname: '金桂旅人' },
];
const startCash = 500;
const passBonus = 200;
const restBonus = 90;
const quizBonus = 120;
const transferFare = 35;
const assetRaceRounds = 30;
const upgradeCosts = [110, 160];
const rentMultipliers = [1.25, 2.5, 4.5];
const logLimit = 150;
const money = (value) => `${value < 0 ? '−' : ''}¥${Math.abs(value).toLocaleString('zh-CN')}`;
const signedMoney = (value) => value < 0 ? money(value) : `+${money(value)}`;
const currentPlayer = (game) => game.players[game.current];

function newGame(names, board = cityBoard.id, { mode = 'classic', winRule = 'bankruptcy', rng = Math.random } = {}) {
  const players = names.map((name) => ({
    name,
    cash: startCash,
    position: 0,
  }));
  const game = {
    board, winRule, players, current: 0, round: 1, phase: 'roll',
    dice: null, result: null, drew: {}, holdings: {}, visited: [],
    log: [{ text: `旅程开启，每位旅人带着 ${money(startCash)} 出发。`, player: null }],
  };
  prepareMatchPlay(game, mode, rng);
  prepareSkills(game, rng);
  return game;
}

function record(game, text, player = game.current) {
  game.log.unshift({ text, player });
  if (game.log.length > logLimit) game.log.length = logLimit;
}

function rentFor(game, position, holding = game.holdings[position]) {
  const tile = boardFor(game).tiles[position];
  const homeBonus = game.players[holding.owner].home === position ? 1.2 : 1;
  return Math.round(tile.rent * rentMultipliers[holding.level] * homeBonus);
}

function holdingsCount(game, player) {
  return Object.values(game.holdings).filter((holding) => holding.owner === player).length;
}

function shopInvestment(tile, holding) {
  if (holding.invested !== undefined) return holding.invested;
  const upgrades = (holding.paidUpgrades ?? upgradeCosts.slice(0, holding.level)).reduce((sum, amount) => sum + amount, 0);
  return tile.price + upgrades;
}

function paidShopUpgrades(tile, holding) {
  if (holding.paidUpgrades) return holding.paidUpgrades;
  const costs = upgradeCosts.slice(0, holding.level);
  if (costs.length && holding.invested !== undefined) {
    // Old saves recorded the total only. Assign up to one repair discount to the last upgrade.
    const listPrice = tile.price + costs.reduce((sum, cost) => sum + cost, 0);
    costs[costs.length - 1] -= Math.min(80, Math.max(0, listPrice - holding.invested));
  }
  return costs;
}

function netWorth(game, id) {
  const board = boardFor(game);
  let total = game.players[id].cash;
  for (const [position, holding] of Object.entries(game.holdings)) {
    if (holding.owner === id) {
      total += shopInvestment(board.tiles[position], holding);
    }
  }
  return total;
}

function standings(game) {
  return game.players.map((player, i) => ({ player, id: i, worth: netWorth(game, i) }))
    .sort((a, b) => Number(Boolean(a.player.bankrupt)) - Number(Boolean(b.player.bankrupt)) || b.worth - a.worth);
}

function assetLeaders(game) {
  const eligible = isTeamGame(game) ? teamStandings(game).filter(({ survivors }) => survivors > 0)
    : standings(game).filter(({ player }) => !player.bankrupt).map(({ player, id, worth }) => ({ name: player.name, id, worth }));
  return eligible.filter(({ worth }) => worth === eligible[0]?.worth);
}

function finishAssetRace(game) {
  const leaders = assetLeaders(game);
  const winner = leaders.length === 1 ? leaders[0].id : null;
  if (isTeamGame(game)) game.winnerTeam = winner;
  else if (winner !== null) game.winner = winner;
  game.endReason = 'assets';
  game.phase = 'ended';
  game.result = null;
  const names = leaders.map(({ name }) => name).join('、');
  record(game, `第 ${assetRaceRounds} 轮结束，${names}以总资产 ${money(leaders[0].worth)}${winner === null ? '并列第一' : '获胜'}。`, null);
}

function markBankrupt(game, id, shortfall) {
  const player = game.players[id];
  player.cash = 0;
  player.bankrupt = true;
  retirePlayerSkills(game, id);
  record(game, `${player.name} 还差 ${money(shortfall)}，已破产出局。`, id);
}

function finishIfDecided(game) {
  if (isTeamGame(game)) {
    const finalists = teamStandings(game).filter((team) => team.survivors > 0);
    if (finalists.length > 1) return false;
    const winner = finalists[0];
    game.phase = 'ended';
    game.winnerTeam = winner?.id ?? null;
    game.result = null;
    record(game, winner ? `${winner.name} 保有最后在场的旅人，赢得组队赛。` : '两队均已破产，本局结束。', null);
    return true;
  }
  const survivors = game.players.filter((player) => !player.bankrupt);
  if (survivors.length > 1) return false;
  const winner = survivors[0];
  game.phase = 'ended';
  game.winner = winner ? game.players.indexOf(winner) : null;
  game.result = null;
  record(game, winner ? `${winner.name} 成为最后留在场上的旅人，赢得对局。` : '所有旅人均已破产，本局结束。', null);
  return true;
}

function bankruptCurrentPlayer(game, shortfall) {
  markBankrupt(game, game.current, shortfall);
  if (!finishIfDecided(game)) advanceTurn(game);
}

const isSettlingDebt = (game, seat) => game.phase === 'debt' && game.current === seat;
const debtRefund = (amount) => Math.floor(amount * 7 / 10);
const debtShortfall = (game) => (game.result?.amount ?? 0) - currentPlayer(game).cash;

function debtShops(game) {
  const board = boardFor(game);
  return Object.entries(game.holdings).flatMap(([position, holding]) => {
    if (holding.owner !== game.current) return [];
    const tile = board.tiles[position];
    const downgrade = holding.level ? debtRefund(paidShopUpgrades(tile, holding).at(-1)) : null;
    return [{ position: Number(position), refund: debtRefund(shopInvestment(tile, holding)), downgrade }];
  });
}

function failDebt(game, timedOut = false) {
  const player = currentPlayer(game);
  const shortfall = debtShortfall(game);
  if (game.result?.kind === 'rent' && player.cash > 0) {
    const owner = game.players[game.result.owner];
    owner.cash += player.cash;
    record(game, `${player.name} 向 ${owner.name} 支付剩余旅费 ${money(player.cash)} 抵扣租金。`);
  }
  if (timedOut) {
    for (const { position } of debtShops(game)) delete game.holdings[position];
    record(game, `${player.name} 还款超时，按弃局处理，名下店铺回到银行。`);
  }
  bankruptCurrentPlayer(game, shortfall);
}

function beginDebt(game, expense = null) {
  game.phase = 'debt';
  game.result = expense;
  if (!holdingsCount(game, game.current)) failDebt(game);
  else record(game, `${currentPlayer(game).name} 还差 ${money(debtShortfall(game))}，可通过店铺降级、出售${game.trades ? '或玩家交易' : ''}筹款。`);
}

function settleDebtAfterAssetsChange(game) {
  if (debtShortfall(game) > 0) {
    if (!holdingsCount(game, game.current)) failDebt(game);
    return;
  }
  if (game.result?.amount !== undefined) completeExpense(game, game.result);
  else {
    game.phase = 'roll';
    game.result = null;
    record(game, `${currentPlayer(game).name} 已还清欠款，可以掷骰。`);
  }
}

function settleDebtWithShop(game, position, downgrade = false) {
  if (!isSettlingDebt(game, game.current) || !ownsShop(game, game.current, position)) return false;
  const holding = game.holdings[position];
  if (downgrade && !holding.level) return false;
  const tile = boardFor(game).tiles[position];
  const investment = shopInvestment(tile, holding);
  const player = currentPlayer(game);
  let refund = debtRefund(investment);
  if (downgrade) {
    holding.paidUpgrades = [...paidShopUpgrades(tile, holding)];
    const cost = holding.paidUpgrades.pop();
    holding.level -= 1;
    holding.invested = investment - cost;
    refund = debtRefund(cost);
    record(game, `${player.name} 将${tile.shop}降到 ${holding.level + 1} 级，收回 ${money(refund)}。`);
  } else {
    delete game.holdings[position];
    record(game, `${player.name} 向银行卖出${tile.shop}，收回 ${money(refund)}。`);
  }
  player.cash += refund;
  settleDebtAfterAssetsChange(game);
  return true;
}

function upgradeFixedRoundGame(game) {
  delete game.limit;
  if (game.log.length > logLimit) game.log.length = logLimit;
  if (finishIfDecided(game)) return;
  if (currentPlayer(game).bankrupt) advanceTurn(game);
  else if (game.phase === 'roll' && currentPlayer(game).cash < 0) beginDebt(game);
}

function drawIndex(game, deck, length, rng) {
  let used = game.drew[deck] ?? [];
  if (used.length === length) used = [];
  const available = Array.from({ length }, (_, i) => i).filter((i) => !used.includes(i));
  const chosen = available[Math.floor(rng() * available.length)];
  game.drew[deck] = [...used, chosen];
  return chosen;
}

function finishAction(game, title, detail = '', kind = 'normal') {
  game.phase = 'done';
  game.result = { title, detail, kind };
}

function resolveProvince(game, tile) {
  const player = currentPlayer(game);
  const position = player.position;
  if (!game.visited.includes(position)) game.visited.push(position);
  const holding = game.holdings[position];
  if (!holding) {
    if (reservedByOther(game, position)) {
      finishAction(game, `${tile.name}已预留`, `${game.players[game.skill.reservation.seat].name} 使用了「提前选址」。`);
      return;
    }
    game.phase = 'offer';
    game.result = { title: tile.shop, detail: tile.story, kind: 'buy', cost: tile.price };
  } else if (holding.owner !== game.current) {
    game.phase = 'rent';
    game.result = { amount: rentFor(game, position), owner: holding.owner };
    if (!skillControls(game, game.current, 8)) payRent(game);
  } else if (holding.level < upgradeCosts.length) {
    const cost = upgradeCosts[holding.level];
    const nextRent = rentFor(game, position, { ...holding, level: holding.level + 1 });
    game.phase = 'offer';
    game.result = { title: `升级${tile.shop}`, detail: `租金从 ${money(rentFor(game, position))} 提升到 ${money(nextRent)}。`, kind: 'upgrade', cost };
  } else {
    finishAction(game, `${tile.shop}已满级`, tile.story);
  }
}

function payRent(game, discount = 0) {
  if (game.phase !== 'rent') return false;
  const { amount, owner } = game.result;
  chargeExpense(game, { kind: 'rent', amount: amount - discount, owner });
  return true;
}

function completeExpense(game, expense) {
  const { kind, amount, owner, title, detail } = expense;
  const player = currentPlayer(game);
  player.cash -= amount;
  if (kind === 'rent') {
    const tile = boardFor(game).tiles[player.position];
    game.players[owner].cash += amount;
    if (game.skill) game.skill.turn.rent = { owner, paid: amount };
    record(game, `${player.name} 向 ${game.players[owner].name} 支付 ${tile.shop}租金 ${money(amount)}。`);
    finishAction(game, `支付租金 ${money(amount)}`, `收租人为${game.players[owner].name}。${tile.story}`, 'rent');
  } else {
    record(game, `${player.name} 遇到「${title}」，支付 ${money(amount)}。`);
    finishAction(game, `${title} ${signedMoney(-amount)}`, detail, 'event');
  }
}

function chargeExpense(game, expense) {
  if (currentPlayer(game).cash < expense.amount) beginDebt(game, expense);
  else completeExpense(game, expense);
}

function resolveSpecial(game, tile, rng) {
  const player = currentPlayer(game);
  if (tile.type === 'start') {
    const route = routeFor(boardFor(game), player.position);
    finishAction(game, `抵达${tile.name}`, `旅费已到账 ${signedMoney(route.bonus)}。`);
  } else if (tile.type === 'transfer') {
    finishAction(game, `抵达${tile.name}`, '下次掷骰从这里出发。');
  } else if (tile.type === 'rest') {
    player.cash += restBonus;
    record(game, `${player.name} 在山河驿站补给 ${signedMoney(restBonus)}。`);
    finishAction(game, `驿站补给 ${signedMoney(restBonus)}`, '休整片刻，再向下一站出发。');
  } else if (tile.type === 'quiz') {
    game.phase = 'quiz';
    game.result = { question: drawIndex(game, 'quiz', questions.length, rng) };
  } else {
    if (game.skill && ['market', 'festival'].includes(tile.type)) game.skill.turn.market = true;
    const deck = decks[tile.type];
    const [title, detail, amount] = deck[drawIndex(game, tile.type, deck.length, rng)];
    if (amount < 0) {
      chargeExpense(game, { kind: 'event', amount: -amount, title, detail });
      return;
    }
    player.cash += amount;
    record(game, `${player.name} 遇到「${title}」 ${signedMoney(amount)}。`);
    finishAction(game, `${title} ${signedMoney(amount)}`, detail, 'event');
  }
}

function advance(game, steps, rng, mayTransfer) {
  const player = currentPlayer(game);
  const board = boardFor(game);
  const route = routeFor(board, player.position);
  for (let moved = 0; moved < steps; moved += 1) {
    player.position = stepPosition(route, player.position);
    game.skill?.turn.path.push(player.position);
    stampMission(game, player.position);
    if (player.position === route.from) {
      player.cash += route.bonus;
      record(game, `${player.name} 领取${route.label || '一圈'}旅费 ${signedMoney(route.bonus)}。`);
    }
    const tile = board.tiles[player.position];
    if (mayTransfer && tile.type === 'transfer') {
      game.phase = 'transfer';
      game.result = { remaining: steps - moved - 1 };
      record(game, `${player.name} 抵达${tile.name}，准备选择路线。`);
      return;
    }
  }
  const tile = board.tiles[player.position];
  record(game, `${player.name} 抵达${tile.name}。`);
  if (tile.type === 'province') resolveProvince(game, tile);
  else resolveSpecial(game, tile, rng);
}

function diceTotal(game) {
  return game.dice[0] + game.dice[1];
}

function movementSteps(game) {
  return Math.max(1, diceTotal(game) + (game.skill?.turn.delta ?? 0));
}

function rollDice(game, rng = Math.random) {
  if (game.phase !== 'roll') return false;
  game.dice = [1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6)];
  game.phase = 'move';
  record(game, `${currentPlayer(game).name} 掷出 ${diceTotal(game)} 点。`);
  return true;
}

function movePawn(game, rng = Math.random) {
  if (game.phase !== 'move') return false;
  advance(game, movementSteps(game), rng, true);
  return true;
}

function chooseRoute(game, transfer, rng = Math.random) {
  if (game.phase !== 'transfer') return false;
  const player = currentPlayer(game);
  const board = boardFor(game);
  const station = board.tiles[player.position];
  if (transfer) {
    if (player.cash < transferFare) return false;
    player.cash -= transferFare;
    player.position = station.destination;
    if (game.skill) {
      game.skill.turn.switched = true;
      game.skill.turn.path.push(player.position);
    }
    record(game, `${player.name} 支付 ${money(transferFare)}，经${station.name}换乘到${routeFor(board, player.position).label}。`);
  } else {
    record(game, `${player.name} 沿${routeFor(board, player.position).label}继续前行。`);
  }
  advance(game, game.result.remaining, rng, false);
  return true;
}

function acceptOffer(game, rng = Math.random) {
  if (game.phase !== 'offer') return false;
  const player = currentPlayer(game);
  const { cost, kind } = game.result;
  if (player.cash < cost) return false;
  const holding = game.holdings[player.position];
  if (kind === 'buy' ? (holding || reservedByOther(game, player.position)) : holding?.owner !== game.current) return false;
  const tile = boardFor(game).tiles[player.position];
  player.cash -= cost;
  if (kind === 'buy') {
    game.holdings[player.position] = { owner: game.current, level: 0, invested: cost };
    record(game, `${player.name} 花费 ${money(cost)} 开设了${tile.shop}。`);
    finishAction(game, `开设${tile.shop}`, `同行旅人来访时，支付租金 ${money(rentFor(game, player.position))}。`);
  } else {
    holding.paidUpgrades = [...paidShopUpgrades(tile, holding), cost];
    holding.invested = shopInvestment(tile, holding) + cost;
    holding.level += 1;
    const rent = money(rentFor(game, player.position));
    record(game, `${player.name} 升级了${tile.shop}，租金升至 ${rent}。`);
    finishAction(game, `${tile.shop}升级成功`, `现在每次来访的租金是 ${rent}。`);
  }
  chargeUpgradeSurcharge(game, game.current);
  revealHomeReward(game, player.position, game.holdings[player.position].level + 1, rng);
  return true;
}

function answerQuiz(game, answer) {
  if (game.phase !== 'quiz' || answer === game.result.hiddenOption) return false;
  const player = currentPlayer(game);
  const question = questions[game.result.question];
  const correct = answer === question.correct;
  const bonus = quizBonus + (game.result.extra ?? 0);
  if (correct) player.cash += bonus;
  record(game, correct ? `${player.name} 答对风物问答 ${signedMoney(bonus)}。` : `${player.name} 参加了风物问答。`);
  finishAction(game, correct ? `答对了 ${signedMoney(bonus)}` : `答案是「${question.answers[question.correct]}」`, question.note, 'quiz-result');
  return true;
}

function advanceTurn(game) {
  leaveSkillTurn(game);
  do {
    const next = (game.current + 1) % game.players.length;
    if (next === 0) {
      if (game.winRule === 'assets' && game.round === assetRaceRounds) {
        finishAssetRace(game);
        return;
      }
      game.round += 1;
    }
    game.current = next;
  } while (currentPlayer(game).bankrupt);
  game.phase = 'roll';
  game.result = null;
  game.dice = null;
  enterSkillTurn(game);
  if (currentPlayer(game).cash < 0) beginDebt(game);
}

function nextTurn(game) {
  if (!['offer', 'done'].includes(game.phase)) return false;
  advanceTurn(game);
  return true;
}
