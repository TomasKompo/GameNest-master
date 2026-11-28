// games/uno.js
// UNO — 2-6 players. Official matching rules plus the house rules of this table:
//   * jump-in — an identical card may be played out of turn, as long as the
//     player whose turn it is has not played yet
//   * pairs — two identical cards may be played at once, each effect counts
//   * zero rule — playing a 0 passes every hand to the next player
//   * seven rule — playing a 7 swaps hands with any chosen opponent
//   * unlimited draw pile — the pile is refilled instead of running dry
//   * full ranking — after the first player finishes the others play on until
//     places 1..N are decided
// +2/+4 never stack on one card and +4 is never challenged: the next player
// simply draws.

const COLORS = ['red', 'blue', 'green', 'yellow'];

exports.name = 'uno';
exports.maxPlayers = 6;
exports.minPlayers = 2;

const DEFAULT_CALL_SECONDS = 8;
const MAX_PAIR = 2;

function createDeck() {
  const deck = [];
  for (const c of COLORS) {
    deck.push({ color: c, value: '0', id: c + '-0' });
    for (let i = 1; i <= 9; i++) {
      deck.push({ color: c, value: String(i), id: c + '-' + i + '-a' });
      deck.push({ color: c, value: String(i), id: c + '-' + i + '-b' });
    }
    deck.push({ color: c, value: 'skip', id: c + '-skip-a' });
    deck.push({ color: c, value: 'skip', id: c + '-skip-b' });
    deck.push({ color: c, value: 'reverse', id: c + '-reverse-a' });
    deck.push({ color: c, value: 'reverse', id: c + '-reverse-b' });
    deck.push({ color: c, value: '+2', id: c + '-+2-a' });
    deck.push({ color: c, value: '+2', id: c + '-+2-b' });
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ color: 'wild', value: 'wild', id: 'wild-' + i });
    deck.push({ color: 'wild', value: '+4', id: '+4-' + i });
  }
  return deck;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function optionsOf(state) {
  const o = (state && state._options) || {};
  return {
    zeroRule: o.unoZero !== false,
    sevenRule: o.unoSeven !== false,
    jumpIn: o.unoJumpIn !== false,
    pairs: o.unoPairs !== false,
    callSeconds: typeof o.unoCallSeconds === 'number' ? o.unoCallSeconds : DEFAULT_CALL_SECONDS,
  };
}

exports.createState = () => ({
  deck: [],
  discard: [],
  hands: [],
  currentColor: null,
  currentPlayer: 0,
  direction: 1,
  winner: null,
  // Seats in the order they emptied their hands; the first entry is the winner.
  finished: [],
  // Per-player: true once that player has safely called UNO for a one-card hand.
  unoCalled: [],
  // Open race: everybody sees a big UNO button until somebody clicks it.
  // { target, until } — target is the player holding one card.
  unoWindow: null,
  // Result of the last race, for the toast: { target, caller, safe, reason, at }.
  unoResult: null,
  // Set when the current player drew a playable card and may play it now.
  pendingDraw: null,
  lastAction: null,
  // Spectators: seats that already emptied their hands may ask to see a hand
  // that is still in play. Entries are { from, to, approved } and the open hand
  // is only sent to the watcher once the owner approved it.
  spectate: [],
  // Last accept/refuse/stop, for the client toast (also marks a new request).
  spectateResult: null,
});

function initGame(state, playerCount) {
  const deck = createDeck();
  shuffle(deck);
  state.hands = [];
  for (let i = 0; i < playerCount; i++) {
    state.hands[i] = deck.splice(0, 7);
  }
  // The first discard must be a plain number card, otherwise its effect would
  // fire before anybody has had a turn.
  let firstIdx = deck.findIndex((c) => c.color !== 'wild' && /^[0-9]$/.test(c.value));
  if (firstIdx === -1) firstIdx = 0;
  state.discard = [deck.splice(firstIdx, 1)[0]];
  state.deck = deck;
  state.currentColor = state.discard[0].color;
  state.currentPlayer = 0;
  state.direction = 1;
  state.winner = null;
  state.finished = [];
  state.unoCalled = Array(playerCount).fill(true);
  state.unoWindow = null;
  state.unoResult = null;
  state.pendingDraw = null;
  state.lastAction = null;
  state.spectate = [];
  state.spectateResult = null;
  state._deckGen = 0;
}
exports.initGame = initGame;

