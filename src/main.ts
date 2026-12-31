import './style.css';
import { Sound } from './audio';
import { CLEAR_TIME, Game, HEIGHT, SIZE } from './game';
import type { Axis, Dir, GameEvent } from './game';
import { Link } from './net';
import { LAYER_COLORS } from './palette';
import { drawPreview } from './preview';
import { CODE_LENGTH, applyState, cleanCode, encodeState, seededRandom } from './protocol';
import type { Message } from './protocol';
import { View } from './render';
import { screenAxis, screenToWorld } from './view-math';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const store = {
  get(key: string) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* 無法儲存時照常遊玩 */ } },
};

type Mode = 'title' | 'playing' | 'paused' | 'over' | 'lobby' | 'countdown';
let mode: Mode = 'title';
let best = Number(store.get('tetris3d.best')) || 0;
let bestAtStart = best;
let hudDirty = true;

const sound = new Sound(store.get('tetris3d.muted') === '1');
const view = new View($<HTMLCanvasElement>('view'));
const game = new Game(onEvent);

const meter = LAYER_COLORS.map((color) => {
  const li = document.createElement('li');
  const bar = document.createElement('i');
  const count = document.createElement('span');
  bar.style.setProperty('--c', color);
  li.append(bar, count);
  $('meter').prepend(li);
  return { bar, count };
});

// ---- 遊戲事件 ----
function onEvent(e: GameEvent) {
  hudDirty = true;
  // 建構 Game 時就會觸發第一個 spawn，那時還不需要反應
  if (mode !== 'playing') return;
  switch (e.kind) {
    case 'move': case 'rotate': case 'hold': case 'blocked': case 'drop':
      sound.effect(e.kind);
      break;
    case 'lock':
      sound.effect('lock');
      view.locked(e.cells);
      break;
    case 'clear':
      sound.clear(e.layers.length);
      if (!match) saveBest();
      view.burst(e.layers);
      if (e.attack > 0) {
        match?.link.send({ t: 'attack', n: e.attack });
        sound.effect('attack');
        toast(`${e.layers.length} layers: sent ${e.attack}`);
      } else toast(`${e.layers.length > 1 ? `${e.layers.length} layers  ` : ''}+${e.gained}`);
      break;
    case 'garbage':
      sound.effect('garbage');
      view.locked([]);
      break;
    case 'levelup':
      levelUp(e.level, e.level === 3 ? 'Level 3: 3D pieces unlocked' : `Level ${e.level}`);
      break;
    case 'gameover':
      if (match) died();
      else finish();
      break;
  }
}

function levelUp(level: number, text: string) {
  sound.effect('levelup');
  sound.tempo = Math.min(148, 104 + (level - 1) * 4);
  toast(text);
}

function toast(text: string) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
}

function updateHud() {
  hudDirty = false;
  $('score').textContent = game.score.toLocaleString('en-US');
  $('best-label').textContent = match ? 'Wins (you – them)' : 'High score';
  $('best').textContent = match ? `${match.wins} – ${match.losses}` : Math.max(best, game.score).toLocaleString('en-US');
  $('level').textContent = String(game.level);
  $('layers').textContent = String(game.layers);
  $('incoming').hidden = !match || game.pending === 0 || (mode !== 'playing');
  $('incoming').textContent = `Incoming: ${game.pending} ${game.pending === 1 ? 'layer' : 'layers'}`;
  drawPreview($<HTMLCanvasElement>('next'), game.next);
  drawPreview($<HTMLCanvasElement>('held'), game.held);
  $('held').classList.toggle('used', game.holdUsed);
  for (let y = 0; y < HEIGHT; y++) {
    const n = game.grid[y].filter(Boolean).length;
    meter[y].count.textContent = n ? String(n) : '';
    meter[y].bar.style.setProperty('--p', n ? `${(n / (SIZE * SIZE)) * 100}%` : '-2%');
  }
}

