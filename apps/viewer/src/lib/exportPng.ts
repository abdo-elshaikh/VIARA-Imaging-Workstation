/**
 * exportPng.ts — PNG export of the active viewport's current image
 * (P3 v0.2.0 decomposition, Move 1).
 *
 * Moved byte-identically out of App.handleExportPng (Milestone F5):
 * rendered from the loader's pixels through the current VOI on a 2D
 * canvas — never a WebGL readback (no preserveDrawingBuffer) — with
 * the derivation metadata and the NON-DIAGNOSTIC label stamped in a
 * footer. The per-pixel mapping is mapPixelForExport
 * (lib/exportDisplay): the same modality + VOI-LUT-sampler mapping
 * the display uses, so export matches display when a VOI LUT is
 * present (linear WW/WL when there is none).
 *
 * The function takes everything it needs as explicit parameters so
 * App stays a thin wrapper; it performs the download side effect
 * itself (createObjectURL + anchor click) and reports failures
 * through setExportError, exactly as the in-App version did.
 * Characterization: completion/v020/p3/probes/p3-export-probe.mjs
 * (5/5) + p3-export-pixels.py (6/6) on the pre-move dist; re-run
 * after any change here.
 */
import { imageLoader } from '@cornerstonejs/core';
import {
  getSharedRenderingEngine,
  viewportIdForSlot,
} from './cornerstone';
import { MISSING_STUDY_UID, decodedPixelCountErrorForDicom, type ParsedDicom } from './dicom';
import {
  buildExportMetadata,
  canExport,
  embedPngTextChunks,
  exportLabel,
  exportMetadataEntries,
} from './export';
import { renderExportRgbaBuffer } from './colorPixel';
import { isModalityLutApplied } from './modalityLutDisplay';
import { guardAction, type ViewerMode } from './modes';
import type { AuditEventType } from './audit';
import type { SlotState } from './slots';

export interface ExportPngInput {
  /** The currently displayed image (App's currentImage). */
  image: ParsedDicom;
  /** Active slot state (VOI + polarity). */
  slotState: SlotState;
  /** Active slot index (for the live camera transform). */
  activeSlot: number;
  /** Viewer mode, for the pngExport guard (patient mode refuses). */
  mode: ViewerMode;
  recordAudit: (type: AuditEventType, studyInstanceUID: string, detail: string) => void;
  setExportError: (message: string | null) => void;
}