// ---- turn order -----------------------------------------------------------

function finishedOf(state) {
  if (!Array.isArray(state.finished)) state.finished = [];
  return state.finished;
}

function isFinished(state, playerIndex) {
  return finishedOf(state).indexOf(playerIndex) !== -1;
}

// Seats that are still holding cards and therefore still get turns.
function activeSeats(state) {
  const seats = [];
  for (let i = 0; i < state.hands.length; i++) {
    if (!isFinished(state, i)) seats.push(i);
  }
  return seats;
}

function activeCount(state) {
  return state.hands.length - finishedOf(state).length;
}

function nextSeat(state, from) {
  const n = state.hands.length;
  if (n <= 1) return from;
  let idx = from;
  for (let step = 0; step < n; step++) {
    idx = ((idx + state.direction) % n + n) % n;
    if (!isFinished(state, idx)) return idx;
  }
  return from;
}

function nextIndex(state) {
  return nextSeat(state, state.currentPlayer);
}

function advance(state, steps) {
  const count = steps === undefined ? 1 : steps;
  for (let i = 0; i < count; i++) {
    state.currentPlayer = nextSeat(state, state.currentPlayer);
  }
}

function canPlay(card, state) {
  if (!card) return false;
  if (card.color === 'wild') return true;
  if (card.color === state.currentColor) return true;
  const top = state.discard[0];
  return !!top && card.value === top.value;
}

function handHasColor(hand, color) {
  return (hand || []).some((c) => c.color === color);
}

// A playable card that also respects the official +4 restriction.
function isLegalPlay(card, state, hand) {
  if (!canPlay(card, state)) return false;
  if (card.value === '+4' && handHasColor(hand, state.currentColor)) return false;
  return true;
}

// ---- draw pile ------------------------------------------------------------

// The draw pile of this table is unlimited: the discard pile is shuffled back
// under its top card, and when even that is empty a fresh deck is added.
function refillDeck(state) {
  state._deckGen = (state._deckGen || 0) + 1;
  const fresh = createDeck();
  for (const card of fresh) card.id = card.id + '-r' + state._deckGen;
  shuffle(fresh);
  state.deck = fresh;
}

function drawCards(hand, count, state) {
  let drawn = 0;
  for (let i = 0; i < count; i++) {
    if (!state.deck.length) {
      if (state.discard.length > 1) {
        // Keep the face-up top card, reshuffle everything underneath it.
        const top = state.discard.shift();
        state.deck = state.discard;
        shuffle(state.deck);
        state.discard = [top];
      } else {
        refillDeck(state);
      }
    }
    if (!state.deck.length) break;
    hand.push(state.deck.pop());
    drawn++;
  }
  return drawn;
}

// ---- hand effects ---------------------------------------------------------

function rotateHands(state) {
  const seats = activeSeats(state);
  const n = seats.length;
  if (n < 2) return;
  const dir = state.direction;
  const next = new Array(n);
  for (let i = 0; i < n; i++) {
    const from = ((i - dir) % n + n) % n;
    next[i] = state.hands[seats[from]];
  }
  for (let i = 0; i < n; i++) state.hands[seats[i]] = next[i];
}

function swapHands(state, a, b) {
  const tmp = state.hands[a];
  state.hands[a] = state.hands[b];
  state.hands[b] = tmp;
}

function finishSeat(state, playerIndex) {
  const finished = finishedOf(state);
  if (finished.indexOf(playerIndex) === -1) finished.push(playerIndex);
  state.unoCalled[playerIndex] = true;
  if (state.unoWindow && state.unoWindow.target === playerIndex) state.unoWindow = null;
  // Nobody can watch a hand that just went down.
  const list = spectateList(state);
  if (list.some((e) => e.to === playerIndex)) {
    state.spectate = list.filter((e) => e.to !== playerIndex);
  }
}