// ---- 選單 ----
interface Screen {
  title: string;
  message?: string;
  /** 第一個是主要按鈕 */
  buttons: [label: string, action: () => void][];
  code?: string;
  join?: boolean;
  help?: boolean;
  focusDelay?: number;
}
let screenId = 0;
function showScreen(s: Screen) {
  const id = ++screenId;
  $('title').textContent = s.title;
  $('message').textContent = s.message ?? '';
  $('code').hidden = !s.code;
  $('code').textContent = s.code ?? '';
  $('join').hidden = !s.join;
  $('help').hidden = !s.help;
  $('buttons').replaceChildren(...s.buttons.map(([label, action], i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (i === 0) b.id = 'primary';
    b.addEventListener('click', action);
    return b;
  }));
  $('overlay').hidden = false;
  setTimeout(() => { if (id === screenId) (s.join ? $('code-input') : document.getElementById('primary'))?.focus(); }, s.focusDelay ?? 0);
}
function hideScreen() {
  screenId++;
  $('overlay').hidden = true;
  (document.activeElement as HTMLElement | null)?.blur();
}

function showTitle() {
  mode = 'title';
  showScreen({
    title: '3D Tetris',
    message: 'Stack blocks in the 5×5 well. Fill a whole layer to clear it.\nColor shows height. The faint outline shows where the piece will land.',
    buttons: [['Start game', () => play(true)], ['Versus online', () => showLobby()]],
    help: true,
  });
}

// ---- 單人 ----
function play(restart: boolean) {
  sound.start();
  releaseAll();
  mode = 'playing';
  if (restart) {
    game.reset();
    bestAtStart = best;
    view.clearEffects();
    sound.tempo = 104;
    hudDirty = true;
  }
  hideScreen();
  sound.playMusic(restart);
}

function pause() {
  if (mode !== 'playing' || match) return;
  mode = 'paused';
  releaseAll();
  sound.stopMusic();
  showScreen({ title: 'Paused', buttons: [['Resume', () => play(false)], ['Restart', () => play(true)], ['Main menu', showTitle]], help: true });
}

function finish() {
  mode = 'over';
  releaseAll();
  sound.stopMusic();
  sound.effect('gameover');
  // 稍等再聚焦按鈕，避免還按著空白鍵就直接重來
  showScreen({
    title: 'Game over',
    message: `${game.score > bestAtStart ? 'New high score!\n' : ''}Score ${game.score.toLocaleString('en-US')}, level ${game.level}, ${game.layers} ${game.layers === 1 ? 'layer' : 'layers'} cleared`,
    buttons: [['Play again', () => play(true)], ['Main menu', showTitle]],
    focusDelay: 700,
  });
}

/** 得分當下就存，中途重來或關掉視窗也不會遺失 */
function saveBest() {
  if (game.score <= best) return;
  best = game.score;
  store.set('tetris3d.best', String(best));
}

// ---- 對戰 ----
const LEVEL_SECONDS = 30;
const COUNTDOWN_MS = 3000;
const SEND_EVERY = 60;
interface Match {
  link: Link;
  ready: boolean;
  theyReady: boolean;
  startAt: number;
  count: number;
  /** 自己與對手出局的時間（毫秒，從開局起算） */
  diedAt: number | null;
  theyDiedAt: number | null;
  wins: number;
  losses: number;
  /** 本局結果，兩人幾乎同時出局時可能更正 */
  result: 'win' | 'lose' | 'draw' | null;
  lastSent: string;
  lastSentAt: number;
}
let match: Match | null = null;
let link: Link | null = null;
let leaving = false;
const rival = new Game();
let rivalView: View | null = null;

function setVersus(on: boolean) {
  document.body.classList.toggle('versus', on);
  $('opponent').hidden = !on;
  $('pause-key').hidden = on;
  $('leave-key').hidden = !on;
  $(on ? 'left' : 'right').append($('meter-panel'));
  if (on) rivalView ??= new View($<HTMLCanvasElement>('their-view'), true);
}

function showLobby(message = 'Create a room and send the code to a friend, or enter theirs.') {
  mode = 'lobby';
  showScreen({ title: 'Versus online', message, join: true, buttons: [['Create room', createRoom], ['Back', showTitle]] });
}

