/** Where the character stands on the desktop. */
export interface Point {
  x: number;
  y: number;
}

export interface Area extends Point {
  width: number;
  height: number;
}

export interface Screen {
  bounds: Area;
  /** The part the taskbar leaves free. */
  workArea: Area;
}

/** How tall the character's window is, as a share of the screen. */
export const SIZES = { small: 0.3, medium: 0.45, large: 0.65 } as const;
export type Size = keyof typeof SIZES;

/** Wide enough for a wave. The empty parts let clicks through. */
const SHAPE = 0.75;

/** What settings.json keeps. */
export interface Spot {
  hidden?: boolean;
  size?: Size;
  /** The middle of the window's bottom edge. The bottom right corner of the main screen if left out. */
  feet?: Point;
}

/** Read what may have been written by hand. What makes no sense is left out. */
export function readSpot(written: unknown): Spot {
  const { hidden, size, feet } = (written ?? {}) as Record<string, unknown>;
  const { x, y } = (feet ?? {}) as Record<string, unknown>;
  return {
    hidden: hidden === true,
    size: typeof size === "string" && Object.hasOwn(SIZES, size) ? (size as Size) : "medium",
    ...(Number.isFinite(x) && Number.isFinite(y) && { feet: { x: x as number, y: y as number } }),
  };
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** The window for a spot. It stays within reach when a screen is gone or has changed. The main screen comes first. */
export function place({ size = "medium", feet }: Spot, screens: Screen[]): Area {
  const distance = ({ bounds }: Screen) =>
    feet
      ? Math.hypot(
          feet.x - clamp(feet.x, bounds.x, bounds.x + bounds.width),
          feet.y - clamp(feet.y, bounds.y, bounds.y + bounds.height),
        )
      : 0;
  const { bounds, workArea } = screens.reduce((best, one) => (distance(one) < distance(best) ? one : best));
  const height = Math.round(workArea.height * SIZES[size]);
  // Even, so that its middle is a whole pixel.
  const width = 2 * Math.round((height * SHAPE) / 2);
  const right = workArea.x + workArea.width;
  const { x, y } = feet ?? { x: right - width / 2, y: workArea.y + workArea.height };
  // At least half of the character can always be seen.
  return {
    x: Math.round(clamp(x, workArea.x, right) - width / 2),
    y: Math.round(clamp(y, workArea.y + height / 2, bounds.y + bounds.height + height / 2) - height),
    width,
    height,
  };
}

export const feetOf = ({ x, y, width, height }: Area): Point => ({ x: Math.round(x + width / 2), y: y + height });