// The game ends once only the last player still has cards: every place 1..N is
// then known. `winner` stays null while the others keep playing.
function checkGameOver(state) {
  if (activeCount(state) > 1) return false;
  const finished = finishedOf(state);
  state.winner = finished.length ? finished[0] : null;
  state.pendingDraw = null;
  state.unoWindow = null;
  return true;
}

// ---- spectator hands ------------------------------------------------------

// Finished players are spectators: they may ask an active player to show their
// hand. The owner has to agree and may stop the sharing again at any time.
function spectateList(state) {
  if (!Array.isArray(state.spectate)) state.spectate = [];
  return state.spectate;
}

function findWatch(state, from) {
  return spectateList(state).find((e) => e.from === from) || null;
}

// The seat whose approved hand this player may see, or null.
function watchedSeat(state, playerIndex) {
  const entry = findWatch(state, playerIndex);
  if (!entry || !entry.approved) return null;
  if (isFinished(state, entry.to)) return null;
  if (state.winner !== null && state.winner !== undefined) return null;
  return entry.to;
}

exports.autoApproveBotSpectators = function (state, isBot) {
  let changed = false;
  for (const entry of spectateList(state)) {
    if (!entry.approved && isBot(entry.to)) {
      entry.approved = true;
      changed = true;
    }
  }
  return changed;
};

function dropWatch(state, entry, action) {
  const list = spectateList(state);
  const at = list.indexOf(entry);
  if (at !== -1) list.splice(at, 1);
  state.spectateResult = { from: entry.from, to: entry.to, action: action, at: Date.now() };
}

// Returns true when the move was a spectator action (handled or ignored).
function handleSpectate(state, move, playerIndex) {
  if (move.spectateAsk !== undefined && move.spectateAsk !== null) {
    if (!isFinished(state, playerIndex)) return true;
    if (state.winner !== null && state.winner !== undefined) return true;
    const target = Number(move.spectateAsk);
    if (!Number.isInteger(target) || target < 0 || target >= state.hands.length) return true;
    if (target === playerIndex || isFinished(state, target)) return true;
    const list = spectateList(state);
    const previous = findWatch(state, playerIndex);
    if (previous) list.splice(list.indexOf(previous), 1);
    list.push({ from: playerIndex, to: target, approved: false });
    state.spectateResult = { from: playerIndex, to: target, action: 'asked', at: Date.now() };
    return true;
  }

  if (move.spectateLeave) {
    const entry = findWatch(state, playerIndex);
    if (entry) dropWatch(state, entry, 'left');
    return true;
  }

  const isGrant = move.spectateGrant !== undefined && move.spectateGrant !== null;
  const isDeny = move.spectateDeny !== undefined && move.spectateDeny !== null;
  const isStop = move.spectateStop !== undefined && move.spectateStop !== null;
  if (!isGrant && !isDeny && !isStop) return false;

  const from = Number(isGrant ? move.spectateGrant : isDeny ? move.spectateDeny : move.spectateStop);
  const entry = findWatch(state, from);
  // Only the owner of the hand can accept, refuse or stop a watcher.
  if (!entry || entry.to !== playerIndex || isFinished(state, playerIndex)) return true;
  if (isGrant) {
    if (!entry.approved) {
      entry.approved = true;
      state.spectateResult = { from: entry.from, to: entry.to, action: 'granted', at: Date.now() };
    }
    return true;
  }
  dropWatch(state, entry, isDeny ? 'denied' : 'stopped');
  return true;
}

// ---- UNO shout race -------------------------------------------------------

function closeUnoWindow(state, result) {
  const target = state.unoWindow ? state.unoWindow.target : null;
  state.unoWindow = null;
  state.unoResult = Object.assign({ target: target, at: Date.now() }, result || {});
}