function createRoom() {
  showScreen({ title: 'Versus online', message: 'Creating a room…', buttons: [['Cancel', leave]] });
  openLink();
}

function joinRoom(code: string) {
  showScreen({ title: 'Versus online', message: `Joining room ${code}…`, buttons: [['Cancel', leave]] });
  openLink(code);
}

function openLink(code?: string) {
  sound.start();
  link?.close();
  const mine: Link = new Link({
    room(roomCode) {
      showScreen({
        title: 'Your room code',
        message: 'Send this code to your friend. Waiting for them to join…',
        code: roomCode,
        buttons: [['Copy code', () => void copy(roomCode)], ['Cancel', leave]],
      });
    },
    connected() {
      match = {
        link: mine, ready: false, theyReady: false, startAt: 0, count: 0, diedAt: null, theyDiedAt: null,
        wins: 0, losses: 0, result: null, lastSent: '', lastSentAt: 0,
      };
      setVersus(true);
      hudDirty = true;
      showReady();
    },
    message: onMessage,
    closed(reason) {
      endMatch();
      showLobby(reason);
    },
  }, code);
  link = mine;
}

async function copy(text: string) {
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch { ok = false; }
  if (mode === 'lobby' && !match) $('message').textContent = ok ? 'Copied. Waiting for your friend to join…' : 'Could not copy. Select the code and copy it yourself.';
}

function endMatch() {
  link?.close();
  link = null;
  match = null;
  leaving = false;
  releaseAll();
  sound.stopMusic();
  setVersus(false);
  game.reset();
  view.clearEffects();
  hudDirty = true;
}
function leave() {
  endMatch();
  showLobby();
}

const RESULTS = { win: 'You win', lose: 'You lose', draw: 'Draw' };
/** 開局前與每局結束後的畫面，兩人都按下準備才開始 */
function showReady(focusDelay = 0) {
  if (!match) return;
  const m = match;
  if (mode !== 'over') mode = 'lobby';
  const intro = m.result ? `You ${m.wins} – ${m.losses} them` : 'Clear 2 or more layers at once to push garbage into your opponent’s well.\nClearing layers also cancels garbage coming at you. First to overflow loses.';
  const status = m.ready ? 'Waiting for your opponent…' : m.theyReady ? 'Your opponent is ready.' : '';
  showScreen({
    title: m.result ? RESULTS[m.result] : 'Opponent connected',
    message: status ? `${intro}\n${status}` : intro,
    buttons: m.ready ? [['Leave', leave]] : [[m.result ? 'Rematch' : 'Ready', setReady], ['Leave', leave]],
    focusDelay,
  });
}
function setReady() {
  if (!match) return;
  match.ready = true;
  match.link.send({ t: 'ready' });
  showReady();
  startIfReady();
}
function startIfReady() {
  if (!match?.link.host || !match.ready || !match.theyReady) return;
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  match.link.send({ t: 'start', seed });
  startRound(seed);
}

function startRound(seed: number) {
  const m = match!;
  Object.assign(m, { ready: false, theyReady: false, diedAt: null, theyDiedAt: null, result: null, count: 0, lastSent: '', startAt: performance.now() + COUNTDOWN_MS });
  mode = 'countdown';
  leaving = false;
  releaseAll();
  game.reset(true, seededRandom(seed));
  rival.reset(true, seededRandom(seed));
  view.clearEffects();
  sound.tempo = 104;
  sound.stopMusic();
  hudDirty = true;
  hideScreen();
}

function onMessage(m: Message) {
  if (!match) return;
  switch (m.t) {
    case 'ready':
      match.theyReady = true;
      if (mode === 'lobby' || mode === 'over') showReady();
      startIfReady();
      break;
    case 'start':
      if (!match.link.host && match.ready) startRound(m.seed);
      break;
    case 'attack':
      if (mode !== 'playing' && mode !== 'countdown') break;
      game.pending += m.n;
      hudDirty = true;
      break;
    case 'state': {
      const fresh = m.clearing.length > 0 && rival.clearing.length === 0;
      applyState(rival, m);
      if (fresh) {
        rival.clearTimer = CLEAR_TIME;
        rivalView?.burst(m.clearing);
      }
      $('their-layers').textContent = `${m.layers} ${m.layers === 1 ? 'layer' : 'layers'}`;
      break;
    }
    case 'dead':
      if (match.startAt === 0 || match.theyDiedAt !== null) break;
      match.theyDiedAt = m.at;
      settle();
      break;
  }
}

