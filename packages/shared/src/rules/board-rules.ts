export const BOARD_WIDTH = 7;
export const BOARD_HEIGHT = 7;

export interface BoardCell {
  x: number;
  y: number;
}

export function isOnBoard(cell: BoardCell): boolean {
  return cell.x >= 0 && cell.y >= 0 && cell.x < BOARD_WIDTH && cell.y < BOARD_HEIGHT;
}

export function chebyshevDistance(from: BoardCell, to: BoardCell): number {
  return Math.max(Math.abs(from.x - to.x), Math.abs(from.y - to.y));
}

export function manhattanDistance(from: BoardCell, to: BoardCell): number {
  return Math.abs(from.x - to.x) + Math.abs(from.y - to.y);
}

export function isOrthogonalAdjacent(from: BoardCell, to: BoardCell): boolean {
  return manhattanDistance(from, to) === 1 && isOnBoard(from) && isOnBoard(to);
}

export function orthogonalNeighbors(origin: BoardCell): BoardCell[] {
  if (!isOnBoard(origin)) return [];
  return [
    { x: origin.x + 1, y: origin.y },
    { x: origin.x - 1, y: origin.y },
    { x: origin.x, y: origin.y + 1 },
    { x: origin.x, y: origin.y - 1 },
  ].filter(isOnBoard);
}

/** Cells a piece could step to. Combat resolution lives in match-rules. */
export function cellsWithin(origin: BoardCell, range: number): BoardCell[] {
  if (!isOnBoard(origin) || range < 1) return [];

  const cells: BoardCell[] = [];
  for (let y = 0; y < BOARD_HEIGHT; y += 1) {
    for (let x = 0; x < BOARD_WIDTH; x += 1) {
      const cell = { x, y };
      const distance = chebyshevDistance(origin, cell);
      if (distance > 0 && distance <= range) cells.push(cell);
    }
  }
  return cells;
}
