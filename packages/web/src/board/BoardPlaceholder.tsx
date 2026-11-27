import { BOARD_HEIGHT, BOARD_WIDTH } from "@rune-wars/shared";
import Phaser from "phaser";
import { useEffect, useRef } from "react";

const VIEW_WIDTH = 640;
const VIEW_HEIGHT = 520;
const CELL = 52;

class BoardScene extends Phaser.Scene {
  constructor() {
    super("board");
  }

  create(): void {
    const gridWidth = BOARD_WIDTH * CELL;
    const gridHeight = BOARD_HEIGHT * CELL;
    const originX = (VIEW_WIDTH - gridWidth) / 2;
    const originY = 46;

    this.add
      .text(VIEW_WIDTH / 2, 16, "Battlefield", {
        fontFamily: "Georgia, serif",
        fontSize: "22px",
        color: "#f4ecdf",
      })
      .setOrigin(0.5, 0);

    const grid = this.add.graphics();
    grid.fillStyle(0x241910, 1);
    grid.fillRect(originX, originY, gridWidth, gridHeight);
    grid.lineStyle(1, 0xd6b06c, 0.8);

    for (let x = 0; x <= BOARD_WIDTH; x += 1) {
      const lineX = originX + x * CELL;
      grid.lineBetween(lineX, originY, lineX, originY + gridHeight);
    }
    for (let y = 0; y <= BOARD_HEIGHT; y += 1) {
      const lineY = originY + y * CELL;
      grid.lineBetween(originX, lineY, originX + gridWidth, lineY);
    }

    this.add
      .text(VIEW_WIDTH / 2, originY + gridHeight + 14, "Host starts Crossroads Arena from the seats panel", {
        fontFamily: "Georgia, serif",
        fontSize: "14px",
        color: "#b5a694",
      })
      .setOrigin(0.5, 0);
  }
}

export function BoardPlaceholder() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent,
      width: VIEW_WIDTH,
      height: VIEW_HEIGHT,
      backgroundColor: "#120e0b",
      banner: false,
      audio: { noAudio: true },
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
      },
      scene: BoardScene,
    });

    return () => {
      game.destroy(true);
    };
  }, []);

  return <div ref={containerRef} className="board" data-testid="board" />;
}