// Opens the race for the first player holding exactly one card. `preferred`
// goes first so the player who just played is the one asked to shout. `only`
// restricts the candidates to the seats whose hands actually changed.
function openUnoWindow(state, preferred, only) {
  const order = [];
  if (preferred !== undefined && preferred !== null) order.push(preferred);
  if (only) {
    for (const i of only) if (order.indexOf(i) === -1) order.push(i);
  } else {
    for (let i = 0; i < state.hands.length; i++) if (order.indexOf(i) === -1) order.push(i);
  }
  for (const i of order) {
    if (isFinished(state, i)) continue;
    if ((state.hands[i] || []).length === 1) {
      state.unoCalled[i] = false;
      state.unoWindow = {
        target: i,
        until: Date.now() + optionsOf(state).callSeconds * 1000,
      };
      return true;
    }
  }
  return false;
}

// After one race resolves, another player may still be sitting on one card
// (possible after a 0 or 7 swap). Give them their own shout window.
function openNextUnoRace(state) {
  if (state.winner !== null && state.winner !== undefined) return false;
  for (let i = 0; i < state.hands.length; i++) {
    if (isFinished(state, i)) continue;
    if ((state.hands[i] || []).length === 1 && !state.unoCalled[i]) {
      state.unoWindow = {
        target: i,
        until: Date.now() + optionsOf(state).callSeconds * 1000,
      };
      return true;
    }
  }
  return false;
}

// Called by the room timer when nobody clicked the UNO button in time.
exports.resolveUnoTimeout = function(state) {
  const win = state.unoWindow;
  if (!win) return false;
  if (Date.now() < win.until) return false;
  drawCards(state.hands[win.target], 2, state);
  state.unoCalled[win.target] = false;
  closeUnoWindow(state, { caller: null, safe: false, reason: 'timeout' });
  openNextUnoRace(state);
  return true;
};

// ---- move helpers ---------------------------------------------------------

function requestedCards(move) {
  if (Array.isArray(move.cardIds) && move.cardIds.length) return move.cardIds.slice(0, MAX_PAIR);
  if (move.cardId) return [move.cardId];
  return [];
}

function sameCard(a, b) {
  return !!a && !!b && a.color === b.color && a.value === b.value;
}

// Jump-in: an identical card on the discard pile may be played out of turn.
function canJumpIn(state, playerIndex, ids, opts) {
  if (!opts.jumpIn) return false;
  if (isFinished(state, playerIndex)) return false;
  if (!ids.length || ids.length > MAX_PAIR) return false;
  if (ids.length > 1 && !opts.pairs) return false;
  const top = state.discard[0];
  if (!top || top.color === 'wild') return false;
  const hand = state.hands[playerIndex] || [];
  const cards = ids.map((id) => hand.find((c) => c.id === id));
  if (cards.some((c) => !c || c.color === 'wild')) return false;
  if (cards.some((c) => c.color !== top.color || c.value !== top.value)) return false;
  if (cards.length > 1 && !sameCard(cards[0], cards[1])) return false;
  return true;
}

function validateSwapTargets(state, playerIndex, count, move) {
  const raw = Array.isArray(move.swapTargets)
    ? move.swapTargets
    : (move.swapTarget === undefined || move.swapTarget === null ? [] : [move.swapTarget]);
  if (raw.length > count) return null;
  const targets = [];
  for (const value of raw) {
    const tgt = Number(value);
    if (!Number.isInteger(tgt) || tgt < 0 || tgt >= state.hands.length) return null;
    if (tgt === playerIndex || isFinished(state, tgt)) return null;
    targets.push(tgt);
  }
  return targets;
}

// ---- moves ----------------------------------------------------------------

