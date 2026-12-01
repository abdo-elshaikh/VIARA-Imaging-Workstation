/**
 * annotationTokens.ts — annotation / segment colours (Wave 4, A4-19).
 *
 * Single source of truth for the colours that distinguish measurement
 * kinds in the viewport. They used to be hardcoded hex literals
 * scattered through Viewport.tsx (#00e5ff / #ffd166 / #3fb950 /
 * #ff7b72 / #d2a8ff) and SegmentationPanel.tsx, outside any token
 * system. They now live here, as a shared lib token (the alternative
 * the finding allows): SVG presentation attributes cannot read CSS
 * variables, so a TS token — not a CSS var — is what the overlays can
 * actually consume. The values are unchanged from the hardcoded ones
 * (no visual change), only their home moved.
 *
 * Colour is no longer the ONLY in-viewport differentiator either:
 * each kind also carries a dash pattern (ANNOTATION_DASH) and a short
 * kind tag (ANNOTATION_KIND_TAG) rendered on the overlay label, so a
 * measurement kind is identifiable without colour.
 */

export const ANNOTATION_COLORS = {
  /** Distance measurement — cyan. */
  distance: '#00e5ff',
  /** Angle / Cobb angle measurement — amber. */
  angle: '#ffd166',
  /** Bidirectional measurement — sky blue. */
  bidirectional: '#56d4dd',
  /** Ellipse / rectangle / polygon / freehand ROI — green. */
  roi: '#3fb950',
  /** Point annotation — red. */
  point: '#ff7b72',
  /** Free-text annotation — purple. */
  text: '#d2a8ff',
} as const;

export type AnnotationKind = keyof typeof ANNOTATION_COLORS;

/**
 * SVG stroke-dasharray per kind (undefined = solid). Distance is
 * solid, angle is dashed, ROI is dotted — a second, non-colour cue.
 * Point is a crosshair (no line to dash); text is a dot + label.
 */
export const ANNOTATION_DASH: Record<AnnotationKind, string | undefined> = {
  distance: undefined,
  angle: '7 3',
  bidirectional: '5 2',
  roi: '3 3',
  point: undefined,
  text: undefined,
};

/** Short kind tag rendered on each overlay label (A4-19). */
export const ANNOTATION_KIND_TAG: Record<AnnotationKind, string> = {
  distance: 'Dist',
  angle: 'Angle',
  bidirectional: 'BiDir',
  roi: 'ROI',
  point: 'Pt',
  text: '',
};

/**
 * Distinct overlay colours, cycled per segment (moved here from
 * SegmentationPanel.tsx — same values, same order, same cycling).
 */
export const SEGMENT_COLORS = [
  '#ff7b72',
  '#3fb950',
  '#00e5ff',
  '#ffd166',
  '#d2a8ff',
  '#ff9e64',
] as const;

export function segmentColor(index: number): string {
  return SEGMENT_COLORS[index % SEGMENT_COLORS.length];
}
