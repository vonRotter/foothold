// Gamepad input (standard mapping). Polled every frame; turns sticks and buttons into the same
// actions the mouse and keyboard give. The left stick moves a tile cursor in steps that repeat
// while held, the right stick pans the camera, and each button press is reported once (the
// D-pad repeats while held, for walking through menus and the ability bar).

export type PadButton = 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'lt' | 'rt' | 'back' | 'start' | 'up' | 'down' | 'left' | 'right';

export interface PadHandlers {
  /** One step of the left stick, in screen directions: dx right, dy down (each -1, 0 or 1). */
  cursor(dx: number, dy: number): void;
  /** Right stick, already scaled by the frame time: right and forward on screen. */
  pan(right: number, forward: number): void;
  button(b: PadButton): void;
}

const NAMES: [number, PadButton][] = [
  [0, 'a'], [1, 'b'], [2, 'x'], [3, 'y'], [4, 'lb'], [5, 'rb'], [6, 'lt'], [7, 'rt'],
  [8, 'back'], [9, 'start'], [12, 'up'], [13, 'down'], [14, 'left'], [15, 'right'],
];
const REPEATS = new Set<PadButton>(['up', 'down', 'left', 'right']);
const DEAD = 0.35;
const FIRST = 0.28;
const AGAIN = 0.11;

export class Pad {
  /** True once any gamepad button or stick has been used; the HUD then shows pad hints. */
  active = false;
  private held = new Map<PadButton, number>();
  private stickDir = '';
  private stickT = 0;
  private last = performance.now();

  constructor(private h: PadHandlers) {
    const loop = () => {
      requestAnimationFrame(loop); // (first: an error in one press never ends the polling)
      this.poll();
    };
    requestAnimationFrame(loop);
    window.addEventListener('gamepaddisconnected', () => {
      this.held.clear();
      this.stickDir = '';
    });
  }

  private poll() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const list = [...pads].filter((p) => p && p.connected);
    // (some keyboards and receivers list themselves as a controller too, often first)
    const gp = list.find((p) => p!.mapping === 'standard') ?? list[0];
    if (!gp) return;

    for (const [i, name] of NAMES) {
      const b = gp.buttons[i];
      const down = !!b && (b.pressed || b.value > 0.5);
      const t = this.held.get(name);
      if (down && t === undefined) {
        this.held.set(name, 0);
        this.use();
        this.h.button(name);
      } else if (down && t !== undefined) {
        const nt = t + dt;
        this.held.set(name, nt);
        if (REPEATS.has(name) && nt > FIRST) {
          this.held.set(name, FIRST - AGAIN);
          this.h.button(name);
        }
      } else if (!down && t !== undefined) {
        this.held.delete(name);
      }
    }

    const lx = gp.axes[0] ?? 0;
    const ly = gp.axes[1] ?? 0;
    const mag = Math.hypot(lx, ly);
    if (mag > DEAD) {
      // Eight directions, so diagonals step diagonally.
      const a = Math.round(Math.atan2(ly, lx) / (Math.PI / 4)) * (Math.PI / 4);
      const dx = Math.round(Math.cos(a));
      const dy = Math.round(Math.sin(a));
      const dir = `${dx},${dy}`;
      if (dir !== this.stickDir) {
        this.stickDir = dir;
        this.stickT = 0;
        this.use();
        this.h.cursor(dx, dy);
      } else {
        this.stickT += dt;
        // Push further to step faster.
        const again = mag > 0.9 ? AGAIN * 0.7 : AGAIN;
        if (this.stickT > FIRST) {
          this.stickT = FIRST - again;
          this.h.cursor(dx, dy);
        }
      }
    } else {
      this.stickDir = '';
    }

    const rx = gp.axes[2] ?? 0;
    const ry = gp.axes[3] ?? 0;
    if (Math.hypot(rx, ry) > DEAD) {
      this.use();
      this.h.pan(rx * dt, -ry * dt);
    }
  }

  private use() {
    this.active = true;
  }
}
