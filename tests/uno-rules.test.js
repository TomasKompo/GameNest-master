const test = require('node:test');
const assert = require('node:assert/strict');

const uno = require('../games/uno');
const unoBot = require('../bots/uno');

function card(color, value, id) {
  return { color, value, id: id || (color + '-' + value) };
}

function setup(hands, opts) {
  const s = uno.createState();
  s._options = opts || {};
  s.hands = hands;
  s.deck = [];
  s.discard = [card('red', '5', 'top-red-5')];
  s.currentColor = 'red';
  s.currentPlayer = 0;
  s.direction = 1;
  s.winner = null;
  s.unoCalled = hands.map(() => true);
  s.unoWindow = null;
  s.unoResult = null;
  s.pendingDraw = null;
  return s;
}

test('uno: +2 makes the next player draw two and skips them (no stacking)', () => {
  const s = setup([
    [card('red', '+2', 'red-plus2'), card('green', '1', 'green-1')],
    [card('blue', '1', 'blue-1')],
    [card('yellow', '1', 'yellow-1')],
  ]);
  s.deck = [card('green', '2', 'g2'), card('green', '3', 'g3')];

  assert.equal(uno.handleMove({ cardId: 'red-plus2' }, s, 0), null);
  assert.equal(s.hands[1].length, 3, 'victim draws exactly two cards');
  assert.equal(s.currentPlayer, 2, 'victim is skipped');
  assert.equal(s.drawStack, undefined, 'no stacking counter exists');
});

test('uno: +4 is illegal while holding the current color and skips the victim', () => {
  const illegal = setup([
    [card('red', '7', 'red-7'), card('wild', '+4', '+4-0')],
    [card('blue', '2', 'blue-2')],
  ]);
  assert.equal(uno.handleMove({ cardId: '+4-0', chosenColor: 'blue' }, illegal, 0), 'uno_wild4_not_allowed');

  const s = setup([
    [card('green', '7', 'green-7'), card('wild', '+4', '+4-1')],
    [card('blue', '2', 'blue-2')],
    [card('yellow', '2', 'yellow-2')],
  ]);
  s.deck = [card('red', '1', 'r1'), card('red', '2', 'r2'), card('red', '3', 'r3'), card('red', '4', 'r4')];
  assert.equal(uno.handleMove({ cardId: '+4-1', chosenColor: 'blue' }, s, 0), null);
  assert.equal(s.hands[1].length, 5, '+4 draws four');
  assert.equal(s.currentColor, 'blue');
  assert.equal(s.currentPlayer, 2, 'victim is skipped');
});

test('uno: drawing is allowed even while a legal card is in hand', () => {
  const s = setup([
    [card('red', '7', 'red-7')],
    [card('blue', '3', 'blue-3')],
  ]);
  s.deck = [card('green', '2', 'green-2')];
  assert.equal(uno.handleMove({}, s, 0), null);
  assert.equal(s.hands[0].length, 2, 'the player drew a card');
  assert.equal(s.currentPlayer, 1, 'the unplayable draw ends the turn');
});

test('uno: a drawn playable card may be played immediately or kept', () => {
  const s = setup([
    [card('green', '7', 'green-7')],
    [card('blue', '3', 'blue-3')],
  ]);
  s.deck = [card('red', '9', 'red-9')];

  assert.equal(uno.handleMove({}, s, 0), null);
  assert.equal(s.currentPlayer, 0, 'turn stays open after a playable draw');
  assert.deepEqual(s.pendingDraw, { player: 0, cardId: 'red-9' });

  assert.equal(uno.handleMove({ cardId: 'green-7' }, s, 0), 'uno_play_drawn_only');
  assert.equal(uno.handleMove({ cardId: 'red-9' }, s, 0), null);
  assert.equal(s.currentPlayer, 1);
});

