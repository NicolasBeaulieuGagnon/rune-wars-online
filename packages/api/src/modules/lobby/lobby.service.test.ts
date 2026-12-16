import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CharacterId, Lobby, LobbySession } from "@rune-wars/shared";
import {
  DisplayNameTakenError,
  LobbyFullError,
  LobbyNotFoundError,
  PlayerNotSeatedError,
} from "./lobby.errors.ts";
import {
  LobbyService,
  type CreateLobbyInput,
  type LeaveLobbyResult,
  type LobbyEvents,
  type LobbyRepository,
} from "./lobby.service.ts";

class MemoryLobbyRepository implements LobbyRepository {
  private readonly lobbies = new Map<string, Lobby>();

  async createLobby(input: CreateLobbyInput): Promise<LobbySession> {
    const player = {
      id: `${input.code}-seat-${input.seat}`,
      displayName: input.displayName,
      seat: input.seat,
      lockedIn: false,
      characterId: "farmer" as const,
    };
    const lobby: Lobby = {
      id: input.code,
      code: input.code,
      version: 1,
      status: "waiting",
      maxPlayers: input.maxPlayers,
      players: [player],
    };
    this.lobbies.set(input.code, lobby);
    return { lobby, player };
  }

  async findByCode(code: string): Promise<Lobby | null> {
    return this.lobbies.get(code) ?? null;
  }

  async addPlayer(
    code: string,
    displayName: string,
    chooseSeat: (lobby: Lobby) => number,
  ): Promise<LobbySession> {
    const existing = this.lobbies.get(code);
    if (!existing) throw new LobbyNotFoundError();
    const seat = chooseSeat(existing);
    const player = {
      id: `${code}-seat-${seat}`,
      displayName,
      seat,
      lockedIn: false,
      characterId: "farmer" as const,
    };
    const lobby: Lobby = {
      ...existing,
      version: existing.version + 1,
      players: [...existing.players, player].sort((left, right) => left.seat - right.seat),
    };
    this.lobbies.set(code, lobby);
    return { lobby, player };
  }

  async removePlayer(
    code: string,
    playerId: string,
    decide: (lobby: Lobby) => "close" | "keep",
  ): Promise<LeaveLobbyResult> {
    const existing = this.lobbies.get(code);
    if (!existing) throw new LobbyNotFoundError();
    const decision = decide(existing);
    if (decision === "close") {
      this.lobbies.delete(code);
      return { closed: true, lobby: null };
    }
    const lobby: Lobby = {
      ...existing,
      version: existing.version + 1,
      players: existing.players.filter((player) => player.id !== playerId),
    };
    this.lobbies.set(code, lobby);
    return { closed: false, lobby };
  }

  async setLockedIn(code: string, playerId: string): Promise<Lobby> {
    const existing = this.lobbies.get(code);
    if (!existing) throw new LobbyNotFoundError();
    const player = existing.players.find((candidate) => candidate.id === playerId);
    if (!player) throw new PlayerNotSeatedError();
    if (existing.status !== "waiting" || player.lockedIn) return existing;
    const lobby: Lobby = {
      ...existing,
      version: existing.version + 1,
      players: existing.players.map((candidate) =>
        candidate.id === playerId ? { ...candidate, lockedIn: true } : candidate,
      ),
    };
    this.lobbies.set(code, lobby);
    return lobby;
  }

  async setCharacterId(code: string, playerId: string, characterId: CharacterId): Promise<Lobby> {
    const existing = this.lobbies.get(code);
    if (!existing) throw new LobbyNotFoundError();
    const player = existing.players.find((candidate) => candidate.id === playerId);
    if (!player) throw new PlayerNotSeatedError();
    if (existing.status !== "waiting" || player.lockedIn) return existing;
    if (player.characterId === characterId) return existing;
    const lobby: Lobby = {
      ...existing,
      version: existing.version + 1,
      players: existing.players.map((candidate) =>
        candidate.id === playerId ? { ...candidate, characterId } : candidate,
      ),
    };
    this.lobbies.set(code, lobby);
    return lobby;
  }
}

function recordingEvents(published: Array<{ code: string; version: number }>, fail = false): LobbyEvents {
  return {
    async publishVersion(code, version) {
      if (fail) throw new Error("ably down");
      published.push({ code, version });
    },
    async createSubscribeToken(code) {
      return {
        keyName: "app.key",
        nonce: "nonce",
        mac: "mac",
        timestamp: 1,
        capability: JSON.stringify({ [`lobby:${code}`]: ["message-subscribe"] }),
      };
    },
  };
}

