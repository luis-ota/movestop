export type InputSource = 'keyboard' | 'mouse' | 'touch' | 'controller';
export type InputVector = { x: number; z: number };
export interface IntentSink {
  move(value: InputVector): void;
  aim(value: InputVector | null, source: InputSource | null): void;
  fire(value: boolean): void;
}

/** Movement uses touch > controller > keyboard. Aim uses the most recently
 * changed nonzero source, falling back to the previous active source. Fire
 * is held while any source holds it. Releasing one source never clears another. */
export class InputSources {
  private moves = new Map<InputSource, InputVector>();
  private aims = new Map<InputSource, InputVector>();
  private firing = new Set<InputSource>();
  private move: InputVector = { x: 0, z: 0 };
  private aim: InputVector | null = null;
  private aimSource: InputSource | null = null;
  private fire = false;

  constructor(private readonly sink: IntentSink) {}

  setMove(source: InputSource, x: number, z: number): void {
    if (x || z) this.moves.set(source, { x, z });
    else this.moves.delete(source);
    const value = this.moves.get('touch') ?? this.moves.get('controller') ?? this.moves.get('keyboard') ?? { x: 0, z: 0 };
    if (value.x !== this.move.x || value.z !== this.move.z) {
      this.move = value;
      this.sink.move(value);
    }
  }

  setAim(source: InputSource, x: number, z: number, takeOwnership = false): void {
    const old = this.aims.get(source);
    if (!takeOwnership && old?.x === x && old.z === z) return;
    this.aims.delete(source);
    if (x || z) this.aims.set(source, { x, z });
    const entries = Array.from(this.aims.entries());
    const [owner, value] = entries[entries.length - 1] ?? [null, null];
    if (owner !== this.aimSource || value?.x !== this.aim?.x || value?.z !== this.aim?.z) {
      this.aim = value;
      this.aimSource = owner;
      this.sink.aim(value, owner);
    }
  }

  setFire(source: InputSource, on: boolean): void {
    if (on) this.firing.add(source);
    else this.firing.delete(source);
    const value = this.firing.size > 0;
    if (value !== this.fire) {
      this.fire = value;
      this.sink.fire(value);
    }
  }

  clear(source: InputSource): void {
    this.setMove(source, 0, 0);
    this.setAim(source, 0, 0);
    this.setFire(source, false);
  }
}