test('uno: drawing stays legal with a +4 in hand, and the +4 restriction only applies to playing it', () => {
  const s = setup([
    [card('red', '7', 'red-7'), card('wild', '+4', '+4-3')],
    [card('blue', '3', 'blue-3')],
  ]);
  s.deck = [card('green', '2', 'green-2')];
  assert.equal(uno.handleMove({}, s, 0), null);
  assert.equal(s.hands[0].length, 3, 'the player drew a card');
  assert.equal(uno.handleMove({ cardId: '+4-3', chosenColor: 'blue' }, s, 0), 'g_not_your_turn');

  const onlyWild = setup([
    [card('wild', '+4', '+4-4')],
    [card('blue', '3', 'blue-3')],
  ]);
  onlyWild.deck = [card('green', '2', 'green-2')];
  assert.equal(uno.handleMove({}, onlyWild, 0), null);
  assert.equal(onlyWild.hands[0].length, 2);
  assert.equal(onlyWild.currentPlayer, 1);
});

test('uno: after a playable draw the player may end the turn instead', () => {
  const s = setup([
    [card('green', '7', 'green-7')],
    [card('blue', '3', 'blue-3')],
  ]);
  s.deck = [card('red', '9', 'red-9')];
  assert.equal(uno.handleMove({}, s, 0), null);
  assert.equal(uno.handleMove({ endTurn: true }, s, 0), null);
  assert.equal(s.currentPlayer, 1);
  assert.equal(s.pendingDraw, null);
});

test('uno: playing a 0 passes every hand on in the current direction', () => {
  const s = setup([
    [card('red', '0', 'red-0'), card('blue', '1', 'blue-1')],
    [card('green', '1', 'green-1'), card('green', '2', 'green-2')],
    [card('yellow', '3', 'yellow-3')],
  ]);

  assert.equal(uno.handleMove({ cardId: 'red-0' }, s, 0), null);
  assert.deepEqual(s.hands[1].map((c) => c.id), ['blue-1'], 'seat 1 got seat 0\'s remaining hand');
  assert.deepEqual(s.hands[2].map((c) => c.id), ['green-1', 'green-2'], 'seat 2 got seat 1\'s hand');
  assert.deepEqual(s.hands[0].map((c) => c.id), ['yellow-3'], 'seat 0 got seat 2\'s hand');
  assert.equal(s.currentPlayer, 1);
});

test('uno: a 7 swaps the whole hand with the chosen player', () => {
  const s = setup([
    [card('red', '7', 'red-7'), card('blue', '1', 'blue-1')],
    [card('green', '1', 'green-1'), card('green', '2', 'green-2'), card('green', '3', 'green-3')],
    [card('yellow', '3', 'yellow-3')],
  ], { unoSeven: true });

  assert.equal(uno.handleMove({ cardId: 'red-7', swapTarget: 1 }, s, 0), null);
  assert.equal(s.hands[0].length, 3, 'player 0 took the bigger hand');
  assert.deepEqual(s.hands[1].map((c) => c.id), ['blue-1']);
  // Seat 1 now holds one card, so the UNO race opens for them.
  assert.equal(s.unoWindow && s.unoWindow.target, 1);
  assert.equal(s.unoCalled[1], false);
  assert.equal(s.currentPlayer, 1);
});

test('uno: the 7 swap can be skipped and rejects an invalid target', () => {
  const hands = () => [
    [card('red', '7', 'red-7'), card('blue', '1', 'blue-1')],
    [card('green', '1', 'green-1'), card('green', '2', 'green-2')],
  ];
  const bad = setup(hands(), { unoSeven: true });
  assert.equal(uno.handleMove({ cardId: 'red-7', swapTarget: 0 }, bad, 0), 'uno_bad_swap_target');

  const skipped = setup(hands(), { unoSeven: true });
  assert.equal(uno.handleMove({ cardId: 'red-7' }, skipped, 0), null);
  assert.equal(skipped.hands[0].length, 1);
  assert.equal(skipped.hands[1].length, 2);
});

test('uno: with the seven rule off the swap target is ignored', () => {
  const s = setup([
    [card('red', '7', 'red-7'), card('blue', '1', 'blue-1')],
    [card('green', '1', 'green-1'), card('green', '2', 'green-2')],
  ], { unoSeven: false });

  assert.equal(uno.handleMove({ cardId: 'red-7', swapTarget: 1 }, s, 0), null);
  assert.equal(s.hands[0].length, 1);
  assert.equal(s.hands[1].length, 2);
});

