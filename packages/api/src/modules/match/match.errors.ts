export class MatchNotFoundError extends Error {
  constructor() {
    super("No match is running for that lobby");
    this.name = "MatchNotFoundError";
  }
}

export class MatchStillRunningError extends Error {
  constructor() {
    super("The match is still being played");
    this.name = "MatchStillRunningError";
  }
}

export class MatchAlreadyStartedError extends Error {
  constructor() {
    super("This lobby already has a match");
    this.name = "MatchAlreadyStartedError";
  }
}

export class NotHostError extends Error {
  constructor() {
    super("Only the host can start the match");
    this.name = "NotHostError";
  }
}

export class NotEnoughPlayersError extends Error {
  constructor() {
    super("This table cannot start a match");
    this.name = "NotEnoughPlayersError";
  }
}

export class LobbyNotWaitingError extends Error {
  constructor() {
    super("This lobby is not waiting to start");
    this.name = "LobbyNotWaitingError";
  }
}

export class IllegalMatchActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IllegalMatchActionError";
  }
}

export class MatchPlayerNotSeatedError extends Error {
  constructor() {
    super("That player is not seated at this table");
    this.name = "MatchPlayerNotSeatedError";
  }
}
