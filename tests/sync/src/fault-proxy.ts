import { once } from 'node:events';
import {
  createServer,
  request as forward,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

export interface Fault {
  /** Answers itself. The service never sees the request. */
  answer?: { status: number; headers?: Record<string, string>; body?: string };
  /** Lets the service work, but closes the connection without its answer. */
  loseAnswer?: boolean;
  /** Replaces bytes on their way. */
  change?: (chunk: Buffer) => Buffer;
  bytesPerSecond?: number;
}

export interface Exchange {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: string;
  /** Null when no answer was sent. */
  status: number | null;
  sentBytes: number;
}

/**
 * The network between a player and its service, with every server behind one
 * link. The link can be down, or go down after a number of bytes.
 */
export class FaultProxy {
  readonly exchanges: Exchange[] = [];
  /** Chooses what happens to a request. */
  fault: (exchange: Exchange) => Fault | undefined = () => undefined;
  readonly #servers: Server[] = [];
  readonly #sockets = new Set<Socket>();
  #isUp = true;
  #bytesLeft = Infinity;

  /** Returns the address that leads to the target through the link. */
  async lead(target: () => string): Promise<string> {
    const server = createServer((request, response) => {
      this.#handle(request, response, target()).catch(() => {
        response.destroy();
      });
    });
    server.on('connection', (socket) => {
      if (!this.#isUp) {
        socket.destroy();
        return;
      }
      this.#sockets.add(socket);
      socket.on('close', () => this.#sockets.delete(socket));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    this.#servers.push(server);
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  get isUp(): boolean {
    return this.#isUp;
  }

  connect(bytes = Infinity): void {
    this.#bytesLeft = bytes;
    this.#isUp = true;
  }

  disconnect(): void {
    this.#isUp = false;
    for (const socket of this.#sockets) socket.destroy();
  }

  to(path: string): Exchange[] {
    return this.exchanges.filter((exchange) => exchange.path.startsWith(path));
  }

  async stop(): Promise<void> {
    this.disconnect();
    await Promise.all(
      this.#servers.map(
        (server) => new Promise((resolve) => server.close(resolve)),
      ),
    );
  }

  async #handle(
    request: IncomingMessage,
    response: ServerResponse,
    target: string,
  ): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const exchange: Exchange = {
      method: request.method!,
      path: request.url!,
      headers: request.headers,
      body: body.toString(),
      status: null,
      sentBytes: 0,
    };
    this.exchanges.push(exchange);
    const fault = this.fault(exchange) ?? {};
    if (fault.answer) {
      exchange.status = fault.answer.status;
      response.writeHead(fault.answer.status, fault.answer.headers);
      response.end(fault.answer.body);
      return;
    }

    const outgoing = forward(`${target}${request.url}`, {
      method: request.method!,
      // With the original host, which the signature of a URL covers.
      headers: request.headers,
      agent: false,
    });
    const closed = new AbortController();
    response.on('close', () => {
      closed.abort();
      outgoing.destroy();
    });
    outgoing.end(body);
    const [incoming] = (await once(outgoing, 'response')) as [IncomingMessage];
    if (fault.loseAnswer) {
      incoming.resume();
      await once(incoming, 'end');
      response.destroy();
      return;
    }
    exchange.status = incoming.statusCode!;
    response.writeHead(incoming.statusCode!, incoming.headers);
    for await (let chunk of incoming as AsyncIterable<Buffer>) {
      if (fault.change) chunk = fault.change(chunk);
      if (fault.bytesPerSecond) {
        await delay((chunk.length / fault.bytesPerSecond) * 1_000);
      }
      const allowed = chunk.subarray(0, Math.max(0, this.#bytesLeft));
      this.#bytesLeft -= allowed.length;
      exchange.sentBytes += allowed.length;
      if (!response.write(allowed)) {
        await once(response, 'drain', { signal: closed.signal });
      }
      if (allowed.length < chunk.length) {
        // The end of the contact. What was sent still arrives.
        await delay(20);
        this.disconnect();
        return;
      }
    }
    response.end();
  }
}
