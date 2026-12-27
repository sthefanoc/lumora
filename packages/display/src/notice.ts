import { CANVAS, CONTENT_WIDTH, insideInset, REGIONS } from './template.ts';
import { breakLines } from './text.ts';

export interface NoticeText {
  title: string;
  body: string;
}

/** Sizes in pixels. */
interface NoticeScale {
  title: { size: number; lineHeight: number };
  gap: number;
  body: { size: number; lineHeight: number };
}

const scale = (
  title: [number, number],
  gap: number,
  body: [number, number],
): NoticeScale => ({
  title: { size: title[0], lineHeight: title[1] },
  gap,
  body: { size: body[0], lineHeight: body[1] },
});

/** From large to small. The largest one that fits is used. */
const priorityScales = [
  scale([128, 148], 48, [88, 114]),
  scale([112, 130], 40, [76, 98]),
];
const regularScales = [
  scale([96, 112], 32, [68, 88]),
  scale([80, 94], 24, [56, 72]),
  scale([64, 76], 20, [48, 60]),
  scale([52, 60], 14, [42, 50]),
  scale([44, 50], 8, [40, 46]),
];

export interface NoticeLayout extends NoticeScale {
  titleLines: string[];
  bodyLines: string[];
  /** Text was cut because it does not fit at the smallest size. */
  overflows: boolean;
}

/** Height left for the text of a priority notice. */
export const PRIORITY_LABEL_HEIGHT = 160;
/** Eight lines of 46, enough for the widest venue name. */
export const PRIORITY_FOOTER_HEIGHT = 368;
const priorityHeight =
  insideInset(CANVAS.height) - PRIORITY_LABEL_HEIGHT - PRIORITY_FOOTER_HEIGHT;

/** @param regionHeight Height of the notice region, including its inset. */
export const layoutNotice = (notice: NoticeText, regionHeight: number) =>
  layout(notice, regularScales, insideInset(regionHeight));

export const layoutPriorityNotice = (notice: NoticeText) =>
  layout(notice, [...priorityScales, ...regularScales], priorityHeight);

/**
 * Whether a notice is too long for the normal, unexpanded region. The console
 * and the API reject such a notice with `text_overflow` (decision 0012).
 */
export const noticeOverflows = (notice: NoticeText): boolean =>
  layoutNotice(notice, REGIONS.notice).overflows;

function layout(
  { title, body }: NoticeText,
  scales: NoticeScale[],
  height: number,
): NoticeLayout {
  let smallest: NoticeLayout | undefined;
  for (const candidate of scales) {
    const result = {
      ...candidate,
      titleLines: breakLines(
        title,
        { weight: 700, size: candidate.title.size },
        CONTENT_WIDTH,
      ),
      bodyLines: breakLines(
        body,
        { weight: 400, size: candidate.body.size },
        CONTENT_WIDTH,
      ),
      overflows: false,
    };
    const used =
      result.titleLines.length * candidate.title.lineHeight +
      candidate.gap +
      result.bodyLines.length * candidate.body.lineHeight;
    if (used <= height) return result;
    smallest = result;
  }
  if (!smallest) throw new Error('Expected at least one scale');
  return cut(smallest, height);
}

/**
 * The API rejects text that overflows, so this is only a last resort for a
 * signed schedule from another source.
 */
function cut(layout: NoticeLayout, height: number): NoticeLayout {
  const fit = (lines: string[], count: number) =>
    lines.length <= count
      ? lines
      : [
          ...lines.slice(0, count - 1),
          `${[...lines[count - 1]!].slice(0, -1).join('')}…`,
        ];
  const { title, gap, body } = layout;
  const titleLines = fit(
    layout.titleLines,
    Math.floor((height - gap - body.lineHeight) / title.lineHeight),
  );
  const left = height - gap - titleLines.length * title.lineHeight;
  return {
    ...layout,
    titleLines,
    bodyLines: fit(layout.bodyLines, Math.floor(left / body.lineHeight)),
    overflows: true,
  };
}