exports.handleMove = (data, state, playerIndex) => {
  if (state.winner !== null && state.winner !== undefined) return 'g_game_over';

  // A room can reach a move before initGame ran (solo/AI start paths).
  if (!state.hands.length) {
    initGame(state, state._playerCount || 2);
  }

  const move = data || {};

  // Spectator hands are a side channel: they never touch the turn.
  if (handleSpectate(state, move, playerIndex)) return null;

  // A finished seat never gets the turn back (a disconnected-turn skip can
  // still point the cursor at it).
  if (isFinished(state, state.currentPlayer)) advance(state, 1);

  // ---- UNO race -----------------------------------------------------------
  // Any seat may click. First click wins: the target is safe if they were
  // first, otherwise they take the two-card penalty.
  if (move.unoCall) {
    const win = state.unoWindow;
    if (!win) return null; // late click after the race resolved
    if (Date.now() > win.until) {
      exports.resolveUnoTimeout(state);
      return null;
    }
    if (playerIndex === win.target) {
      state.unoCalled[win.target] = true;
      closeUnoWindow(state, { caller: playerIndex, safe: true, reason: 'self' });
    } else {
      drawCards(state.hands[win.target], 2, state);
      state.unoCalled[win.target] = false;
      closeUnoWindow(state, { caller: playerIndex, safe: false, reason: 'caught' });
    }
    openNextUnoRace(state);
    return null;
  }

  const opts = optionsOf(state);
  const ids = requestedCards(move);
  const jumpingIn = ids.length > 0 && playerIndex !== state.currentPlayer;

  if (jumpingIn && !canJumpIn(state, playerIndex, ids, opts)) {
    // Not a valid jump-in: the click changes nothing (and does not cost the
    // one-card player their shout window).
    return 'g_not_your_turn';
  }

  // Any other move while the race is open means the next player already began
  // their turn — the chance to call UNO has passed.
  if (!jumpingIn && state.unoWindow) {
    const target = state.unoWindow.target;
    drawCards(state.hands[target], 2, state);
    state.unoCalled[target] = false;
    closeUnoWindow(state, { caller: null, safe: false, reason: 'passed' });
  }

  if (!jumpingIn && playerIndex !== state.currentPlayer) return 'g_not_your_turn';
  if (isFinished(state, playerIndex)) return 'g_not_your_turn';
  const hand = state.hands[playerIndex];
  if (!hand) return 'g_not_your_turn';

  // ---- End the turn after drawing a playable card -------------------------
  if (move.endTurn) {
    if (!state.pendingDraw || state.pendingDraw.player !== playerIndex) return 'uno_nothing_to_end';
    state.pendingDraw = null;
    advance(state, 1);
    return null;
  }

  // ---- Draw ---------------------------------------------------------------
  if (!ids.length) {
    if (state.pendingDraw && state.pendingDraw.player === playerIndex) return 'uno_must_play_or_end';
    // Drawing is always allowed on your turn, even with a playable card in hand.
    const before = hand.length;
    drawCards(hand, 1, state);
    if (hand.length === before) {
      // Nothing left anywhere: the turn just ends.
      advance(state, 1);
      return null;
    }
    const drawn = hand[hand.length - 1];
    state.lastAction = { type: 'draw', player: playerIndex };
    if (canPlay(drawn, state)) {
      // Official rule: you may play the card you just drew, or keep it.
      state.pendingDraw = { player: playerIndex, cardId: drawn.id };
      return null;
    }
    state.pendingDraw = null;
    advance(state, 1);
    return null;
  }

  // ---- Play one card or a pair of identical cards -------------------------
  const cards = [];
  const seen = new Set();
  for (const id of ids) {
    const card = hand.find((c) => c.id === id);
    if (!card || seen.has(id)) return 'uno_card_not_in_hand';
    seen.add(id);
    cards.push(card);
  }
  if (cards.length > 1) {
    if (!opts.pairs) return 'uno_cannot_play_card';
    if (cards.length > 2) return 'uno_cannot_play_card';
    if (!sameCard(cards[0], cards[1])) return 'uno_only_identical';
  }

  if (state.pendingDraw && state.pendingDraw.player === playerIndex) {
    if (cards.length > 1 || state.pendingDraw.cardId !== cards[0].id) {
      return 'uno_play_drawn_only';
    }
  }

  const card = cards[0];
  if (!canPlay(card, state)) return 'uno_cannot_play_card';
  // Official +4 rule: it may only be played with no card of the current color.
  if (card.value === '+4' && handHasColor(hand, state.currentColor)) {
    return 'uno_wild4_not_allowed';
  }
  if (card.color === 'wild' && COLORS.indexOf(move.chosenColor) === -1) {
    return 'uno_choose_color_required';
  }

  // Rule 7: validate the chosen swap partner(s) before touching the hand.
  let swapTargets = [];
  if (card.value === '7' && opts.sevenRule) {
    const validated = validateSwapTargets(state, playerIndex, cards.length, move);
    if (validated === null) return 'uno_bad_swap_target';
    swapTargets = validated;
  }

  for (const played of cards) hand.splice(hand.indexOf(played), 1);
  state.pendingDraw = null;
  if (jumpingIn) state.currentPlayer = playerIndex;
  for (const played of cards) state.discard.unshift(played);
  state.currentColor = card.color === 'wild' ? move.chosenColor : card.color;

  const n = cards.length;
  const emptiedHand = hand.length === 0;
  let handsSwapped = false;
  let unoCandidates = null; // null = every seat (a 0 rotates all hands)

  switch (card.value) {
    case 'skip':
      // One skip passes the next player; a pair of skips passes two.
      advance(state, 1 + n);
      break;
    case 'reverse':
      for (let i = 0; i < n; i++) {
        if (activeCount(state) === 2) {
          advance(state, 2); // two players: reverse works like skip
        } else {
          state.direction *= -1;
          advance(state, 1);
        }
      }
      break;
    case '+2':
    case '+4': {
      // A pair draws twice as much, but the victim still misses one turn.
      const victim = nextIndex(state);
      drawCards(state.hands[victim], (card.value === '+2' ? 2 : 4) * n, state);
      advance(state, 2);
      break;
    }
    case '0':
      // The winning card ends the turn: a hand swap after it would be
      // pointless (and would show the winner holding someone else's cards).
      if (opts.zeroRule && !emptiedHand) {
        rotateHands(state);
        handsSwapped = true;
        unoCandidates = null;
      }
      advance(state, 1);
      break;
    case '7':
      if (opts.sevenRule && swapTargets.length && !emptiedHand) {
        for (const tgt of swapTargets) swapHands(state, playerIndex, tgt);
        handsSwapped = true;
        unoCandidates = [playerIndex].concat(swapTargets);
      }
      advance(state, 1);
      break;
    default:
      advance(state, 1);
      break;
  }

  state.lastAction = {
    type: 'play',
    player: playerIndex,
    card: { color: card.color, value: card.value },
    target: swapTargets.length ? swapTargets[0] : null,
    targets: swapTargets.slice(),
    cards: n,
    jumpIn: jumpingIn,
  };

  if (emptiedHand) {
    finishSeat(state, playerIndex);
    if (checkGameOver(state)) return null;
    // The others play on for the remaining places. A fresh one-card hand from
    // a 0 could still need its shout.
    if (!state.unoWindow) openNextUnoRace(state);
    return null;
  }

  // Fresh one-card hands created by a 0/7 swap have not been announced yet.
  if (handsSwapped) {
    const seats = unoCandidates || Array.from({ length: state.hands.length }, (_, i) => i);
    for (const i of seats) {
      if (!isFinished(state, i) && (state.hands[i] || []).length === 1) state.unoCalled[i] = false;
    }
    if (!state.unoWindow) openUnoWindow(state, playerIndex, unoCandidates || undefined);
  } else if (state.hands[playerIndex].length === 1) {
    if (!state.unoWindow) openUnoWindow(state, playerIndex, [playerIndex]);
    else state.unoCalled[playerIndex] = false;
  }

  return null;
};