test('uno: the target wins the shout race by clicking first', () => {
  const s = setup([
    [card('red', '9', 'red-9'), card('blue', '1', 'blue-1')],
    [card('green', '1', 'green-1')],
  ]);
  assert.equal(uno.handleMove({ cardId: 'red-9' }, s, 0), null);
  assert.equal(s.unoWindow.target, 0);

  assert.equal(uno.handleMove({ unoCall: true }, s, 0), null);
  assert.equal(s.unoWindow, null);
  assert.equal(s.unoResult.safe, true);
  assert.equal(s.hands[0].length, 1, 'no penalty for a timely call');
});

test('uno: an opponent who shouts first gives the target two penalty cards', () => {
  const s = setup([
    [card('red', '9', 'red-9'), card('blue', '1', 'blue-1')],
    [card('green', '1', 'green-1')],
  ]);
  s.deck = [card('yellow', '1', 'y1'), card('yellow', '2', 'y2')];
  assert.equal(uno.handleMove({ cardId: 'red-9' }, s, 0), null);

  assert.equal(uno.handleMove({ unoCall: true }, s, 1), null);
  assert.equal(s.unoWindow, null);
  assert.equal(s.unoResult.safe, false);
  assert.equal(s.unoResult.reason, 'caught');
  assert.equal(s.hands[0].length, 3, 'target draws two');
});

test('uno: forgetting to shout until the timer runs out also costs two cards', () => {
  const s = setup([
    [card('red', '9', 'red-9'), card('blue', '1', 'blue-1')],
    [card('green', '1', 'green-1')],
  ]);
  s.deck = [card('yellow', '1', 'y1'), card('yellow', '2', 'y2')];
  assert.equal(uno.handleMove({ cardId: 'red-9' }, s, 0), null);
  s.unoWindow.until = Date.now() - 1;

  assert.equal(uno.resolveUnoTimeout(s), true);
  assert.equal(s.unoWindow, null);
  assert.equal(s.unoResult.reason, 'timeout');
  assert.equal(s.hands[0].length, 3);
});

test('uno: a winning +4 still makes the next player draw four', () => {
  const s = setup([
    [card('wild', '+4', '+4-9')],
    [card('blue', '2', 'blue-2')],
  ]);
  s.deck = [card('red', '1', 'r1'), card('red', '2', 'r2'), card('red', '3', 'r3'), card('red', '4', 'r4')];

  assert.equal(uno.handleMove({ cardId: '+4-9', chosenColor: 'blue' }, s, 0), null);
  assert.equal(s.winner, 0);
  assert.equal(s.hands[1].length, 5);
});

test('uno: a winning 0 ends the round without rotating the hands', () => {
  const s = setup([
    [card('red', '0', 'red-0')],
    [card('blue', '3', 'blue-3'), card('blue', '4', 'blue-4')],
  ]);
  assert.equal(uno.handleMove({ cardId: 'red-0' }, s, 0), null);
  assert.equal(s.winner, 0);
  assert.equal(s.hands[0].length, 0, 'the winner keeps an empty hand');
  assert.equal(s.hands[1].length, 2, 'the other hand is not passed around after the win');
});

test('uno: a winning 7 ends the round without swapping hands', () => {
  const s = setup([
    [card('red', '7', 'red-7')],
    [card('blue', '3', 'blue-3'), card('blue', '4', 'blue-4')],
  ]);
  assert.equal(uno.handleMove({ cardId: 'red-7', swapTarget: 1 }, s, 0), null);
  assert.equal(s.winner, 0);
  assert.equal(s.hands[0].length, 0);
  assert.equal(s.hands[1].length, 2);
});

test('uno: bots can finish games with the new rules and shout race', () => {
  const originalRandom = Math.random;
  let randomState = 1;
  Math.random = () => {
    randomState = (Math.imul(1664525, randomState) + 1013904223) >>> 0;
    return randomState / 0x100000000;
  };
  try {
    for (const n of [2, 3, 4]) {
      for (let gameNo = 0; gameNo < 4; gameNo++) {
        const s = uno.createState();
        s._playerCount = n;
        s._options = {};
        uno.initGame(s, n);
        const bots = Array.from({ length: n }, (_, i) => unoBot.createBot(i));
        for (let step = 0; s.winner === null && step < 3000; step++) {
          const move = bots[s.currentPlayer].getMove(s);
          const err = uno.handleMove(move, s, s.currentPlayer);
          assert.equal(err, null, 'bot move rejected: ' + JSON.stringify(move) + ' -> ' + err);
        }
        assert.notEqual(s.winner, null, 'game should finish for ' + n + ' players');
      }
    }
  } finally {
    Math.random = originalRandom;
  }
});