describe("lobby service", () => {
  it("publishes the new version only after a successful join", async () => {
    const published: Array<{ code: string; version: number }> = [];
    const service = new LobbyService(new MemoryLobbyRepository(), recordingEvents(published), {
      error() {},
    });

    const created = await service.createLobby("Ada");
    const joined = await service.joinLobby(created.lobby.code.toLowerCase(), "Bea");

    assert.equal(joined.lobby.players.length, 2);
    assert.deepEqual(
      joined.lobby.players.map((player) => player.seat),
      [0, 1],
    );
    assert.deepEqual(published, [
      { code: created.lobby.code, version: 1 },
      { code: created.lobby.code, version: 2 },
    ]);
  });

  it("does not publish when the table is full or the name is taken", async () => {
    const published: Array<{ code: string; version: number }> = [];
    const service = new LobbyService(new MemoryLobbyRepository(), recordingEvents(published), {
      error() {},
    });
    const created = await service.createLobby("Ada");
    await service.joinLobby(created.lobby.code, "Bea");
    await service.joinLobby(created.lobby.code, "Cid");
    await service.joinLobby(created.lobby.code, "Dee");

    await assert.rejects(() => service.joinLobby(created.lobby.code, "Eve"), LobbyFullError);
    await assert.rejects(() => service.joinLobby(created.lobby.code, "ada"), DisplayNameTakenError);
    await assert.rejects(() => service.joinLobby("ZZZZZZ", "Eve"), LobbyNotFoundError);
    assert.equal(published.length, 4);
  });

  it("removes a player and closes the table when the last person leaves", async () => {
    const published: Array<{ code: string; version: number }> = [];
    const repository = new MemoryLobbyRepository();
    const service = new LobbyService(repository, recordingEvents(published), { error() {} });
    const created = await service.createLobby("Ada");
    const joined = await service.joinLobby(created.lobby.code, "Bea");

    const stayed = await service.leaveLobby(created.lobby.code, created.player.id);
    assert.equal(stayed.closed, false);
    if (stayed.closed) return;
    assert.deepEqual(
      stayed.lobby.players.map((player) => player.displayName),
      ["Bea"],
    );
    assert.equal(stayed.lobby.version, 3);

    const closed = await service.leaveLobby(created.lobby.code, joined.player.id);
    assert.deepEqual(closed, { closed: true, lobby: null });
    assert.equal(await repository.findByCode(created.lobby.code), null);
    assert.deepEqual(
      published.map((event) => event.version),
      [1, 2, 3],
    );

    await assert.rejects(
      () => service.leaveLobby(created.lobby.code, joined.player.id),
      LobbyNotFoundError,
    );
  });

  it("does not remove anyone when the player is not seated", async () => {
    const repository = new MemoryLobbyRepository();
    const service = new LobbyService(repository, recordingEvents([]), { error() {} });
    const created = await service.createLobby("Ada");
    await assert.rejects(() => service.leaveLobby(created.lobby.code, "missing"), PlayerNotSeatedError);
    assert.equal((await repository.findByCode(created.lobby.code))?.players.length, 1);
  });

  it("locks a seated player in once, without bumping the version again", async () => {
    const published: Array<{ code: string; version: number }> = [];
    const service = new LobbyService(new MemoryLobbyRepository(), recordingEvents(published), {
      error() {},
    });
    const created = await service.createLobby("Ada");
    const locked = await service.lockIn(created.lobby.code, created.player.id);
    assert.equal(locked.players[0]?.lockedIn, true);
    assert.equal(locked.version, 2);
    const again = await service.lockIn(created.lobby.code, created.player.id);
    assert.equal(again.version, 2);
    assert.equal(again.players[0]?.lockedIn, true);
    await assert.rejects(() => service.lockIn(created.lobby.code, "missing"), PlayerNotSeatedError);
  });

  it("still returns the lobby when the publish fails", async () => {
    const service = new LobbyService(new MemoryLobbyRepository(), recordingEvents([], true), {
      error() {},
    });
    const created = await service.createLobby("Ada");
    assert.equal(created.player.displayName, "Ada");
    assert.equal(created.lobby.version, 1);
  });
});
