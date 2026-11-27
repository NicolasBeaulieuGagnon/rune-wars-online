import {
  LOBBY_UPDATED_EVENT,
  MATCH_UPDATED_EVENT,
  lobbyChannel,
  matchChannel,
} from "@rune-wars/shared";
import Ably from "ably";
import type { LobbyEvents, RealtimeTokenRequest } from "../modules/lobby/lobby.service.ts";
import type { MatchEvents } from "../modules/match/match.service.ts";

export class AblyLobbyEvents implements LobbyEvents {
  private readonly rest: Ably.Rest;

  constructor(apiKey: string) {
    this.rest = new Ably.Rest({ key: apiKey });
  }

  async publishVersion(code: string, version: number): Promise<void> {
    const channel = this.rest.channels.get(lobbyChannel(code));
    await channel.publish(LOBBY_UPDATED_EVENT, { version });
  }

  async createSubscribeToken(code: string): Promise<RealtimeTokenRequest> {
    return this.rest.auth.createTokenRequest({
      capability: JSON.stringify({
        [lobbyChannel(code)]: ["message-subscribe"],
      }),
    });
  }
}

export class AblyMatchEvents implements MatchEvents {
  private readonly rest: Ably.Rest;

  constructor(apiKey: string) {
    this.rest = new Ably.Rest({ key: apiKey });
  }

  async publishVersion(code: string, version: number): Promise<void> {
    const channel = this.rest.channels.get(matchChannel(code));
    await channel.publish(MATCH_UPDATED_EVENT, { version });
  }

  async createSubscribeToken(code: string): Promise<RealtimeTokenRequest> {
    return this.rest.auth.createTokenRequest({
      capability: JSON.stringify({
        [matchChannel(code)]: ["message-subscribe"],
      }),
    });
  }
}