// Server hook: seats that already emptied their hands are out of the rotation.
exports.isSeatOut = function(state, playerIndex) {
  return isFinished(state, playerIndex);
};

// ---- live terminal log -----------------------------------------------------
// Called by server.js after every accepted move. Returns a short Czech line
// ("zahraje červená 7 · další bere 2") that lands in the server terminal.
const COLOR_LABELS = { red: 'červená', blue: 'modrá', green: 'zelená', yellow: 'žlutá' };

function cardLabel(card) {
  if (!card) return '? karta';
  if (card.color === 'wild') return card.value === '+4' ? 'divoká +4' : 'divoká';
  const color = COLOR_LABELS[card.color] || card.color;
  const value = card.value === 'skip' ? 'stop' : card.value === 'reverse' ? 'otočení' : card.value;
  return color + ' ' + value;
}

exports.logMove = function (state, move, playerIndex, ctx) {
  const nameOf = (i) => (ctx && typeof ctx.name === 'function') ? ctx.name(i) : ('Hráč ' + (i + 1));
  const hand = (state.hands && state.hands[playerIndex]) || [];

  if (move && move.unoCall) {
    const res = state.unoResult;
    if (!res || !res.at) return 'klikne UNO (už rozhodnuto)';
    if (res.safe) return 'zakřičí UNO včas · ' + hand.length + ' v ruce';
    if (res.reason === 'caught') {
      return 'zakřičí UNO dřív než ' + nameOf(res.target) + ' → ' + nameOf(res.target) + ' bere 2';
    }
    return 'klikne UNO, ale pozdě';
  }

  if (move && move.endTurn) return 'nechá si líznutou kartu · ' + hand.length + ' v ruce';

  const act = state.lastAction;
  if (act && act.type === 'draw' && act.player === playerIndex) {
    const pending = state.pendingDraw && state.pendingDraw.player === playerIndex;
    return 'líže 1 kartu' + (pending ? ' (hratelná)' : '') + ' · ' + hand.length + ' v ruce';
  }

  if (act && act.type === 'play' && act.player === playerIndex) {
    const card = act.card || {};
    let text = (act.jumpIn ? 'přiskočí stejnou kartou: ' : 'zahraje ') + cardLabel(card);
    if (act.cards > 1) text += ' ×' + act.cards;
    if (card.color === 'wild') text += ' → ' + (COLOR_LABELS[state.currentColor] || state.currentColor);
    switch (card.value) {
      case 'skip': text += act.cards > 1 ? ' · stojí dva hráči' : ' · další stojí'; break;
      case 'reverse': text += state.hands.length === 2 ? ' · ve dvou jako stop' : ' · směr se otočil'; break;
      case '+2': text += ' · další bere ' + (2 * (act.cards || 1)); break;
      case '+4': text += ' · další bere ' + (4 * (act.cards || 1)); break;
      case '0': if (optionsOf(state).zeroRule) text += ' · nula, výměna všech rukou'; break;
      case '7': if (act.targets && act.targets.length) {
        text += ' · výměna rukou s ' + act.targets.map(nameOf).join(' a ');
      } break;
      default: break;
    }
    if (state.winner === playerIndex) return text + ' · poslední karta, výhra';
    if (isFinished(state, playerIndex)) {
      const place = finishedOf(state).indexOf(playerIndex) + 1;
      return text + ' · hotovo, ' + place + '. místo';
    }
    return text + ' · ' + hand.length + ' v ruce';
  }
  return null;
};

// Hide other players' cards, the draw pile order, and the card a different
// player just drew.
const { maskView } = require('./lib/hidden');
exports.playerView = function(state, playerIndex) {
  const view = maskView(state, playerIndex, { piles: ['deck'] });
  if (view === state) return state; // finished game: everything is public
  if (view.pendingDraw && view.pendingDraw.player !== playerIndex) view.pendingDraw = null;
  // A spectator only sees the hand the owner agreed to show.
  const seat = watchedSeat(state, playerIndex);
  if (seat !== null && Array.isArray(state.hands[seat])) {
    view.spectatorHand = { seat: seat, cards: state.hands[seat].slice() };
  }
  return view;
};
