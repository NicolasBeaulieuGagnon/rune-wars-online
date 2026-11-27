export class LobbyNotFoundError extends Error {
  constructor() {
    super("No lobby matches that code");
    this.name = "LobbyNotFoundError";
  }
}

export class LobbyFullError extends Error {
  constructor() {
    super("This lobby is full");
    this.name = "LobbyFullError";
  }
}

export class DisplayNameTakenError extends Error {
  constructor() {
    super("That display name is already at this table");
    this.name = "DisplayNameTakenError";
  }
}

export class PlayerNotSeatedError extends Error {
  constructor() {
    super("That seat is already empty");
    this.name = "PlayerNotSeatedError";
  }
}

export class LobbyCodeTakenError extends Error {
  constructor() {
    super("Lobby code already exists");
    this.name = "LobbyCodeTakenError";
  }
}

export class LobbyMatchInProgressError extends Error {
  constructor() {
    super("The match has already started");
    this.name = "LobbyMatchInProgressError";
  }
}
