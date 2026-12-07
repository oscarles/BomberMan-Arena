import type { ClientMessage, ServerMessage } from '@bomberman/shared';
import { WebSocket } from 'ws';

export type MessageOf<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

/**
 * Client WebSocket de test. Il mémorise tous les messages reçus dès la connexion : un message
 * arrivé avant qu'on se mette à l'attendre n'est donc jamais perdu. Les messages sont consommés
 * dans l'ordre d'arrivée par `next`.
 */
export class TestClient {
  readonly received: ServerMessage[] = [];
  id = '';
  private cursor = 0;

  private constructor(private readonly socket: WebSocket) {
    socket.on('message', (raw: Buffer) => {
      this.received.push(JSON.parse(raw.toString()) as ServerMessage);
    });
  }

  /** Ouvre une connexion et attend le message d'accueil qui attribue l'identifiant du joueur. */
  static async connect(url: string): Promise<TestClient> {
    const client = new TestClient(new WebSocket(url));
    const welcome = await client.next('WELCOME');
    client.id = welcome.payload.playerId;
    return client;
  }

  send(message: ClientMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  /** Envoie une trame brute, éventuellement invalide. */
  sendRaw(data: string): void {
    this.socket.send(data);
  }

  /**
   * Attend le prochain message de ce type, postérieur au dernier message consommé, qui satisfait
   * `predicate`. Les messages ignorés au passage sont considérés comme consommés.
   */
  async next<T extends ServerMessage['type']>(
    type: T,
    predicate: (message: MessageOf<T>) => boolean = () => true,
    timeoutMs = 2000,
  ): Promise<MessageOf<T>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      for (let i = this.cursor; i < this.received.length; i++) {
        const message = this.received[i] as ServerMessage;
        if (message.type === type && predicate(message as MessageOf<T>)) {
          this.cursor = i + 1;
          return message as MessageOf<T>;
        }
      }
      if (Date.now() > deadline) throw new Error(`Délai dépassé en attente de ${type}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  /** Messages de ce type reçus jusqu'ici, consommés ou non. */
  all<T extends ServerMessage['type']>(type: T): MessageOf<T>[] {
    return this.received.filter((m): m is MessageOf<T> => m.type === type);
  }

  /** Ferme proprement la connexion et attend que le serveur en ait pris acte. */
  close(): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) return Promise.resolve();
    return new Promise((resolve) => {
      this.socket.once('close', () => resolve());
      this.socket.close();
    });
  }
}
