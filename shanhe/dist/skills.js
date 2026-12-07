const skillCards = Object.fromEntries([
  ['快马加鞭', '普通', '掷骰后、走棋前，多走 2 格。'],
  ['步步为营', '普通', '掷骰后、走棋前，少走 1 格或 2 格，最少走 1 格。'],
  ['再掷一次', '普通', '走棋前重掷一颗骰子，保留另一颗。'],
  ['位置互换', '普通', '掷骰前或走棋前，与一名在场旅人互换位置。接着从新位置走棋。'],
  ['开张折扣', '普通', '本次开店费用减 80 旅费。'],
  ['修缮补贴', '普通', '本次升级费用减 80 旅费。'],
  ['临时征费', '点名', '指定一名其他旅人，扣 100 旅费。'],
  ['租金折扣', '普通', '付租前抵掉本次租金的一半，最多抵 120 旅费。'],
  ['店铺盘查', '点名', '指定一名其他旅人，每有一间店扣 30 旅费，最多扣 150。'],
  ['租务复核', '点名', '付完租金后，店主向银行缴纳等额旅费，最多扣 120。'],
  ['同圈查验', '点名', '指定一名同圈的其他旅人，扣 130 旅费。'],
  ['问答锦囊', '普通', '作答前排除一个错误选项，答对额外领 60 旅费。'],
  ['补盖一章', '普通', '已有两枚文化任务章时，花 100 旅费补齐最后一枚，领取 250 旅费。'],
  ['装修附加费', '点名', '指定一名其他旅人。下次轮到你前，对方首次开店或升级额外扣 110。'],
  ['市集会费', '群扣', '除你以外，每名在场旅人扣 45 旅费。'],
  ['提前选址', '普通', '走完棋后，预留同圈前方 12 格内的一处空地，到你的下一个回合结束。停到该城可按原价开店。'],
  ['旺季涨价', '群扣', '触发市集或节庆后，除你以外，每名在场旅人扣 75 旅费。'],
  ['沿线收费', '群扣', '走完棋后，其他旅人各扣 35 旅费。本次经过或停在其所在格时，对方改扣 80。'],
  ['淡季盘点', '群扣', '你的旅费少于 500 时可用。其他旅人有 1,000 或更多旅费的扣 75，其余扣 30。'],
  ['换乘附加费', '群扣', '换圈后，其他旅人在你换入的圈扣 70，另一圈扣 35。'],
].map(([name, type, description], index) => [index + 1, { name, type, description }]));

const cityLots = cityBoard.tiles.flatMap((tile, position) => tile.type === 'province' ? [position] : []);
const starterSkillIds = [1, 2, 3, 4];
const upgradeSkillIds = Object.keys(skillCards).map(Number).slice(starterSkillIds.length);
const freshSkillTurn = () => ({ used: false, delta: 0, path: [] });

function prepareSkills(game, rng) {
  if (game.board !== cityBoard.id) return;
  const cities = [...cityLots];
  for (const player of game.players) {
    [player.home] = cities.splice(Math.floor(rng() * cities.length), 1);
    player.hand = [];
    player.homeLevels = [];
  }
  game.skill = { taken: [], spent: [], turn: freshSkillTurn() };
}

function revealHomeReward(game, position, level, rng) {
  const player = currentPlayer(game);
  if (!game.skill || position !== player.home || player.homeLevels.includes(level)) return;
  const pool = (level === 1 ? starterSkillIds : upgradeSkillIds).filter((id) => !game.skill.taken.includes(id));
  const options = [];
  if (level === 1) options.push(...pool);
  else while (options.length < 2 && pool.length) {
    const [card] = pool.splice(Math.floor(rng() * pool.length), 1);
    options.push(card);
  }
  if (!options.length) return;
  game.skill.choice = { options, level };
  game.phase = 'skill-pick';
}

function claimSkill(game, id) {
  const choice = game.skill?.choice;
  if (game.phase !== 'skill-pick' || !choice?.options.includes(id) || game.skill.taken.includes(id)) return false;
  const player = currentPlayer(game);
  player.hand.push(id);
  player.homeLevels.push(choice.level);
  game.skill.taken.push(id);
  delete game.skill.choice;
  game.phase = 'done';
  record(game, `${player.name} 在本命城市获得了一张技能卡。`);
  return true;
}

function debtRefund(game, position) {
  return Math.floor(shopInvestment(boardFor(game).tiles[position], game.holdings[position]) * 7 / 10);
}

function debtShops(game) {
  return Object.entries(game.holdings).flatMap(([position, holding]) =>
    holding.owner === game.current ? [{ position: Number(position), refund: debtRefund(game, position) }] : []);
}

const isSettlingDebt = (game, seat) => game.phase === 'debt' && game.current === seat;