function died() {
  const m = match!;
  m.diedAt = Math.max(0, Math.round(performance.now() - m.startAt));
  sendState(true);
  m.link.send({ t: 'dead', at: m.diedAt });
  settle();
}

/** 雙方都用同樣兩個出局時間判定，結果一定一致 */
function settle() {
  const m = match!;
  const { diedAt: mine, theyDiedAt: theirs } = m;
  const result = mine === null ? 'win' : theirs === null || mine < theirs ? 'lose' : mine > theirs ? 'win' : 'draw';
  if (m.result === result) return;
  if (m.result === 'lose') m.losses--;
  if (result === 'win') m.wins++;
  if (result === 'lose') m.losses++;
  m.result = result;
  mode = 'over';
  leaving = false;
  releaseAll();
  sound.stopMusic();
  sound.effect(result === 'win' ? 'win' : 'gameover');
  hudDirty = true;
  showReady(700);
}

function sendState(force = false) {
  if (!match) return;
  const now = performance.now();
  if (!force && now - match.lastSentAt < SEND_EVERY) return;
  const state = encodeState(game);
  const text = JSON.stringify(state);
  if (text === match.lastSent) return;
  match.lastSent = text;
  match.lastSentAt = now;
  match.link.send(state);
}

function askLeave() {
  leaving = true;
  releaseAll();
  showScreen({
    title: 'Leave the match?',
    message: 'The game keeps running while this is open.',
    buttons: [['Keep playing', () => { leaving = false; hideScreen(); }], ['Leave', leave]],
  });
}

$('join').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = cleanCode($<HTMLInputElement>('code-input').value);
  if (code.length === CODE_LENGTH) joinRoom(code);
  else $('message').textContent = `Room codes have ${CODE_LENGTH} letters or numbers.`;
});

function toggleMute() {
  sound.setMuted(!sound.muted);
  store.set('tetris3d.muted', sound.muted ? '1' : '0');
  showMute();
}
function showMute() { $('mute').querySelector('b')!.textContent = sound.muted ? 'Unmute' : 'Mute'; }

// ---- 鍵盤：用 e.code 判斷，開著中文輸入法也能玩 ----
const MOVES: Record<string, [number, number]> = {
  ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1],
};
const SOFT = ['ShiftLeft', 'ShiftRight', 'KeyF'];
const REPEAT_DELAY = 0.2, REPEAT_EVERY = 0.08;
const held = new Set<string>();
let repeatKey = '';
let repeatTimer = 0;

function releaseAll() {
  held.clear();
  repeatKey = '';
  game.softDrop = false;
}
function step(code: string) {
  const [dx, dz] = screenToWorld(...MOVES[code], view.turn);
  game.move(dx, dz);
}
function turnPiece(axis: Axis, dir: Dir) {
  const before = game.piece?.cells;
  if (game.rotate(axis, dir) && game.piece?.cells !== before) view.spun(axis, dir);
}

addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.target instanceof HTMLInputElement) return;
  if (e.code === 'KeyM' && !e.repeat) return toggleMute();
  if (mode !== 'playing' || leaving) {
    if (e.repeat) e.preventDefault();
    else if (mode === 'paused' && (e.code === 'KeyP' || e.code === 'Escape')) play(false);
    else if (leaving && e.code === 'Escape') { leaving = false; hideScreen(); }
    return;
  }
  const code = e.code;
  if (code.startsWith('Arrow') || code === 'Space') e.preventDefault();
  if (e.repeat) return;
  held.add(code);
  if (code in MOVES) {
    repeatKey = code;
    repeatTimer = REPEAT_DELAY;
    step(code);
  }
  if (SOFT.includes(code)) game.softDrop = true;
  switch (code) {
    case 'KeyQ': return turnPiece('y', 1);
    case 'KeyA': return turnPiece('y', -1);
    case 'KeyW': return turnPiece(...screenAxis('pitch', -1, view.turn));
    case 'KeyS': return turnPiece(...screenAxis('pitch', 1, view.turn));
    case 'KeyE': return turnPiece(...screenAxis('roll', 1, view.turn));
    case 'KeyD': return turnPiece(...screenAxis('roll', -1, view.turn));
    case 'Space': return game.hardDrop();
    case 'KeyC': game.hold(); return;
    case 'KeyZ': view.quarterTurn(-1); return;
    case 'KeyX': view.quarterTurn(1); return;
    case 'KeyV': view.topDown = !view.topDown; return;
    case 'KeyP': return match ? toast('No pausing in versus') : pause();
    case 'Escape': return match ? askLeave() : pause();
  }
});
addEventListener('keyup', (e) => {
  held.delete(e.code);
  if (e.code === repeatKey) {
    repeatKey = Object.keys(MOVES).find((k) => held.has(k)) ?? '';
    repeatTimer = REPEAT_DELAY;
  }
  game.softDrop = mode === 'playing' && SOFT.some((k) => held.has(k));
});

// ---- 滑鼠：拖曳轉動視角，點兩下回到預設角度 ----
const canvas = $<HTMLCanvasElement>('view');
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  view.dragging = true;
});
canvas.addEventListener('pointermove', (e) => { if (view.dragging) view.drag(e.movementX, e.movementY); });
canvas.addEventListener('lostpointercapture', () => { view.dragging = false; });
canvas.addEventListener('dblclick', () => view.resetView());

// 單人會自動暫停；對戰不能暫停，只放開按住的鍵
addEventListener('blur', () => { releaseAll(); pause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
addEventListener('pagehide', () => link?.close());

// ---- 主迴圈 ----
let lastTick = performance.now();
function tick() {
  const now = performance.now();
  let dt = (now - lastTick) / 1000;
  lastTick = now;
  if (match && mode === 'countdown') {
    const left = Math.ceil((match.startAt - now) / 1000);
    if (left <= 0) {
      mode = 'playing';
      sound.playMusic(true);
      toast('Go');
    } else if (left !== match.count) {
      match.count = left;
      sound.effect('count');
      toast(String(left));
    }
    dt = Math.max(0, (now - match.startAt) / 1000);
  }
  if (mode === 'playing') {
    // 對戰時視窗若在背景，要補足經過的時間，不能變相暫停
    for (let rest = Math.min(dt, match ? 5 : 0.1); rest > 0 && mode === 'playing'; rest -= 0.05) {
      const part = Math.min(rest, 0.05);
      if (repeatKey) {
        repeatTimer -= part;
        while (repeatTimer <= 0) { step(repeatKey); repeatTimer += REPEAT_EVERY; }
      }
      game.update(part);
    }
  }
  if (match && mode === 'playing') {
    const level = 1 + Math.floor((now - match.startAt) / 1000 / LEVEL_SECONDS);
    if (level > game.level) {
      game.level = level;
      hudDirty = true;
      levelUp(level, `Speed level ${level}`);
    }
    sendState();
  }
}

let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.1, Math.max(0, now - last) / 1000);
  last = now;
  tick();
  if (hudDirty) updateHud();
  view.render(game, mode === 'paused' ? 0 : dt);
  if (match && rivalView) {
    rival.clearTimer -= dt;
    rivalView.render(rival, dt);
  }
  requestAnimationFrame(frame);
}
// 視窗在背景時瀏覽器會停掉動畫，改由計時器推進對戰
setInterval(() => {
  if (!match || performance.now() - lastTick < 150) return;
  tick();
  if (hudDirty) updateHud();
}, 100);

showMute();
showTitle();
requestAnimationFrame(frame);

// 只在開發模式提供，供自動試玩檢查用
if (import.meta.env.DEV) Object.assign(window, { __t: { game, view, sound, rival, mode: () => mode, match: () => match } });
