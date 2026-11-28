import { InputSources, type InputSource, type InputVector } from './input-sources';

export interface CampaignInputGame {
  setTouchMove(x: number, z: number): void;
  setTouchAim(x: number, z: number, fire?: boolean): void;
  setTouchFire(on: boolean): void;
  inputShoot(): void;
  setPointerAimActive(active: boolean): void;
  setPointerPosition(x: number, y: number): void;
}

/** Pointer ownership preserves the game's world-coordinate raycast; analog
 * ownership continues to use a direction vector. */
export class CampaignInput {
  private aim: InputVector | null = null;
  private fire = false;
  private pointer = { x: 0, y: 0 };
  private sources: InputSources;

  constructor(private readonly game: CampaignInputGame) {
    this.sources = new InputSources({
      move: ({ x, z }) => game.setTouchMove(x, z),
      aim: (value, source) => {
        this.aim = source === 'mouse' ? null : value;
        game.setPointerAimActive(source === 'mouse');
        game.setTouchAim(this.aim?.x ?? 0, this.aim?.z ?? 0);
        game.setTouchFire(this.fire);
        if (!this.fire && this.aim) game.setTouchAim(this.aim.x, this.aim.z);
        if (source === 'mouse') game.setPointerPosition(this.pointer.x, this.pointer.y);
      },
      fire: (on) => {
        this.fire = on;
        game.setTouchFire(on);
        if (on) game.inputShoot();
        if (!on && this.aim) game.setTouchAim(this.aim.x, this.aim.z);
      },
    });
  }

  setMove(source: InputSource, x: number, z: number): void { this.sources.setMove(source, x, z); }
  setAim(source: InputSource, x: number, z: number): void { this.sources.setAim(source, x, z); }
  setFire(source: InputSource, on: boolean): void { this.sources.setFire(source, on); }
  clear(source: InputSource): void { this.sources.clear(source); }

  pointerActivity(x: number, y: number): void {
    this.pointer = { x, y };
    this.sources.setAim('mouse', 1, 0, true);
    this.game.setPointerPosition(x, y);
  }
}
