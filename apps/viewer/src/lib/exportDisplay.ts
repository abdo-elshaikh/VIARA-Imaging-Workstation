/**
 * exportDisplay.ts — per-pixel mapping for PNG export (P3 v0.2.0).
 *
 * The display pipeline (Cornerstone StackViewport) renders a VOI LUT
 * image through the VOI LUT sequence sampler over the current WW/WL
 * range — but PNG export used plain linear `mapPixelToDisplay`, so
 * export != display whenever a VOI LUT was present (P1 item 4
 * divergence). This module is the export side of the SAME mapping
 * the probe/ROI code uses (`transformMeasuredValue` step 1 + the VOI
 * step, minus RWVM — the display shows a gray, never a real-world
 * quantity, so RWVM is deliberately not applied here either):
 *
 *   raw pixel --(modality step)--> modality value
 *             --(VOI LUT present)--> sampleVoiLutDisplayValue (WW/WL domain)
 *             --(no VOI LUT)--> linear mapPixelToDisplay
 *
 * The modality step mirrors `transformMeasuredValue` exactly: when
 * the loader already rescaled the pixels (`alreadyRescaled`) or the
 * display hook already applied the Modality LUT in place
 * (`modalityLutApplied`), the raw value IS the modality value;
 * otherwise the validated Modality LUT is applied when present, else
 * the rescale (slope/intercept). Pure module: no Cornerstone imports,
 * no DOM, no I/O.
 */
import {
  evaluateLut,
  sampleVoiLutDisplayValue,
  type ParsedLut,
} from './lut';
import { mapPixelToDisplay, voiRange } from './windowing';

export interface ExportPixelTransformInput {
  /** Loader pre-scaled the pixels (preScale.scalingParameters present). */
  alreadyRescaled: boolean;
  /** The display hook already applied the Modality LUT in place. */
  modalityLutApplied?: boolean;
  modalityLut?: ParsedLut | null;
  voiLut?: ParsedLut | null;
  rescaleSlope?: number;
  rescaleIntercept?: number;
}

/**
 * Map one raw pixel value (as held in the loaded image's pixel
 * array) to an 8-bit display value [0..255] matching what the
 * viewport shows for that pixel under the given WW/WL. When no VOI
 * LUT is present this is exactly the old linear export mapping.
 */
export function mapPixelForExport(
  raw: number,
  windowWidth: number,
  windowCenter: number,
  input: ExportPixelTransformInput,
): number {
  let modalityValue = raw;
  if (!input.alreadyRescaled && !input.modalityLutApplied) {
    if (input.modalityLut?.valid) {
      modalityValue = evaluateLut(raw, input.modalityLut);
    } else {
      const slope = input.rescaleSlope ?? 1;
      const intercept = input.rescaleIntercept ?? 0;
      modalityValue = raw * slope + intercept;
    }
  }
  const voiLut = input.voiLut;
  if (voiLut?.valid) {
    return sampleVoiLutDisplayValue(
      modalityValue,
      voiLut,
      voiRange(windowWidth, windowCenter),
    );
  }
  return mapPixelToDisplay(modalityValue, windowWidth, windowCenter);
}