test('uno: draw pile reshuffles the discard pile except its top card', () => {
  const s = setup([
    [card('green', '7', 'green-7')],
    [card('blue', '3', 'blue-3')],
  ]);
  s.deck = [];
  s.discard = [card('red', '5', 'top-red-5'), card('blue', '8', 'old-1'), card('yellow', '8', 'old-2')];

  assert.equal(uno.handleMove({}, s, 0), null);
  assert.equal(s.deck.length + s.hands[0].length, 3, 'reshuffled cards are still in play');
  assert.equal(s.discard[0].id, 'top-red-5', 'top card stays on the discard pile');
});

// ---- house rules of this table -------------------------------------------

test('uno: an identical card may be played out of turn (jump-in)', () => {
  const s = setup([
    [card('blue', '1', 'blue-1'), card('green', '2', 'green-2')],
    [card('red', '5', 'red-5-victim'), card('yellow', '3', 'yellow-3')],
    [card('green', '4', 'green-4')],
  ]);
  assert.equal(uno.handleMove({ cardId: 'red-5-victim' }, s, 1), null);
  assert.equal(s.currentPlayer, 2, 'play continues after the jumper');
  assert.equal(s.discard[0].id, 'red-5-victim');
  assert.equal(s.hands[1].length, 1);
});

test('uno: jump-in needs the exact card and can be switched off', () => {
  const hands = () => [
    [card('blue', '1', 'blue-1'), card('green', '2', 'green-2')],
    [card('red', '7', 'red-7'), card('yellow', '3', 'yellow-3')],
    [card('green', '4', 'green-4')],
  ];
  // Same colour but a different value is not a jump-in.
  assert.equal(uno.handleMove({ cardId: 'red-7' }, setup(hands()), 1), 'g_not_your_turn');

  const off = setup([
    [card('blue', '1', 'blue-1'), card('green', '2', 'green-2')],
    [card('red', '5', 'red-5-b'), card('yellow', '3', 'yellow-3')],
    [card('green', '4', 'green-4')],
  ], { unoJumpIn: false });
  assert.equal(uno.handleMove({ cardId: 'red-5-b' }, off, 1), 'g_not_your_turn');
  assert.equal(off.hands[1].length, 2);
});

test('uno: a jump-in with a pair drops both cards', () => {
  const s = setup([
    [card('blue', '1', 'blue-1'), card('green', '2', 'green-2')],
    [card('red', '5', 'red-5-a'), card('red', '5', 'red-5-b')],
    [card('green', '4', 'green-4')],
  ]);
  assert.equal(uno.handleMove({ cardIds: ['red-5-a', 'red-5-b'] }, s, 1), null);
  assert.equal(s.hands[1].length, 0);
  assert.deepEqual(s.finished, [1]);
  assert.equal(s.winner, null, 'two players are still playing');
});

test('uno: two identical cards may be played at once and both effects count', () => {
  const s = setup([
    [card('red', '+2', 'r2-a'), card('red', '+2', 'r2-b'), card('blue', '1', 'blue-1')],
    [card('blue', '2', 'blue-2')],
    [card('yellow', '2', 'yellow-2')],
  ]);
  s.deck = Array.from({ length: 8 }, (_, i) => card('green', String(i), 'g' + i));

  assert.equal(uno.handleMove({ cardIds: ['r2-a', 'r2-b'] }, s, 0), null);
  assert.equal(s.hands[1].length, 5, 'two +2 make the next player draw four');
  assert.equal(s.currentPlayer, 2, 'the victim is skipped once');
});

