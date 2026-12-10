const teams = [
  { name: '赤队', color: '#a44534', wash: '#f7e6dd' },
  { name: '青队', color: '#346956', wash: '#e7efe1' },
];
const teamOf = (seat) => seat % teams.length;
const isTeamGame = (game) => game.mode === 'teams';
const isPlaying = (game, seat) => Number.isInteger(seat) && Boolean(game.players[seat]) && !game.players[seat].bankrupt;
const receivesAid = (game, from, to) => isTeamGame(game) && from !== to && isPlaying(game, from) &&
  isPlaying(game, to) && !isSettlingDebt(game, to) && teamOf(from) === teamOf(to);

const missionReward = 250;
const cityPositions = new Map(cityBoard.tiles.map(({ name }, position) => [name, position]));
const missionCards = [
  ['江南风物', ['苏州', '杭州', '绍兴']],
  ['京津古艺', ['北京', '天津', '唐山']],
  ['齐鲁匠旅', ['济南', '青岛', '淄博']],
  ['岭南雅集', ['广州', '佛山', '潮州']],
  ['西南风物', ['成都', '昆明', '丽江']],
  ['中原寻艺', ['郑州', '洛阳', '开封']],
  ['闽台风物', ['福州', '厦门', '台南']],
  ['丝路艺踪', ['西安', '兰州', '敦煌']],
].map(([name, cities]) => ({ name, stops: cities.map((cityName) => cityPositions.get(cityName)) }));

function prepareMatchPlay(game, mode, rng) {
  if (game.board !== cityBoard.id) return;
  game.mode = mode;
  game.trades = [];
  game.nextTradeId = 1;
  const available = missionCards.map((_, index) => index);
  for (const player of game.players) {
    const [card] = available.splice(Math.floor(rng() * available.length), 1);
    player.mission = { card, visited: [] };
  }
}

function stampMission(game, position) {
  const player = currentPlayer(game);
  const mission = player.mission;
  if (!mission || mission.completed || mission.visited.includes(position)) return;
  const card = missionCards[mission.card];
  if (!card.stops.includes(position)) return;
  mission.visited.push(position);
  if (mission.visited.length === card.stops.length) {
    mission.completed = true;
    player.cash += missionReward;
    record(game, `${player.name} 完成「${card.name}」，领取 ${money(missionReward)}。`);
  }
}

function teamStandings(game) {
  const results = teams.map((team, id) => {
    const seats = game.players.flatMap((_, seat) => teamOf(seat) === id ? [seat] : []);
    const worth = seats.reduce((total, seat) => total + netWorth(game, seat), 0);
    const survivors = seats.filter((seat) => isPlaying(game, seat)).length;
    return { ...team, id, seats, worth, survivors };
  });
  return results.sort((first, second) => second.worth - first.worth || second.survivors - first.survivors);
}

function canPay(game, seat, amount) {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= game.players[seat].cash;
}

function transferCash(game, from, to, amount) {
  game.players[from].cash -= amount;
  game.players[to].cash += amount;
}

function giveTeamAid(game, from, to, amount) {
  if (!receivesAid(game, from, to) || !canPay(game, from, amount)) return false;
  transferCash(game, from, to, amount);
  record(game, `${game.players[from].name} 支援队友 ${game.players[to].name} ${money(amount)}。`, from);
  return true;
}

function ownsShop(game, seat, position) {
  return Number.isInteger(position) && game.holdings[position]?.owner === seat;
}

function tradeAssets({ kind, wanted, offered, price, payer, fromAssets, toAssets }) {
  // Previously saved offers and still-open clients used one shop per side.
  if (kind === 'cash') return [{ shops: [], cash: price }, { shops: [wanted], cash: 0 }];
  if (kind === 'swap') return [{ shops: [offered], cash: 0 }, { shops: [wanted], cash: 0 }];
  if (kind === 'mixed') return [
    { shops: [offered], cash: payer === 'to' ? 0 : price },
    { shops: [wanted], cash: payer === 'to' ? price : 0 },
  ];
  return [fromAssets, toAssets];
}

function canGiveAssets(game, seat, assets) {
  return Array.isArray(assets?.shops) && new Set(assets.shops).size === assets.shops.length &&
    assets.shops.every((position) => ownsShop(game, seat, position)) &&
    (assets.cash === 0 || canPay(game, seat, assets.cash));
}

function canTrade(game, trade) {
  const { from, to } = trade;
  if (from === to || !isPlaying(game, from) || !isPlaying(game, to)) return false;
  const [fromAssets, toAssets] = tradeAssets(trade);
  return canGiveAssets(game, from, fromAssets) && canGiveAssets(game, to, toAssets) &&
    Boolean(fromAssets.cash || toAssets.cash || fromAssets.shops.length || toAssets.shops.length);
}

function proposeTrade(game, seat, data) {
  if (!game.trades || game.trades.some(({ from }) => from === seat)) return false;
  const [fromAssets, toAssets] = tradeAssets(data);
  const trade = { id: game.nextTradeId, from: seat, to: data.to, fromAssets, toAssets };
  if (!canTrade(game, trade)) return false;
  game.nextTradeId += 1;
  game.trades.push(trade);
  return true;
}

function tradeAssetSummary(board, { shops, cash }) {
  const assets = shops.map((position) => board.tiles[position].name);
  if (cash) assets.push(`${money(cash)} 旅费`);
  return assets.join('、');
}

function approveTrade(game, trade) {
  if (!canTrade(game, trade)) return false;
  const { from, to } = trade;
  const [fromAssets, toAssets] = tradeAssets(trade);
  const board = boardFor(game);
  const fromSummary = tradeAssetSummary(board, fromAssets);
  const toSummary = tradeAssetSummary(board, toAssets);
  for (const position of fromAssets.shops) game.holdings[position].owner = to;
  for (const position of toAssets.shops) game.holdings[position].owner = from;
  transferCash(game, from, to, fromAssets.cash - toAssets.cash);
  const terms = [[from, to, fromSummary], [to, from, toSummary]].flatMap(([giver, receiver, assets]) =>
    assets ? [`${game.players[giver].name} 给 ${game.players[receiver].name} ${assets}`] : []);
  record(game, `交易成交，${terms.join('，')}。`, from);
  if (isSettlingDebt(game, from) || isSettlingDebt(game, to)) settleDebtAfterAssetsChange(game);
  if (game.phase === 'offer' && game.result.kind === 'upgrade' &&
      !ownsShop(game, game.current, currentPlayer(game).position)) {
    finishAction(game, '这间店已通过交易转手', '你可以结束回合。');
  }
  return true;
}

function respondToTrade(game, seat, id, action) {
  const index = game.trades?.findIndex((trade) => trade.id === id) ?? -1;
  if (index === -1) return false;
  const trade = game.trades[index];
  const allowedSeat = action === 'trade-cancel' ? trade.from : trade.to;
  if (seat !== allowedSeat || !isPlaying(game, seat)) return false;
  if (action === 'trade-accept' && !approveTrade(game, trade)) return false;
  game.trades.splice(index, 1);
  return true;
}

function clearInvalidTrades(game) {
  if (!game.trades?.length) return;
  game.trades = game.phase === 'ended' ? [] : game.trades.filter((trade) => canTrade(game, trade));
}