function sellForDebt(game, position) {
  if (game.phase !== 'debt' || !ownsShop(game, game.current, position)) return false;
  const player = currentPlayer(game);
  const refund = debtRefund(game, position);
  delete game.holdings[position];
  player.cash += refund;
  record(game, `${player.name} 向银行卖出${boardFor(game).tiles[position].shop}，按投入的七成收回 ${money(refund)}。`);
  if (player.cash >= 0) {
    game.phase = 'roll';
    record(game, `${player.name} 已还清欠款，可以掷骰。`);
  } else if (!holdingsCount(game, game.current)) {
    bankruptCurrentPlayer(game, -player.cash);
  }
  return true;
}

function enterSkillTurn(game) {
  if (!game.skill) return;
  const { reservation, surcharge } = game.skill;
  if (reservation?.seat === game.current) reservation.lastTurn = true;
  if (surcharge?.from === game.current) delete game.skill.surcharge;
  game.skill.turn = freshSkillTurn();
  const cash = currentPlayer(game).cash;
  if (cash >= 0) return;
  if (holdingsCount(game, game.current)) {
    game.phase = 'debt';
    record(game, `${currentPlayer(game).name} 需先出售店铺还清 ${money(-cash)} 欠款。`);
  } else {
    bankruptCurrentPlayer(game, -cash);
  }
}

function leaveSkillTurn(game) {
  const reservation = game.skill?.reservation;
  if (reservation?.seat === game.current && reservation.lastTurn) delete game.skill.reservation;
}

function retirePlayerSkills(game, seat) {
  if (!game.skill) return;
  game.skill.spent.push(...game.players[seat].hand);
  game.players[seat].hand = [];
  if (game.skill.reservation?.seat === seat) delete game.skill.reservation;
  const surcharge = game.skill.surcharge;
  if (surcharge?.from === seat || surcharge?.to === seat) delete game.skill.surcharge;
}

function reservedByOther(game, position, seat = game.current) {
  const reservation = game.skill?.reservation;
  return Boolean(reservation && reservation.position === position && reservation.seat !== seat);
}

function chargeSkillFees(game, fees) {
  const labels = fees.map(([seat, amount]) => {
    game.players[seat].cash -= amount;
    return `${game.players[seat].name} ${money(amount)}`;
  });
  record(game, `向银行缴费：${labels.join('、')}。`);
}

function chargeUpgradeSurcharge(game, seat) {
  if (game.skill?.surcharge?.to !== seat) return;
  delete game.skill.surcharge;
  chargeSkillFees(game, [[seat, 110]]);
}

const otherTravelers = (game) => game.players.flatMap((_, seat) =>
  seat !== game.current && isPlaying(game, seat) ? [seat] : []);
const sameRing = (game, seat) => {
  const board = boardFor(game);
  return routeFor(board, game.players[seat].position) === routeFor(board, currentPlayer(game).position);
};
const chargeOthers = (game, price) => chargeSkillFees(game, otherTravelers(game).map((seat) =>
  [seat, typeof price === 'function' ? price(seat) : price]));
const offerType = (game, kind) => game.phase === 'offer' && game.result.kind === kind;
const movementFinished = (game) => ['offer', 'done', 'quiz', 'rent'].includes(game.phase);
const usePhase = (game) => ['roll', 'move', 'transfer', 'offer', 'done', 'quiz', 'rent'].includes(game.phase);
const playerChoices = (options) => ({ type: 'player', options });

function nearbyLots(game) {
  const board = boardFor(game);
  let { position } = currentPlayer(game);
  const route = routeFor(board, position);
  const options = [];
  for (let steps = 0; steps < 12; steps += 1) {
    position = stepPosition(route, position);
    if (board.tiles[position].type === 'province' && !game.holdings[position] && !reservedByOther(game, position)) {
      options.push(position);
    }
  }
  return options;
}