test('uno: a pair of skips makes two players miss', () => {
  const s = setup([
    [card('red', 'skip', 'rs-a'), card('red', 'skip', 'rs-b'), card('blue', '1', 'blue-1')],
    [card('blue', '2', 'blue-2')],
    [card('yellow', '2', 'yellow-2')],
    [card('green', '2', 'green-2')],
  ]);
  assert.equal(uno.handleMove({ cardIds: ['rs-a', 'rs-b'] }, s, 0), null);
  assert.equal(s.currentPlayer, 3);
});

test('uno: only identical cards form a pair', () => {
  const s = setup([
    [card('red', '5', 'red-5-a'), card('red', '6', 'red-6'), card('blue', '1', 'blue-1')],
    [card('blue', '2', 'blue-2')],
  ]);
  assert.equal(uno.handleMove({ cardIds: ['red-5-a', 'red-6'] }, s, 0), 'uno_only_identical');
  assert.equal(s.hands[0].length, 3);
});

test('uno: a pair of 7s swaps hands twice', () => {
  const s = setup([
    [card('red', '7', 'r7-a'), card('red', '7', 'r7-b'), card('blue', '9', 'blue-9')],
    [card('green', '1', 'g1')],
    [card('yellow', '1', 'y1'), card('yellow', '2', 'y2')],
    [card('blue', '4', 'b4')],
  ], { unoSeven: true });

  assert.equal(uno.handleMove({ cardIds: ['r7-a', 'r7-b'], swapTargets: [1, 2] }, s, 0), null);
  assert.deepEqual(s.hands[0].map((c) => c.id), ['y1', 'y2'], 'the second swap wins over the first');
  assert.deepEqual(s.hands[1].map((c) => c.id), ['blue-9']);
  assert.deepEqual(s.hands[2].map((c) => c.id), ['g1']);
});

test('uno: the table plays on until every place is decided', () => {
  const s = setup([
    [card('red', '6', 'red-6')],
    [card('red', '3', 'red-3')],
    [card('green', '4', 'green-4')],
  ]);
  assert.equal(uno.handleMove({ cardId: 'red-6' }, s, 0), null);
  assert.equal(s.winner, null, 'first place alone does not end the game');
  assert.deepEqual(s.finished, [0]);
  assert.equal(s.currentPlayer, 1);

  assert.equal(uno.handleMove({ cardId: 'red-3' }, s, 1), null);
  assert.deepEqual(s.finished, [0, 1]);
  assert.equal(s.winner, 0, 'the first player without cards wins the table');
});

test('uno: the draw pile is refilled instead of running dry', () => {
  const s = setup([
    [card('blue', '3', 'blue-3')],
    [card('green', '4', 'green-4')],
  ]);
  s.deck = [];
  s.discard = [card('red', '5', 'top-red-5')];

  assert.equal(uno.handleMove({}, s, 0), null);
  assert.equal(s.hands[0].length, 2, 'a card was still drawn');
  assert.ok(s.deck.length > 90, 'a fresh deck keeps the pile going');
  assert.equal(s.discard[0].id, 'top-red-5');
});

// ---- spectators ---------------------------------------------------------

function spectateTable() {
  const s = setup([
    [],
    [card('blue', '3', 'blue-3'), card('green', '4', 'green-4')],
    [card('yellow', '6', 'yellow-6')],
  ]);
  s.finished = [0]; // seat 0 already played out its hand
  return s;
}

test('uno: a finished player asks for a hand and sees nothing until the owner agrees', () => {
  const s = spectateTable();
  assert.equal(uno.handleMove({ spectateAsk: 1 }, s, 0), null);
  assert.deepEqual(s.spectate, [{ from: 0, to: 1, approved: false }]);
  assert.equal(s.spectateResult.action, 'asked');

  const view = uno.playerView(s, 0);
  assert.equal(view.spectatorHand, undefined, 'pending requests reveal nothing');

  assert.equal(uno.handleMove({ spectateGrant: 0 }, s, 1), null);
  assert.equal(s.spectate[0].approved, true);
  const open = uno.playerView(s, 0);
  assert.deepEqual(open.spectatorHand.seat, 1);
  assert.deepEqual(open.spectatorHand.cards.map((c) => c.id), ['blue-3', 'green-4']);
  assert.equal(open.hands[1][0], null, 'the normal hand stays hidden');

  // Other seats never receive somebody else's open hand.
  assert.equal(uno.playerView(s, 2).spectatorHand, undefined);
});

