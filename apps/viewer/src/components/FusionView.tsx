/**
 * FusionView.tsx — Milestone E3: a comparison/fusion view.
 *
 * Draws one axial slice of the FIXED (target) volume in grey and
 * resamples the MOVING (source) volume onto it through the rigid
 * transform (nearest neighbour, inverse mapping), tinted red, mixed
 * by the blend slider. Pure canvas 2D — no Cornerstone viewport.
 *
 * What it is: a visual aid for checking a rigid registration. What
 * it is not: a diagnostic fusion, a deformable registration, or a
 * claim that the images are aligned — the Frame of Reference check
 * in RegistrationPanel is the authority on whether alignment may be
 * assumed, and this view is labelled as an aid.
 */

import { useEffect, useRef } from 'react';
import type { RigidTransform } from '../lib/registration';
import type { Volume } from '../lib/volume';
import { computeFusionPixels } from '../lib/fusion';

interface Props {
  /** Fixed (target) volume — the slice shown is its axial slice. */
  fixedVolume: Volume;
  /** Moving (source) volume, resampled onto the fixed slice. */
  movingVolume: Volume;
  /** Rigid transform mapping moving -> fixed patient space. */
  transform: RigidTransform;
  /** Axial slice index in the fixed volume. */
  sliceIndex: number;
  /** 0 = fixed only, 1 = moving tint at full strength. */
  blend: number;
}

export default function FusionView({
  fixedVolume,
  movingVolume,
  transform,
  sliceIndex,
  blend,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // A3-07: the pixel math lives in lib/fusion.ts (pure, unit-tested
    // against an analytic ground truth) — this component only paints
    // the bytes it returns onto the canvas.
    const pixels = computeFusionPixels(
      fixedVolume,
      movingVolume,
      transform,
      sliceIndex,
      blend,
    );
    canvas.width = pixels.cols;
    canvas.height = pixels.rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(pixels.cols, pixels.rows);
    image.data.set(pixels.data);
    ctx.putImageData(image, 0, 0);
  }, [fixedVolume, movingVolume, transform, sliceIndex, blend]);

  return (
    <div className="fusion-view">
      <canvas
        ref={canvasRef}
        aria-label="Fusion view: registered moving image (red) over fixed image (grey)"
      />
      <div className="empty-note">
        Fusion — moving image in red over the fixed image in grey, axial
        slice {Math.min(Math.max(0, sliceIndex), fixedVolume.slices - 1) + 1} /{' '}
        {fixedVolume.slices}. Visual aid only, not diagnostic.
      </div>
    </div>
  );
}
