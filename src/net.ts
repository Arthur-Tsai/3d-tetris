import { Peer } from 'peerjs';
import type { DataConnection } from 'peerjs';
import { VERSION, makeCode, parseMessage } from './protocol';
import type { Message } from './protocol';

const PREFIX = 'tetris3d-v1-';
const CONNECT_TIMEOUT = 20000;
const SILENCE_LIMIT = 12000;

export interface LinkEvents {
  /** 房間已建立，可以把代碼給對方 */
  room(code: string): void;
  connected(): void;
  message(m: Message): void;
  /** 連線失敗或中斷；之後這個 Link 不能再用 */
  closed(reason: string): void;
}

/** 兩個瀏覽器之間的直接連線；公共 PeerJS 服務只負責用代碼配對。 */
export class Link {
  readonly host: boolean;
  private peer!: Peer;
  private conn: DataConnection | null = null;
  private events: LinkEvents;
  private done = false;
  private greeted = false;
  private lastHeard = 0;
  private timer = 0;
  private timeout = 0;

  constructor(events: LinkEvents, code?: string) {
    this.events = events;
    this.host = code === undefined;
    if (code === undefined) this.openRoom();
    else this.joinRoom(code);
  }

  private openRoom() {
    const code = makeCode();
    this.peer = new Peer(PREFIX + code);
    this.peer.on('open', () => { if (!this.conn) this.events.room(code); });
    this.peer.on('connection', (conn) => {
      if (this.conn) {
        // 已經有對手：告訴對方房間滿了
        conn.on('open', () => { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 1000); });
        return;
      }
      this.attach(conn);
    });
    // 等人時和配對服務斷線就重連，代碼才會繼續有效
    this.peer.on('disconnected', () => { if (!this.done && !this.greeted) setTimeout(() => { if (!this.done && !this.peer.destroyed) this.peer.reconnect(); }, 1500); });
    this.peer.on('error', (e) => {
      if (this.greeted) return;
      if (e.type === 'unavailable-id' && !this.conn) {
        this.peer.destroy();
        if (!this.done) this.openRoom();
      } else if (e.type !== 'network' || !this.peer.id) this.fail(describe(e.type));
    });
  }

  private joinRoom(code: string) {
    this.peer = new Peer();
    this.peer.on('open', () => { if (!this.conn) this.attach(this.peer.connect(PREFIX + code, { reliable: true, serialization: 'json' })); });
    this.peer.on('error', (e) => { if (!this.greeted) this.fail(describe(e.type)); });
    this.timeout = window.setTimeout(() => this.fail('Could not reach the other player. Some networks block direct connections; try another network.'), CONNECT_TIMEOUT);
  }

  private attach(conn: DataConnection) {
    this.conn = conn;
    const lost = () => {
      if (this.done || this.conn !== conn) return;
      // 房主還沒完成配對就斷線：繼續等下一個人
      if (this.host && !this.greeted) { this.conn = null; clearInterval(this.timer); }
      else this.fail(this.greeted ? 'Your opponent disconnected.' : 'Could not connect to that room.');
    };
    conn.on('open', () => {
      this.lastHeard = performance.now();
      conn.send({ t: 'hello', v: VERSION });
      this.timer = window.setInterval(() => {
        if (performance.now() - this.lastHeard > SILENCE_LIMIT) { conn.close(); lost(); }
        else conn.send({ t: 'ping' });
      }, 2000);
    });
    conn.on('data', (data) => {
      if (this.done) return;
      this.lastHeard = performance.now();
      const m = parseMessage(data);
      if (!m || m.t === 'ping') return;
      if (m.t === 'full') return this.fail('That room already has two players.');
      if (m.t === 'hello') {
        if (m.v !== VERSION) return this.fail('You and your opponent have different versions of the game.');
        if (this.greeted) return;
        this.greeted = true;
        clearTimeout(this.timeout);
        this.events.connected();
      } else if (this.greeted) this.events.message(m);
    });
    conn.on('close', lost);
    conn.on('error', lost);
  }

  send(m: Message) {
    if (this.conn?.open) void this.conn.send(m);
  }

  private fail(reason: string) {
    if (this.done) return;
    this.close();
    this.events.closed(reason);
  }

  close() {
    this.done = true;
    clearInterval(this.timer);
    clearTimeout(this.timeout);
    this.conn?.close();
    this.peer.destroy();
  }
}

function describe(type: string): string {
  if (type === 'peer-unavailable') return 'No room with that code. Check it and try again.';
  if (type === 'browser-incompatible') return 'This browser does not support online play.';
  return 'Could not reach the matchmaking service. Check your internet connection and try again.';
}
