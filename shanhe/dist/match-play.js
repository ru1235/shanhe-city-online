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

function cashPayer({ kind, from, to, payer }) {
  return kind === 'mixed' && payer === 'to' ? to : from;
}

function canTrade(game, trade) {
  const { from, to, wanted, kind, price, offered } = trade;
  if (from === to || !isPlaying(game, from) || !isPlaying(game, to) ||
      isSettlingDebt(game, from) || isSettlingDebt(game, to) || !ownsShop(game, to, wanted)) return false;
  if (kind === 'cash') return canPay(game, from, price);
  if (!ownsShop(game, from, offered)) return false;
  return kind === 'swap' || (kind === 'mixed' && canPay(game, cashPayer(trade), price));
}

function proposeTrade(game, seat, data) {
  if (!game.trades || game.trades.some(({ from }) => from === seat)) return false;
  const { to, wanted, kind } = data;
  const terms = kind === 'cash' ? { price: data.price }
    : kind === 'swap' ? { offered: data.offered }
    : { offered: data.offered, price: data.price, payer: data.payer === 'to' ? 'to' : 'from' };
  const trade = { id: game.nextTradeId, from: seat, to, wanted, kind, ...terms };
  if (!canTrade(game, trade)) return false;
  game.nextTradeId += 1;
  game.trades.push(trade);
  return true;
}

function approveTrade(game, trade) {
  const { from, to, wanted, kind, price, offered } = trade;
  if (!canTrade(game, trade)) return false;
  const tile = boardFor(game).tiles;
  game.holdings[wanted].owner = from;
  if (kind === 'cash') {
    transferCash(game, from, to, price);
    record(game, `${game.players[from].name} 花费 ${money(price)} 向 ${game.players[to].name} 买下${tile[wanted].shop}。`, from);
  } else {
    game.holdings[offered].owner = to;
    const swap = `${game.players[from].name} 和 ${game.players[to].name} 交换了${tile[offered].shop}与${tile[wanted].shop}`;
    if (kind === 'mixed') {
      const payer = cashPayer(trade);
      transferCash(game, payer, payer === from ? to : from, price);
      record(game, `${swap}，${game.players[payer].name} 补付 ${money(price)}。`, from);
    } else {
      record(game, `${swap}。`, from);
    }
  }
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