test('uno: only the owner of the hand may allow, refuse or stop a watcher', () => {
  const s = spectateTable();
  uno.handleMove({ spectateAsk: 1 }, s, 0);

  assert.equal(uno.handleMove({ spectateGrant: 0 }, s, 2), null);
  assert.equal(s.spectate[0].approved, false, 'a third seat cannot allow it');

  assert.equal(uno.handleMove({ spectateDeny: 0 }, s, 1), null);
  assert.deepEqual(s.spectate, []);
  assert.equal(s.spectateResult.action, 'denied');
  assert.equal(uno.playerView(s, 0).spectatorHand, undefined);

  // A new request may be allowed and then stopped again by the owner.
  uno.handleMove({ spectateAsk: 1 }, s, 0);
  assert.equal(uno.handleMove({ spectateGrant: 0 }, s, 1), null);
  assert.ok(uno.playerView(s, 0).spectatorHand);
  assert.equal(uno.handleMove({ spectateStop: 0 }, s, 1), null);
  assert.equal(s.spectateResult.action, 'stopped');
  assert.equal(uno.playerView(s, 0).spectatorHand, undefined);
});

test('uno: the spectator can stop watching and switch to another player', () => {
  const s = spectateTable();
  const s2 = setup([
    [],
    [card('blue', '3', 'blue-3')],
    [card('yellow', '6', 'yellow-6')],
  ]);
  s2.finished = [0];
  uno.handleMove({ spectateAsk: 1 }, s2, 0);
  uno.handleMove({ spectateGrant: 0 }, s2, 1);

  // Asking for another hand replaces the first request.
  assert.equal(uno.handleMove({ spectateAsk: 2 }, s2, 0), null);
  assert.deepEqual(s2.spectate, [{ from: 0, to: 2, approved: false }]);
  assert.equal(uno.playerView(s2, 0).spectatorHand, undefined);

  uno.handleMove({ spectateGrant: 0 }, s2, 2);
  assert.equal(uno.playerView(s2, 0).spectatorHand.seat, 2);

  assert.equal(uno.handleMove({ spectateLeave: true }, s2, 0), null);
  assert.deepEqual(s2.spectate, []);
  assert.equal(s2.spectateResult.action, 'left');
  assert.equal(uno.playerView(s2, 0).spectatorHand, undefined);
  // A spectator still cannot play cards of their own.
  assert.equal(uno.handleMove({}, s2, 0), 'g_not_your_turn');
  assert.deepEqual(s2.spectate, []);
});

test('uno: only players who already finished may ask, and never for an empty hand', () => {
  const s = spectateTable();
  assert.equal(uno.handleMove({ spectateAsk: 1 }, s, 1), null);
  assert.deepEqual(s.spectate, [], 'an active player has no spectator rights');

  uno.handleMove({ spectateAsk: 0 }, s, 0);
  assert.deepEqual(s.spectate, [], 'a finished seat cannot be watched');
  assert.equal(uno.playerView(s, 0).spectatorHand, undefined);
});

test('uno: a viewer is dropped once the watched hand is played out', () => {
  const s = setup([
    [],
    [card('red', '5', 'red-5')],
    [card('yellow', '6', 'yellow-6')],
  ]);
  s.finished = [0];
  uno.handleMove({ spectateAsk: 1 }, s, 0);
  uno.handleMove({ spectateGrant: 0 }, s, 1);
  assert.equal(s.spectate.length, 1);

  // Seat 1 goes out with its last card.
  assert.equal(uno.handleMove({ cardId: 'red-5' }, s, 1), null);
  assert.deepEqual(s.finished, [0, 1]);
  assert.deepEqual(s.spectate, [], 'an empty hand cannot be watched');
  assert.equal(uno.playerView(s, 0).spectatorHand, undefined);
});

test('uno: bots accept spectator requests automatically', () => {
  const s = spectateTable();
  uno.handleMove({ spectateAsk: 1 }, s, 0);
  assert.equal(uno.autoApproveBotSpectators(s, (seat) => seat === 1), true);
  assert.equal(s.spectate[0].approved, true);
  assert.equal(uno.autoApproveBotSpectators(s, () => false), false);
});