const skillRules = {
  1: { when: (game) => game.phase === 'move', apply: (game) => { game.skill.turn.delta = 2; } },
  2: {
    when: (game) => game.phase === 'move',
    choices: () => ({ type: 'steps', options: [1, 2] }),
    apply: (game, steps) => { game.skill.turn.delta = -steps; },
  },
  3: {
    when: (game) => game.phase === 'move',
    choices: () => ({ type: 'die', options: [0, 1] }),
    apply: (game, die, rng) => {
      game.dice[die] = 1 + Math.floor(rng() * 6);
      record(game, `重掷后为 ${diceTotal(game)} 点。`);
    },
  },
  4: {
    when: (game) => ['roll', 'move'].includes(game.phase),
    choices: (game) => playerChoices(otherTravelers(game).filter((seat) =>
      game.players[seat].position !== currentPlayer(game).position)),
    apply: (game, seat) => {
      const player = currentPlayer(game);
      const other = game.players[seat];
      [player.position, other.position] = [other.position, player.position];
      game.skill.turn.swappedWith = seat;
    },
  },
  5: {
    when: (game) => offerType(game, 'buy'),
    apply: (game) => { game.result.cost = Math.max(0, game.result.cost - 80); },
  },
  6: {
    when: (game) => offerType(game, 'upgrade'),
    apply: (game) => { game.result.cost = Math.max(0, game.result.cost - 80); },
  },
  7: {
    choices: (game) => playerChoices(otherTravelers(game)),
    apply: (game, seat) => chargeSkillFees(game, [[seat, 100]]),
  },
  8: {
    when: (game) => game.phase === 'rent',
    apply: (game) => payRent(game, Math.min(120, Math.floor(game.result.amount / 2))),
  },
  9: {
    choices: (game) => playerChoices(otherTravelers(game).filter((seat) => holdingsCount(game, seat) > 0)),
    apply: (game, seat) => chargeSkillFees(game, [[seat, Math.min(150, 30 * holdingsCount(game, seat))]]),
  },
  10: {
    when: (game) => game.phase === 'done' && game.skill.turn.rent?.paid > 0 &&
      isPlaying(game, game.skill.turn.rent.owner),
    apply: (game) => {
      const { owner, paid } = game.skill.turn.rent;
      chargeSkillFees(game, [[owner, Math.min(120, paid)]]);
    },
  },
  11: {
    choices: (game) => playerChoices(otherTravelers(game).filter((seat) => sameRing(game, seat))),
    apply: (game, seat) => chargeSkillFees(game, [[seat, 130]]),
  },
  12: {
    when: (game) => game.phase === 'quiz',
    apply: (game, _, rng) => {
      const question = questions[game.result.question];
      const wrong = question.answers.flatMap((_, index) => index === question.correct ? [] : [index]);
      game.result.hiddenOption = wrong[Math.floor(rng() * wrong.length)];
      game.result.extra = 60;
    },
  },
  13: {
    when: (game) => {
      const { mission, cash } = currentPlayer(game);
      return cash >= 100 && mission?.visited.length === 2 && !mission.completed;
    },
    apply: (game) => {
      const player = currentPlayer(game);
      player.cash -= 100;
      const missing = missionCards[player.mission.card].stops.find((position) => !player.mission.visited.includes(position));
      stampMission(game, missing);
    },
  },
  14: {
    choices: (game) => playerChoices(otherTravelers(game)),
    apply: (game, seat) => { game.skill.surcharge = { from: game.current, to: seat }; },
  },
  15: { apply: (game) => chargeOthers(game, 45) },
  16: {
    when: (game) => ['offer', 'done'].includes(game.phase),
    choices: (game) => ({ type: 'city', options: nearbyLots(game) }),
    apply: (game, position) => { game.skill.reservation = { seat: game.current, position }; },
  },
  17: {
    when: (game) => Boolean(game.skill.turn.market),
    apply: (game) => chargeOthers(game, 75),
  },
  18: {
    when: (game) => movementFinished(game) && game.skill.turn.path.length > 0,
    apply: (game) => chargeOthers(game, (seat) => game.skill.turn.path.includes(game.players[seat].position) ? 80 : 35),
  },
  19: {
    when: (game) => currentPlayer(game).cash < 500,
    apply: (game) => chargeOthers(game, (seat) => game.players[seat].cash >= 1000 ? 75 : 30),
  },
  20: {
    when: (game) => Boolean(game.skill.turn.switched),
    apply: (game) => chargeOthers(game, (seat) => sameRing(game, seat) ? 70 : 35),
  },
};

function skillControls(game, seat, id) {
  if (!game.skill || game.current !== seat || !usePhase(game) || game.skill.turn.used ||
      !game.players[seat].hand.includes(id)) return null;
  const rule = skillRules[id];
  if (!rule || (rule.when && !rule.when(game))) return null;
  const choices = rule.choices?.(game);
  return choices ? (choices.options.length ? choices : null) : {};
}

function useSkill(game, seat, id, value, rng) {
  const controls = skillControls(game, seat, id);
  if (!controls || (controls.options && !controls.options.includes(value))) return false;
  const hand = game.players[seat].hand;
  hand.splice(hand.indexOf(id), 1);
  game.skill.spent.push(id);
  game.skill.turn.used = true;
  const target = controls.type === 'player' ? game.players[value].name
    : (controls.type === 'city' ? boardFor(game).tiles[value].name : '');
  record(game, `${game.players[seat].name} 使用「${skillCards[id].name}」${target ? `，选中 ${target}` : ''}。`);
  skillRules[id].apply(game, value, rng);
  return true;
}
