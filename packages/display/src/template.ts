/** Geometry of `portrait-v1` in pixels, as defined in docs/design.md. */

export const CANVAS = { width: 1080, height: 1920 } as const;

/** Share of the inset on each side of a region. */
const INSET = 0.05;

/** Region heights without expansion. */
export const REGIONS = {
  header: CANVAS.height * 0.1,
  media: CANVAS.height * 0.45,
  notice: CANVAS.height * 0.25,
  headlines: CANVAS.height * 0.12,
  quotes: CANVAS.height * 0.08,
} as const;

/** Width inside the inset, equal for all regions. */
export const CONTENT_WIDTH = CANVAS.width * (1 - 2 * INSET);

export const insideInset = (height: number) => height * (1 - 2 * INSET);