export async function exportActiveViewportPng(input: ExportPngInput): Promise<void> {
  const { image: currentImage, slotState: activeSlotState, activeSlot, mode, recordAudit, setExportError } = input;
  // B-17: PNG export is guarded — patient mode refuses (the old
  // code called canExport(true), a vacuous check that could never
  // refuse anything). An empty viewport is still refused by
  // canExport(hasImage) with an explicit message, never a blank PNG.
  const guard = guardAction(mode, 'pngExport');
  if (!guard.allowed) {
    setExportError(guard.reason);
    recordAudit(
      'error',
      currentImage?.studyInstanceUID ?? MISSING_STUDY_UID,
      `PNG export refused: ${guard.reason}`,
    );
    return;
  }
  if (!currentImage || !canExport(!!currentImage)) return;
  setExportError(null);
  try {
    const image = await imageLoader.loadImage(currentImage.imageId);
    const pixelData = image.getPixelData();
    const w = image.columns;
    const h = image.rows;
    if (!pixelData || w <= 0 || h <= 0) {
      throw new Error('No pixel data for the current image.');
    }
    // A2-01 backstop in the export path: never export a frame
    // whose decode returned the wrong number of pixels. RB-B-05:
    // validated against the DICOM header's SamplesPerPixel (from
    // the parsed image), not the loader's component count — a
    // mismatched JPEG reports 3 components for an SPP=1 file.
    const decodeError = decodedPixelCountErrorForDicom(
      image.rows,
      image.columns,
      currentImage.samplesPerPixel,
      currentImage.photometricInterpretation,
      image.numberOfComponents,
      pixelData.length,
    );
    if (decodeError) {
      throw new Error(`Cannot export this image: ${decodeError}`);
    }
    // A3-01: read the LIVE display transform (flip / rotation) from
    // the active viewport's camera at export time — the export must
    // show what the reader sees, not the untransformed frame. A
    // missing/unreadable viewport exports untransformed rather than
    // refusing: the transform is presentation, not the image.
    let flipHorizontal = false;
    let flipVertical = false;
    let rotation = 0;
    try {
      const vp = getSharedRenderingEngine().getViewport(
        viewportIdForSlot(activeSlot),
      ) as unknown as {
        getCamera?: () => {
          flipHorizontal?: boolean;
          flipVertical?: boolean;
          rotation?: number;
        };
        getRotation?: () => number;
      } | null | undefined;
      const cam = vp?.getCamera?.();
      flipHorizontal = !!cam?.flipHorizontal;
      flipVertical = !!cam?.flipVertical;
      rotation = vp?.getRotation?.() ?? cam?.rotation ?? 0;
    } catch {
      /* engine/viewport unavailable — export untransformed */
    }
    rotation = Number.isFinite(rotation)
      ? (((Math.round(rotation) % 360) + 360) % 360)
      : 0;
    const transformParts: string[] = [];
    if (rotation !== 0) transformParts.push(`rotation ${rotation}°`);
    if (flipHorizontal) transformParts.push('flip H');
    if (flipVertical) transformParts.push('flip V');
    const displayTransform =
      transformParts.length > 0 ? transformParts.join(', ') : undefined;
    // A 90°/270° rotation swaps the image dimensions; the output
    // image region (and the footer below it) uses the swapped size.
    const rotated = rotation === 90 || rotation === 270;
    const iw = rotated ? h : w;
    const ih = rotated ? w : h;
    const FOOTER_H = 120;
    const voi = activeSlotState.voi;
    // A3-13: the footer lines and the embedded PNG chunks are built
    // from the SAME input, so they can never disagree. The chunks
    // carry the provenance even if the footer is cropped off.
    const metadataInput = {
      studyUID: currentImage.studyInstanceUID,
      seriesUID: currentImage.seriesInstanceUID,
      sopUID: currentImage.sopInstanceUID,
      windowWidth: voi.windowWidth,
      windowCenter: voi.windowCenter,
      exportedAt: new Date(),
      displayTransform,
    };
    const metadata = buildExportMetadata(metadataInput);
    const lines = [...metadata.split('\n'), exportLabel()];
    // AUD-15: the footer must be at least as wide as its longest
    // line — on a 64 px image the UID lines used to run off the
    // right edge unreadably, so the provenance the export exists
    // to carry was lost. Measure with a scratch context and widen
    // the canvas; the image itself stays at its native width.
    let footerWidth = iw;
    const measureCtx = document.createElement('canvas').getContext('2d');
    if (measureCtx) {
      measureCtx.font = '13px monospace';
      for (const line of lines) {
        footerWidth = Math.max(
          footerWidth,
          Math.ceil(measureCtx.measureText(line).width) + 20,
        );
      }
    }
    // Base grayscale image at native size (VOI + polarity).
    const base = document.createElement('canvas');
    base.width = w;
    base.height = h;
    const baseCtx = base.getContext('2d');
    if (!baseCtx) throw new Error('2D canvas unavailable.');
    // P3 v0.2.0 (P1 item 4): the export mapping must match the
    // display. The old code applied the linear WW/WL map to the
    // raw pixel array and ignored a VOI LUT, so export != display
    // whenever one was present. mapPixelForExport is the same
    // modality + VOI-LUT-sampler mapping the probe/ROI code uses
    // (minus RWVM, which the display never applies either); with
    // no VOI LUT it is exactly the old linear mapping. The loaded
    // image's preScale record says whether the loader already
    // rescaled the pixels, and isModalityLutApplied says whether
    // the display hook already applied the Modality LUT in place
    // — both read from the image itself, never assumed.
    const imagePreScale = (
      image as unknown as {
        preScale?: { scalingParameters?: unknown };
      }
    ).preScale;
    const exportInput = {
      alreadyRescaled: !!imagePreScale?.scalingParameters,
      modalityLutApplied: isModalityLutApplied(pixelData),
      modalityLut: currentImage.modalityLut ?? null,
      voiLut: currentImage.voiLut ?? null,
      rescaleSlope: currentImage.rescaleSlope,
      rescaleIntercept: currentImage.rescaleIntercept,
    };
    const imgColorFlag = (image as unknown as { color?: boolean }).color;
    const voiLutApplied = !!currentImage.voiLut?.valid;
    const rgba = renderExportRgbaBuffer({
      pixelData,
      rows: h,
      columns: w,
      samplesPerPixel: currentImage.samplesPerPixel,
      photometricInterpretation: currentImage.photometricInterpretation,
      planarConfiguration: currentImage.planarConfiguration,
      numberOfComponents: image.numberOfComponents,
      alreadyConvertedToRgb: imgColorFlag === true,
      colorFlagFromLoader: imgColorFlag === true,
      invert: activeSlotState.invert,
      windowWidth: voi.windowWidth,
      windowCenter: voi.windowCenter,
      grayscaleInput: exportInput,
    });
    const imgData = baseCtx.createImageData(w, h);
    imgData.data.set(rgba);
    baseCtx.putImageData(imgData, 0, 0);
    const out = document.createElement('canvas');
    out.width = footerWidth;
    out.height = ih + FOOTER_H;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable.');
    // A3-01: composite the base image with the live display
    // transform. Cornerstone's convention (see geometry.ts
    // orientationMarkersForDisplay) is flips first, then a
    // clockwise rotation as seen on screen. Canvas rotate(+) is
    // clockwise as seen on screen, and canvas transforms compose
    // right-to-left, so rotate() then scale() applies the flips
    // first and the rotation second — exactly the display order.
    ctx.save();
    ctx.translate(iw / 2, ih / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.scale(flipHorizontal ? -1 : 1, flipVertical ? -1 : 1);
    ctx.drawImage(base, -w / 2, -h / 2);
    ctx.restore();
    ctx.fillStyle = '#111111';
    ctx.fillRect(0, ih, footerWidth, FOOTER_H);
    ctx.fillStyle = '#ffffff';
    ctx.font = '13px monospace';
    lines.forEach((line, i) => ctx.fillText(line, 10, ih + 20 + i * 15));
    await new Promise<void>((resolve, reject) => {
      out.toBlob((blob) => {
        if (!blob) {
          reject(new Error('PNG encoding failed.'));
          return;
        }
        // A3-13: embed the derivation metadata as PNG iTXt chunks
        // (in addition to the footer burned into the pixels) so it
        // survives cropping. A failure here is surfaced as an export
        // error, never a silently footer-only PNG.
        void blob
          .arrayBuffer()
          .then((buf) => {
            const stamped = embedPngTextChunks(
              new Uint8Array(buf),
              exportMetadataEntries(metadataInput),
            );
            const stampedBlob = new Blob([stamped], {
              type: 'image/png',
            });
            const url = URL.createObjectURL(stampedBlob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `viara-export-${currentImage.sopInstanceUID ?? 'image'}.png`;
            a.click();
            URL.revokeObjectURL(url);
            resolve();
          })
          .catch(reject);
      }, 'image/png');
    });
    recordAudit(
      'export',
      currentImage.studyInstanceUID ?? MISSING_STUDY_UID,
      `PNG export of ${currentImage.sopInstanceUID ?? 'image'} (WW ${voi.windowWidth} / WL ${voi.windowCenter}${voiLutApplied ? ', VOI LUT applied' : ''}).`,
    );
  } catch (err) {
    setExportError(err instanceof Error ? err.message : String(err));
  }
}
