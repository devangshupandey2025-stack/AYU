import type { Env, LiveState } from './env';

const LIVE_KEY = 'live';

const EMPTY: LiveState = {
  patientId: 'unknown',
  deviceId: '',
  online: false,
  lastSeenMs: 0,
  updatedAt: 0,
};

/**
 * One Durable Object per patient: the live state the UI subscribes to.
 *
 * Sockets are accepted through the **hibernation** API, so an idle patient costs
 * nothing while their browser stays connected — the object is evicted and the
 * socket is transparently revived on the next message or broadcast.
 */
export class PatientSession implements DurableObject {
  private readonly state: DurableObjectState;

  constructor(state: DurableObjectState, _env: Env) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.endsWith('/stream')) return this.handleStream();
    if (url.pathname.endsWith('/publish')) return this.handlePublish(request);
    if (url.pathname.endsWith('/snapshot')) return this.handleSnapshot();

    return new Response('not found', { status: 404 });
  }

  /** Latest live state, for the Worker's REST fallback when WebSockets are unavailable. */
  private async handleSnapshot(): Promise<Response> {
    const live = (await this.state.storage.get<LiveState>(LIVE_KEY)) ?? null;
    return Response.json({ live });
  }

  /** Called by every ingest write. Merges the patch and fans it out. */
  private async handlePublish(request: Request): Promise<Response> {
    let patch: Partial<LiveState> = {};
    try {
      patch = (await request.json()) as Partial<LiveState>;
    } catch {
      return Response.json({ error: 'invalid json' }, { status: 400 });
    }

    const current = (await this.state.storage.get<LiveState>(LIVE_KEY)) ?? EMPTY;
    const next: LiveState = { ...current, ...patch, updatedAt: Date.now() };
    await this.state.storage.put(LIVE_KEY, next);
    this.broadcast(next);

    return Response.json({ ok: true, live: next });
  }

  private handleStream(): Response {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.state.acceptWebSocket(server);

    return new Response(null, { status: 101, webSocket: client });
  }

  private broadcast(payload: LiveState): void {
    const message = JSON.stringify({ type: 'live', live: payload });
    for (const socket of this.state.getWebSockets()) {
      try {
        socket.send(message);
      } catch {
        // The socket is already closing; the hibernation API will reap it.
      }
    }
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === 'ping') {
      socket.send('pong');
      return;
    }
    if (message === 'snapshot') {
      const live = (await this.state.storage.get<LiveState>(LIVE_KEY)) ?? null;
      socket.send(JSON.stringify({ type: 'live', live }));
    }
  }

  async webSocketClose(socket: WebSocket, code: number, reason: string): Promise<void> {
    try {
      socket.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    try {
      socket.close(1011, 'error');
    } catch {
      // Already closed.
    }
  }
}
