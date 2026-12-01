# Phase D — Cornerstone3D 5.24.0 Volume / MPR / 3D API research

**Date:** 2026-12-01
**Scope:** READ-ONLY research. No code was run, built, installed, or changed.
No file under `references/VIARA-RCMS/` was touched.
**Source of truth:** the packages already installed in
`apps/viewer/node_modules/@cornerstonejs/` — `core`, `tools`,
`dicom-image-loader`, all pinned **5.24.0** (MIT, per each package's
`package.json`), plus `@kitware/vtk.js@36.4.1` (BSD-3-Clause, a
dependency of `@cornerstonejs/core`).
**Status:** RESEARCH ONLY. Nothing in this note has been executed in a
browser. All runtime behaviour (first MPR render, GPU vs headless,
memory) is still NOT_VERIFIED.

**Evidence key**

- **VERIFIED_FROM_INSTALLED_PACKAGE** — read directly from a `.d.ts` /
  `.js` / `package.json` file under `apps/viewer/node_modules/`. The
  file path is cited in every case.
- **NOT_VERIFIED** — could not be established from the installed files
  (e.g. needs a browser run, or the package is not installed here).

Paths below are relative to
`apps/viewer/node_modules/@cornerstonejs/` unless stated otherwise.

---

## 1. Volume viewport types, volume creation, and imageId schemes

### 1.1 Viewport types — VERIFIED_FROM_INSTALLED_PACKAGE

There is **no viewport type literally called "MPR"**. MPR is a
`VolumeViewport` (`ViewportType.ORTHOGRAPHIC`, `"orthographic"`) whose
camera is pointed along the axial / coronal / sagittal axis; 3D is a
separate viewport type. The registry is in
`core/dist/esm/RenderingEngine/helpers/viewportTypeToViewportClass.js`
(`registerCoreViewportTypes`):

| `ViewportType` enum (`core/dist/esm/enums/ViewportType.d.ts`) | String | Class |
|---|---|---|
| `STACK` | `"stack"` | `StackViewport` (current MVP) |
| `ORTHOGRAPHIC` | `"orthographic"` | `VolumeViewport` — **MPR** (planar reformat) |
| `PERSPECTIVE` | `"perspective"` | `VolumeViewport` (perspective camera) |
| `VOLUME_3D` | `"volume3d"` | `VolumeViewport3D` (legacy 3D, `RenderingEngine/VolumeViewport3D.js`) |
| `VOLUME_3D_NEXT` | `"volume3dNext"` | `GenericViewport/Volume3D/viewport3D.js` (new generic-pipeline 3D; `VOLUME_3D` requested against it resolves to `VolumeViewport3DLegacyAdapter`) |
| `PLANAR_NEXT` | `"planarNext"` | `PlanarViewport` (generic pipeline; `STACK`/`ORTHOGRAPHIC` requested against it resolve to `PlanarViewportLegacyAdapter`) |

`VolumeViewport` class — `core/dist/esm/RenderingEngine/VolumeViewport.d.ts`.
`BaseVolumeViewport` (shared base: VOI, properties, `setVolumes`,
camera) — `core/dist/esm/RenderingEngine/BaseVolumeViewport.d.ts`.
Both are exported from the package root:
`core/dist/esm/index.d.ts` exports `VolumeViewport`,
`LegacyVolumeViewport3D`, `VolumeViewport3D`, `GenericVolumeViewport3D`,
`BaseVolumeViewport`.

Enabling an MPR viewport is the same `RenderingEngine.enableElement`
call the app already uses for stack viewports, with
`type: ViewportType.ORTHOGRAPHIC` and an `orientation` in
`defaultOptions` (see §3).

### 1.2 Creating a volume and setting it on a viewport — VERIFIED_FROM_INSTALLED_PACKAGE

Import path: everything below is exported from the package root
`@cornerstonejs/core`, or from the `volumeLoader` namespace
(`core/dist/esm/loaders/volumeLoader.d.ts`, re-exported as `volumeLoader`
from `@cornerstonejs/core`).

```ts
import {
  volumeLoader,          // namespace: createAndCacheVolume, createLocalVolume, ...
  setVolumesForViewports,
  Enums,
} from '@cornerstonejs/core';

// 1. Build / fetch a volume (see §1.3 / §2 for which function).
const volumeId = 'cornerstoneStreamingImageVolumeLoader:my-study-series-1';
const volume = await volumeLoader.createAndCacheVolume(volumeId, { imageIds });
//    — or, if every image is already in the image cache:
// const volume = volumeLoader.createAndCacheVolumeFromImagesSync(volumeId, imageIds);
//    — or, from raw voxel data you already hold:
// const volume = volumeLoader.createLocalVolume(volumeId, { metadata, dimensions, spacing, origin, direction, scalarData });

// 2. Streaming volumes load lazily; start the load explicitly.
volume.load();

// 3. Put it on one or more viewports.
await setVolumesForViewports(renderingEngine, [{ volumeId }], [viewportId]);
//    — equivalent per-viewport call:
// await viewport.setVolumes([{ volumeId }]);   // VolumeViewport.setVolumes / BaseVolumeViewport.setVolumes
//    — add without replacing: viewport.addVolumes([{ volumeId }]);
```

Key signatures (`core/dist/esm/loaders/volumeLoader.d.ts`):

```ts
loadVolume(volumeId: string, options?: VolumeLoaderOptions): Promise<IImageVolume>;
createAndCacheVolume(volumeId: string, options?: VolumeLoaderOptions): Promise<IImageVolume | IStreamingImageVolume>;
createAndCacheVolumeFromImages(volumeId: string, imageIds: string[]): Promise<IImageVolume>;
createAndCacheVolumeFromImagesSync(volumeId: string, imageIds: string[]): IImageVolume;
createLocalVolume(volumeId: string, options?: LocalVolumeOptions): IImageVolume;
registerVolumeLoader(scheme: string, volumeLoader: VolumeLoaderFn): void;
registerUnknownVolumeLoader(volumeLoader: VolumeLoaderFn): VolumeLoaderFn | undefined;
getUnknownVolumeLoaderSchema(): string; // returns the default loader's function name
```

where

```ts
interface VolumeLoaderOptions { imageIds: string[]; progressiveRendering?: boolean; ijkDecimation?: [number, number, number]; }
interface LocalVolumeOptions {
  metadata: Metadata; dimensions: Point3; spacing: Point3; origin: Point3;
  direction: Mat3; scalarData?: PixelDataTypedArray; imageIds?: string[];
  referencedImageIds?: string[]; referencedVolumeId?: string;
  preventCache?: boolean; targetBuffer?: { type: PixelDataTypedArrayString };
}
```

`IVolumeInput` (`core/dist/esm/types/IVolumeInput.d.ts`) — what
`setVolumes` takes:

```ts
type IVolumeInput = {
  volumeId: string; actorUID?: string; visibility?: boolean;
  callback?: (params: { volumeActor: VolumeActor; volumeId: string }) => unknown;
  blendMode?: BlendModes; slabThickness?: number; [key: string]: unknown;
};
```

`setVolumes` throws if the volume is not in the cache
(`core/dist/esm/RenderingEngine/VolumeViewport.js`, `setVolumes`:
`` `imageVolume with id: ${volumeId} does not exist` ``), so the
volume must be created/cached **before** `setVolumes` is called.
`setVolumesForViewports` (`core/dist/esm/RenderingEngine/helpers/setVolumesForViewports.d.ts`)
is the multi-viewport helper:
`setVolumesForViewports(renderingEngine, volumeInputs, viewportIds, immediateRender?, suppressEvents?)`.

Volume-id scheme: `createAndCacheVolume` dispatches on the part of
`volumeId` before the first `:` (`loadVolumeFromVolumeLoader` in
`core/dist/esm/loaders/volumeLoader.js`). A registered scheme wins;
anything else falls through to the **unknown volume loader**, whose
default is the built-in `cornerstoneStreamingImageVolumeLoader`
(`let unknownVolumeLoader = cornerstoneStreamingImageVolumeLoader;`,
same file). `getUnknownVolumeLoaderSchema()` returns that function's
name, i.e. the canonical scheme is
`cornerstoneStreamingImageVolumeLoader:<id>`. A bare UUID with no
`:` also falls through to the unknown loader, so a plain id works too.

There is also a one-call helper for converting the existing stack
viewport in place — `utilities/convertStackToVolumeViewport`
(`core/dist/esm/utilities/convertStackToVolumeViewport.d.ts`):

```ts
import { utilities } from '@cornerstonejs/core';
const volumeViewport = await utilities.convertStackToVolumeViewport({
  viewport, // the current IStackViewport
  options: { volumeId, viewportId, background, orientation }, // all optional
});
```

It re-enables the same element as `ViewportType.ORTHOGRAPHIC`,
calls `createAndCacheVolume(volumeId, { imageIds })` with the stack's
imageIds, calls `volume.load()`, then `setVolumesForViewports`, and
restores the previous view presentation/reference. Quirk (verified in
`core/dist/esm/utilities/convertStackToVolumeViewport.js`): the
scheme-prefixing guard is `if (volumeId.split(':').length === 0)` —
`String.split` never returns an empty array, so the guard never fires;
harmless, because a schemeless id already falls through to the default
streaming loader.

### 1.3 What imageId scheme feeds a volume — VERIFIED_FROM_INSTALLED_PACKAGE, with one precondition flagged

**The app's local imageIds are `dicomfile:<n>`, not `wadouri:<n>`.**
`dicom-image-loader/dist/esm/imageLoader/wadouri/fileManager.js`:

```js
function add(file) { const fileIndex = files.push(file); return `dicomfile:${fileIndex - 1}`; }
```

`apps/viewer/src/lib/dicom.ts` calls `wadouri.fileManager.add(file)`
and stores the returned id; the header comment in that file and in the
app README saying `wadouri:<file-id>` is stale — the real ids are
`dicomfile:0`, `dicomfile:1`, … All three schemes (`dicomweb`,
`wadouri`, `dicomfile`) are registered to the same loader by
`dicom-image-loader/dist/esm/imageLoader/wadouri/register.js`
(`registerImageLoader('dicomfile', loadImageFromNaturalizedMetadata)`),
so `dicomfile:` ids load through the normal `loadImage` path.

**Volume geometry is derived from Cornerstone metadata, not from the
app's dicom-parser tags.** `generateVolumePropsFromImageIds`
(`core/dist/esm/utilities/generateVolumePropsFromImageIds.js`) reads
`imagePixelModule` / `imagePlaneModule` / `generalSeriesModule` via
`metaData.get(...)` for the first image (`makeVolumeMetadata.js`),
sorts by IPP projected on the slice normal
(`sortImageIdsAndGetSpacing.js`), and computes
`spacing = [PixelSpacing[1], PixelSpacing[0], zSpacing]`,
`dimensions = [Columns, Rows, numFrames]`,
`direction = [rowCosine, colCosine, scanAxisNormal]`. The data type is
chosen from BitsAllocated / PixelRepresentation / rescale range
(`Uint8Array` / `Uint16Array` / `Int16Array` / `Float32Array`).

**Precondition — metadata must already be available for the imageIds
before a volume is built.** The metadata providers are populated when
an image is loaded: `loadImageFromNaturalizedMetadata`
(`dicom-image-loader/dist/esm/imageLoader/wadouri/loadImage.js`)
calls `addDicomPart10Instance(baseImageId, arrayBuffer)`, which
registers the naturalized metadata. The app's own dicom-parser pass
does **not** feed Cornerstone's metadata provider. Consequences,
verified from the code paths:

- The built-in streaming loader prefetches images **only when the
  scheme is `wadouri`** (`core/dist/esm/loaders/cornerstoneStreamingImageVolumeLoader.js`:
  `if (options.imageIds[0].split(':')[0] === 'wadouri')` — prefetch
  first / middle / last). For `dicomfile:` ids there is no prefetch,
  and `generateVolumePropsFromImageIds` runs immediately.
- `sortImageIdsAndGetSpacing.js` / `calculateSpacingBetweenImageIds.js`
  likewise branch on `wadouri`: the `wadouri` branch only needs
  metadata for the first and middle images (and throws
  `'Incomplete metadata required for volume construction.'` if the
  middle image's metadata is missing); the **non-`wadouri` branch —
  which is the branch `dicomfile:` takes — calls `metaData.get` for
  **every** imageId to sort by distance**.
- `createAndCacheVolumeFromImagesSync` (the "already loaded" path)
  calls `generateVolumePropsFromImageIds` directly with no loading at
  all, so it also needs the metadata present.

So the safe integration order for local files is: **load every slice
once through `loadImage` / `cache` (or at least trigger the loader so
the naturalized metadata is registered) before calling
`createAndCacheVolume` / `createAndCacheVolumeFromImagesSync`.**
Whether `metaData.get` returns `undefined` (and then
`makeVolumeMetadata` throws on destructuring) vs. throwing itself was
**NOT_VERIFIED** from the installed files — the exact failure mode
needs one browser run. Do not assume volume creation works on
never-loaded `dicomfile:` ids.

Other hard requirements visible in the code: all slices must share one
IOP / PixelSpacing / Rows / Columns (geometry is taken from the first
image only); z-spacing is derived from IPP differences, falling back
to SpacingBetweenSlices → SliceThickness → in-plane pixel spacing →
1 mm (`calculateSpacingBetweenImageIds.js`). Single-slice series get
`zSpacing` from SliceThickness / SpacingBetweenSlices / pixel spacing /
1 mm — an MPR of a single slice is therefore degenerate but does not
throw. Mixed-geometry series (the app currently sorts geometry-less
images last) are **NOT_VERIFIED** for volume creation — expect a throw
or garbage spacing; validate/filter in the UI workstream.

### 1.4 Cache / cleanup APIs — VERIFIED_FROM_INSTALLED_PACKAGE

`cache.getVolume(volumeId)`, `cache.putVolumeSync(volumeId, volume)`,
`cache.getVolumeLoadObject(volumeId)` — `core/dist/esm/cache/cache.d.ts`.
A streaming volume is destroyed via the `decache` callback returned
by its loader, or `volume.destroy()`; `ImageVolume` exposes
`voxelManager` and `getScalarData()`. Volume removal from a viewport:
`BaseVolumeViewport.removeVolumeActors(actorUIDs, immediate?)`.

---

## 2. Is `@cornerstonejs/streaming-image-volume-loader` needed?

### Answer: NO — not for MPR from local files, and not for DICOMweb either, in 5.24.0. — VERIFIED_FROM_INSTALLED_PACKAGE

- The package `@cornerstonejs/streaming-image-volume-loader` is
  **not installed** in `apps/viewer/node_modules/` (the
  `@cornerstonejs/` directory contains only `calculate-suv`,
  `codec-*`, `core`, `dicom-image-loader`, `jpeg-lossless-decoder-js`,
  `metadata`, `tools`, `utils`), and **nothing in the installed
  `core` 5.24.0 depends on it**: `core/package.json` dependencies are
  `@cornerstonejs/utils@5.24.0`, `@kitware/vtk.js@36.4.1`,
  `comlink`, `gl-matrix`, `loglevel` — no streaming-image-volume-loader.
- The streaming volume loader **already lives inside `@cornerstonejs/core`**:
  `core/dist/esm/loaders/cornerstoneStreamingImageVolumeLoader.js`,
  exported from the package root as `cornerstoneStreamingImageVolumeLoader`
  and from `core/dist/esm/loaders/index.d.ts`. It is also the **default
  unknown volume loader** (`loaders/volumeLoader.js`), so
  `volumeLoader.createAndCacheVolume(volumeId, { imageIds })` uses it
  with no extra install and no registration.
- It is scheme-agnostic in the loading path: it calls core `loadImage`
  for each imageId through the image-load pool
  (`BaseStreamingImageVolume` / `StreamingImageVolume`,
  `core/dist/esm/cache/classes/`), so any registered image-loader
  scheme works — `dicomfile:` (local files), `wadouri:`, `wadors:`
  (via the dicom-image-loader's wadors loader). The only
  scheme-specific behaviour is the `wadouri` prefetch optimisation
  (§1.3).
- `decimatedVolumeLoader` (`core/dist/esm/loaders/decimatedVolumeLoader.d.ts`)
  is a second built-in loader with the same `{ promise, cancel, decache }`
  shape, adding `ijkDecimation` for down-sampled preview volumes.

**Therefore: do not install `@cornerstonejs/streaming-image-volume-loader`.**
Its licence, registry status, and requirements are **NOT_VERIFIED**
(it is not present in this tree, and this note does not guess from
training knowledge) — and the question is moot for Milestone D, because
the functionality it historically provided is built into core 5.24.0.
If a future requirement ever names that package explicitly, re-check
its npm page / licence at that point; do not add it speculatively.

### Exact API for a local volume without it — VERIFIED_FROM_INSTALLED_PACKAGE

```ts
import { volumeLoader, Enums } from '@cornerstonejs/core';

// A) Streaming (recommended for real series: slices load on demand,
//    progressive rendering; the volume object exists immediately).
const volumeId = 'cornerstoneStreamingImageVolumeLoader:ct-series-1';
const volume = await volumeLoader.createAndCacheVolume(volumeId, {
  imageIds,                       // string[] — dicomfile:0, dicomfile:1, ...
  progressiveRendering: true,     // optional; boolean | IRetrieveConfiguration
});
volume.load();                    // start fetching slices

// B) Synchronous, from images already in the image cache.
//    Returns IImageVolume immediately; throws if metadata is missing (§1.3).
const volumeB = volumeLoader.createAndCacheVolumeFromImagesSync(volumeId, imageIds);
//    Async twin (loads any uncached images first, then delegates to B):
// const volumeB2 = await volumeLoader.createAndCacheVolumeFromImages(volumeId, imageIds);

// C) From raw voxel data you already hold (e.g. a resampled / derived volume).
const volumeC = volumeLoader.createLocalVolume(volumeId, {
  metadata,                       // Metadata (imagePixelModule etc.)
  dimensions: [256, 256, 120],    // [columns, rows, slices]
  spacing: [0.5, 0.5, 1.0],
  origin: [-64, -64, -60],
  direction: [1,0,0, 0,1,0, 0,0,1],
  scalarData: new Int16Array(256 * 256 * 120), // optional; default Float32Array
});
```

Note on (A): `createAndCacheVolume` returns `IImageVolume |
IStreamingImageVolume`; the object returned for the default loader is a
`StreamingImageVolume` (`core/dist/esm/cache/classes/StreamingImageVolume.d.ts`:
`getScalarData()`, `getImageLoadRequests(priority)`,
`getImageIdsToLoad()`). Completion is signalled by the
`IMAGE_VOLUME_LOADING_COMPLETED` event and by `loadStatus.loaded`
(`BaseStreamingImageVolume`); partial renders happen as frames arrive
when `progressiveRendering` / `autoRenderOnLoad` is on.

---

## 3. MPR crosshairs, linked viewports, camera orientation, slab / MIP / MinIP / AvgIP

### 3.1 Orientation — VERIFIED_FROM_INSTALLED_PACKAGE

`OrientationAxis` (`core/dist/esm/enums/OrientationAxis.d.ts`):

```ts
enum OrientationAxis {
  AXIAL = 'axial', CORONAL = 'coronal', SAGITTAL = 'sagittal',
  ACQUISITION = 'acquisition',
  AXIAL_REFORMAT = 'axial_reformat', CORONAL_REFORMAT = 'coronal_reformat',
  SAGITTAL_REFORMAT = 'sagittal_reformat', REFORMAT = 'reformat',
}
```

Camera values (`core/dist/esm/constants/mprCameraValues.js`, frozen):

```ts
axial:    { viewPlaneNormal: [0, 0, -1], viewUp: [0, -1, 0], viewRight: [1, 0, 0] },
sagittal: { viewPlaneNormal: [1, 0, 0],  viewUp: [0, 0, 1],  viewRight: [0, 1, 0] },
coronal:  { viewPlaneNormal: [0, -1, 0], viewUp: [0, 0, 1],  viewRight: [1, 0, 0] },
```

How orientation is applied (verified in
`core/dist/esm/RenderingEngine/VolumeViewport.js`):

- At enable time: `defaultOptions: { orientation }` on
  `enableElement`. If `orientation` is `ACQUISITION`, the view plane
  is the acquisition plane (from the volume `direction`: normal =
  `-direction[6..8]`, up = `-direction[3..5]` —
  `_setViewPlaneToAcquisitionPlane`). If it ends in `_reformat`, the
  plane is computed from the volume direction via `calculateCameraPosition`
  (`_setViewPlaneToReformatOrientation`).
- At runtime: `viewport.setOrientation(orientation, immediate = true, suppressEvents = false)`.
  Plain `AXIAL`/`CORONAL`/`SAGITTAL` use the fixed `MPR_CAMERA_VALUES`;
  `*_REFORMAT` variants recompute the vectors from the volume's own
  direction cosines (`getCameraVectors(viewport, { useViewportNormal: true, orientation })`);
  `ACQUISITION` restores the acquisition plane; `REFORMAT` keeps the
  current normal. `setOrientation` also accepts explicit
  `{ viewPlaneNormal, viewUp }` orientation vectors
  (`OrientationVectors`).
- `viewport.setCamera({ viewPlaneNormal, viewUp, focalPoint, position })`
  is the low-level equivalent (`ICamera`, `BaseVolumeViewport`).
- `viewport.jumpToWorld(worldPos)` moves the focal point along the
  view-plane normal to a world point (clamped to the volume bounds) —
  the primitive the crosshairs tool uses to jump the other viewports.

### 3.2 CrosshairsTool — VERIFIED_FROM_INSTALLED_PACKAGE

`@cornerstonejs/tools`, `tools/dist/esm/tools/CrosshairsTool.d.ts`,
exported from the tools root (`tools/dist/esm/index.js`).

```ts
import { CrosshairsTool, addTool } from '@cornerstonejs/tools';
// addTool(CrosshairsTool) once; then per tool group:
// toolGroup.addTool(CrosshairsTool.toolName, { ...config });
// toolGroup.setToolActive(CrosshairsTool.toolName, { bindings: [{ mouseButton: 1 }] });
```

Behaviour verified from `tools/dist/esm/tools/CrosshairsTool.js`:

- One shared annotation across all viewports in the tool group(s):
  `toolCenter: Point3` (world/LPS), `activeViewportIds`, per-viewport
  reference lines. Dragging the centre in one viewport calls
  `jumpToWorld`-equivalent logic (`_jump`) on the others, so the three
  MPR planes stay synchronised on the same world point. `setToolCenter(toolCenter, suppressEvents?)`
  and `resetCrosshairs()` are public methods.
- Slab-thickness handles are built in: the annotation data carries
  `handles.slabThicknessPoints`; config defaults
  (`filterActorUIDsToSetSlabThickness: []`,
  `slabThicknessBlendMode: Enums.BlendModes.MAXIMUM_INTENSITY_BLEND`)
  mean dragging the slab handles changes slab thickness on the
  referenced viewports and renders that slab as MIP by default.
  `CrosshairsTool.setSlabThickness(viewport, slabThickness)` is public.
- `computeToolCenter()` / `_computeToolCenter(viewportsInfo)` derives
  the initial centre from the viewports' cameras (centre of the common
  field of view). The tool subscribes to `VOLUME_VIEWPORT_NEW_VOLUME`
  per viewport (`_subscribeToViewportNewVolumeSet`).

Caveat: the crosshairs annotation only links viewports that share a
tool group / are registered in the same `CrosshairsTool` instance's
viewport set, and only viewports showing the **same volume /
FrameOfReferenceUID** produce meaningful linked jumps. Whether the
tool works across *separate* tool groups (the app currently creates
one tool group per layout slot) is **NOT_VERIFIED** from the installed
files — the UI workstream must either put the three MPR viewports in
one tool group for the crosshairs tool or verify multi-group linking
in a browser run. `ReferenceLinesTool` and `SliceIntersectionTool`
(same directory, also exported) are the lighter alternatives:
reference lines only, no shared centre/slab handles.

### 3.3 Synchronizers — VERIFIED_FROM_INSTALLED_PACKAGE

`@cornerstonejs/tools`, `tools/dist/esm/synchronizers/index.d.ts`:

```ts
import {
  createCameraPositionSynchronizer,
  createVOISynchronizer,
  createZoomPanSynchronizer,
  createImageSliceSynchronizer,   // aliased: createStackImageSynchronizer
  createSlabThicknessSynchronizer,
  createPresentationViewSynchronizer,
} from '@cornerstonejs/tools';
```

Each is `createXSynchronizer(synchronizerName: string): Synchronizer`
(one per name; e.g. `tools/dist/esm/synchronizers/synchronizers/createCameraPositionSynchronizer.d.ts`).
Usage pattern (from the synchronizer callback files in the same
directory — `cameraSyncCallback`, `voiSyncCallback`,
`slabThicknessSyncCallback`, `zoomPanSyncCallback`,
`imageSliceSyncCallback`): create the synchronizer, add the target
viewports with `synchronizer.add(viewport)` / `add({ renderingEngineId, viewportId })`
(signature **NOT_VERIFIED** in detail — read
`tools/dist/esm/store/SynchronizerManager/Synchronizer.d.ts` before
coding), enable it, and camera / VOI / slab changes propagate.
For MPR the useful set is: camera-position (linked pan/rotate),
VOI (shared WW/WL), slab-thickness, and image-slice (scroll sync).
Crosshairs already handles the centre jump; synchronizers handle the
rest. Which combination the UI workstream picks is a design decision,
not an API constraint.

### 3.4 Slab thickness and MIP / MinIP / AvgIP — VERIFIED_FROM_INSTALLED_PACKAGE

`BlendModes` (`core/dist/esm/enums/BlendModes.d.ts`):

```ts
enum BlendModes {
  COMPOSITE,                    // 0 — plain slice / DVR composite
  MAXIMUM_INTENSITY_BLEND,      // MIP
  MINIMUM_INTENSITY_BLEND,      // MinIP
  AVERAGE_INTENSITY_BLEND,      // AvgIP
  LABELMAP_EDGE_PROJECTION_BLEND,
}
```

Controls, all on `VolumeViewport` / `BaseVolumeViewport`:

```ts
import { Enums } from '@cornerstonejs/core';

// Slab thickness in mm (clamped below to MINIMUM_SLAB_THICKNESS = 0.05 mm).
viewport.setSlabThickness(10);            // VolumeViewport.setSlabThickness(slabThickness, filterActorUIDs?)
viewport.resetSlabThickness();            // back to 0.05 mm
viewport.getSlabThickness();              // BaseVolumeViewport

// Projection mode. Note: setBlendMode lives on the VTK mapper.
viewport.setBlendMode(Enums.BlendModes.MAXIMUM_INTENSITY_BLEND); // MIP
viewport.setBlendMode(Enums.BlendModes.MINIMUM_INTENSITY_BLEND); // MinIP
viewport.setBlendMode(Enums.BlendModes.AVERAGE_INTENSITY_BLEND); // AvgIP
viewport.setBlendMode(Enums.BlendModes.COMPOSITE);               // back to plain
viewport.getBlendMode(filterActorUIDs?);

// Same two knobs as viewport properties (applied at setVolumes time too):
await viewport.setVolumes([{ volumeId, blendMode: Enums.BlendModes.MAXIMUM_INTENSITY_BLEND, slabThickness: 10 }]);
viewport.setProperties({ slabThickness: 10, preset: 'CT-MIP' }); // VolumeViewportProperties
viewport.setDefaultProperties({ slabThickness: 10 });            // per-volume defaults
```

Implementation verified in `core/dist/esm/RenderingEngine/VolumeViewport.js`:
`setSlabThickness` stores `actorEntry.slabThickness` per vtkVolume
actor and calls `updateClippingPlanesForActors(camera)` — the slab is
implemented as **two VTK clipping planes** straddling the focal point
(`setOrientationOfClippingPlanes`, created in `resetCamera` if absent),
not as a separate render pass. `setBlendMode` calls
`mapper.setBlendMode?.(blendMode)` on each actor's VTK mapper and
records `actorEntry.blendMode`. `RENDERING_DEFAULTS`
(`core/dist/esm/constants/rendering.js`):
`MINIMUM_SLAB_THICKNESS: 5e-2`, `MAXIMUM_RAY_DISTANCE: 1e6`.

### 3.5 VOI / windowing on a volume viewport — VERIFIED_FROM_INSTALLED_PACKAGE

`BaseVolumeViewport.setProperties({ voiRange, VOILUTFunction, useVOILUTSequence, invert, colormap, preset, interpolationType, slabThickness, sampleDistanceMultiplier, sharpening, smoothing }, volumeId?, suppressEvents?)`
(`BaseVolumeViewport.d.ts`). `voiRange: { lower, upper }` is the
WW/WL equivalent (`setVOI(voiRange, volumeId)` is private in the
`.d.ts` but reachable through `setProperties`). Default VOI comes from
the volume metadata's VOI LUT (`setDefaultVolumeVOI` helper). A
`preset` is a named 3D transfer-function preset (see §4), not a WW/WL
preset — do not confuse it with the stack viewport's WW/WL presets.

---

## 4. Basic 3D volume rendering

### 4.1 API — VERIFIED_FROM_INSTALLED_PACKAGE

3D rendering is a `VolumeViewport` of type `VOLUME_3D` / `VOLUME_3D_NEXT`
with the **same volume** as MPR — no separate volume build step:

```ts
import { Enums } from '@cornerstonejs/core';

renderingEngine.enableElement({
  viewportId: 'viara-3d',
  type: Enums.ViewportType.VOLUME_3D,       // legacy: VolumeViewport3D
  // type: Enums.ViewportType.VOLUME_3D_NEXT, // new generic pipeline
  element,
  defaultOptions: { background: [0, 0, 0] },
});
const viewport = renderingEngine.getViewport('viara-3d');
await viewport.setVolumes([{ volumeId }]);  // same volumeId as the MPR viewports
viewport.setProperties({ preset: 'CT-Bone' }); // transfer-function preset (see below)
viewport.render();
```

What happens under the hood (verified):

- `BaseVolumeViewport.setVolumes` → `createVolumeActor`
  (`core/dist/esm/RenderingEngine/helpers/createVolumeActor.d.ts`:
  `createVolumeActor(props: { volumeId, callback?, blendMode? }, element, viewportId, suppressEvents?): Promise<VolumeActor>`)
  → `createVolumeMapper`
  (`core/dist/esm/RenderingEngine/helpers/createVolumeMapper.d.ts`):
  builds a `vtkSharedVolumeMapper` (`vtkClasses/vtkSharedVolumeMapper.js`),
  `setInputData(imageData)`, `setMaximumSamplesPerRay(4000)`
  (`MAXIMUM_SAMPLES_PER_RAY = 4000`), sample distance from
  `sampleDistanceOf(imageData, texture, multiplier)` — default
  multiplier from `getConfiguration().rendering.volumeRendering.sampleDistanceMultiplier || 1`.
  The mapper is VTK's `vtkVolumeMapper`
  (`@kitware/vtk.js/Rendering/Core/VolumeMapper.js`), whose blend modes
  are `COMPOSITE_BLEND` / `MAXIMUM_INTENSITY_BLEND` /
  `MINIMUM_INTENSITY_BLEND` / `AVERAGE_INTENSITY_BLEND` — the same
  enum values `VolumeViewport.setBlendMode` forwards.
- Transfer-function presets: `VIEWPORT_PRESETS`
  (`core/dist/esm/constants/viewportPresets.js`, exported via
  `CONSTANTS`), 26 named presets including `CT-Bone`, `CT-Lung`,
  `CT-Soft-Tissue`, `CT-MIP`, `MR-MIP`, `CT-AAA`, `MR-Default`.
  Applied via `viewport.setProperties({ preset: 'CT-Bone' })` or
  `setDefaultProperties({ preset })`; the legacy adapter resolves a
  string name with `VIEWPORT_PRESETS.find(e => e.name === preset)`
  and calls `applyPreset(actor, preset)`
  (`GenericViewport/Volume3D/VolumeViewport3DLegacyAdapter.js`).
  A preset carries `scalarOpacity`, `colorTransfer`,
  `gradientOpacity`, `shade`, `ambient`, `diffuse`, `specular`,
  `interpolation` — i.e. it is a full VTK volume-property definition.
- Rotation: `TrackballRotateTool` and `VolumeRotateTool` are exported
  from `@cornerstonejs/tools` (`tools/dist/esm/tools/`). The generic
  `VolumeViewport3D` (VOLUME_3D_NEXT) resolves its render mode through
  `DefaultVolume3DDataProvider` (`renderMode: 'vtkVolume3d'` for image
  volumes, `'vtkGeometry3d'` for geometry) and
  `VtkVolume3DRenderPath` (`GenericViewport/Volume3D/VtkVolume3DRenderPath.js`,
  `rendering.mapper.setBlendMode(props.blendMode)`).
- `VolumeViewport3D.setSampleDistanceMultiplier(multiplier)` controls
  ray-marching quality vs speed (legacy class,
  `RenderingEngine/VolumeViewport3D.d.ts`); the same knob exists as
  `sampleDistanceMultiplier` in `VolumeViewportProperties` /
  `setProperties`.

Which 3D class to use: the legacy `VOLUME_3D` class is still
registered and is the one `VolumeViewport3D.d.ts` (root
`RenderingEngine/`) describes; `VOLUME_3D_NEXT` is the newer generic
pipeline with a `VolumeViewport3DLegacyAdapter` for the old API. Both
are present in 5.24.0. Which one the UI workstream picks should be
decided by a browser test, not by this note — see open questions.

### 4.2 Headless / software-WebGL limitations — VERIFIED_FROM_INSTALLED_PACKAGE (code) / NOT_VERIFIED (runtime)

This is the most important constraint for Milestone D planning:

- **`BaseVolumeViewport` throws if CPU fallback rendering is on**
  (`core/dist/esm/RenderingEngine/BaseVolumeViewport.js`):

  ```js
  this.useCPURendering = getShouldUseCPURendering();
  if (this.useCPURendering) {
    throw new Error('VolumeViewports cannot be used whilst CPU Fallback Rendering is enabled.');
  }
  ```

- CPU fallback is switched on automatically when no WebGL is detected:
  `init()` in `core/dist/esm/init.js` — `if (!capabilities.webgl) {
  config.rendering.useCPURendering = true; }` (log line:
  `'CornerstoneRender: GPU not detected, using CPU rendering'`).
  `getRenderingCapabilities()` / `detectRenderingCapabilities()`
  (`core/dist/esm/utilities/renderingCapabilities.d.ts`) report
  `{ webgl, maxTextureSize, max3DTextureSize, renderer, softwareRasterizer }`;
  a software rasterizer is detected and logged
  (`'software rasterizer detected (...), GPU rendering may be slow'`)
  but does **not** by itself force CPU fallback — only a total absence
  of WebGL does. `setUseCPURendering(status)`,
  `resetUseCPURendering()`, `getShouldUseCPURendering()` are exported
  from `@cornerstonejs/core`.
- Consequence: **in this VM, headless Chromium with SwiftShader /
  software WebGL may or may not allow a VolumeViewport to construct,
  depending on whether WebGL2 is actually exposed.** The Milestone C
  headless check proved StackViewport rendering under software GL;
  volume viewports are a different, stricter path and have never been
  attempted here. This must be tested on the user's GPU machine first,
  and in this VM only as a probe (expect the constructor throw if
  WebGL is absent).
- Other limits visible in the installed code (not runtime-verified):
  3D textures are bounded by `max3DTextureSize` and the GPU-memory
  ledger (`utilities/gpuSettingsPresets.js`,
  `utilities/gpuMemoryLedger.js`, `utilities/gpuAllocationTracker.js`);
  the volume mapper caps at 4000 samples/ray; `canRenderFloatTextures()`
  decides whether rescaled float data stays `Float32Array` or is
  quantised (`generateVolumePropsFromImageIds.js`).

### 4.3 Events-polyfill note — VERIFIED_FROM_INSTALLED_PACKAGE

The Milestone A/B/C fix (`events@3.3.0` + `resolve.alias: { events:
'events' }` in `apps/viewer/vite.config.ts`) **must stay**. Volume code
pulls in more of the same dependency chain, not less:
`core/dist/esm/loaders/volumeLoader.js` line 1 is
`import '@kitware/vtk.js/Rendering/Profiles/Volume';` — i.e. creating
any volume loads the VTK volume profile, which is the same vtk.js
tree that transitively requires `xmlbuilder2` →
`require('events').EventEmitter`. Removing the alias would reintroduce
the exact `Class extends value undefined` startup crash, now on the
volume path as well. No new polyfill was found to be needed from the
installed files — **NOT_VERIFIED** at runtime; re-run the headless
check after any volume work.

---

## 5. Import-path / API index (all VERIFIED_FROM_INSTALLED_PACKAGE unless marked)

| API | Import path | Name | Minimal use |
|---|---|---|---|
| Volume viewport class | `@cornerstonejs/core` | `VolumeViewport` | `enableElement({ type: ViewportType.ORTHOGRAPHIC, ... })` |
| Legacy 3D viewport | `@cornerstonejs/core` | `VolumeViewport3D` (a.k.a. `LegacyVolumeViewport3D`) | `type: ViewportType.VOLUME_3D` |
| New 3D viewport | `@cornerstonejs/core` | `VolumeViewport3D` / `GenericVolumeViewport3D` | `type: ViewportType.VOLUME_3D_NEXT` |
| Viewport type enum | `@cornerstonejs/core` (`Enums.ViewportType`) | `ORTHOGRAPHIC`, `PERSPECTIVE`, `VOLUME_3D`, `VOLUME_3D_NEXT` | see §1.1 |
| Orientation enum | `@cornerstonejs/core` (`Enums.OrientationAxis`) | `AXIAL`, `CORONAL`, `SAGITTAL`, `ACQUISITION`, `*_REFORMAT`, `REFORMAT` | `viewport.setOrientation(Enums.OrientationAxis.SAGITTAL)` |
| Blend enum | `@cornerstonejs/core` (`Enums.BlendModes`) | `COMPOSITE`, `MAXIMUM_INTENSITY_BLEND`, `MINIMUM_INTENSITY_BLEND`, `AVERAGE_INTENSITY_BLEND` | `viewport.setBlendMode(...)` |
| Volume loader namespace | `@cornerstonejs/core` | `volumeLoader` | `volumeLoader.createAndCacheVolume(id, { imageIds })` |
| Built-in streaming loader | `@cornerstonejs/core` | `cornerstoneStreamingImageVolumeLoader` | default unknown loader; rarely called directly |
| Decimated loader | `@cornerstonejs/core` | `decimatedVolumeLoader` | `decimatedVolumeLoader(id, { imageIds, ijkDecimation })` |
| Create volume (sync, cached images) | `@cornerstonejs/core` (`volumeLoader.*`) | `createAndCacheVolumeFromImagesSync` / `createAndCacheVolumeFromImages` | §2 |
| Create volume (raw voxels) | `@cornerstonejs/core` (`volumeLoader.*`) | `createLocalVolume` | §2 |
| Set volumes | `@cornerstonejs/core` | `setVolumesForViewports` / `viewport.setVolumes` / `viewport.addVolumes` | §1.2 |
| Stack→volume conversion | `@cornerstonejs/core` (`utilities.*`) | `convertStackToVolumeViewport` | §1.2 |
| Volume props from ids | `@cornerstonejs/core` (`utilities.*`) | `generateVolumePropsFromImageIds` | internal use; called by the loaders |
| Slab / blend / VOI | `VolumeViewport` methods | `setSlabThickness`, `resetSlabThickness`, `getSlabThickness`, `setBlendMode`, `getBlendMode`, `setProperties({ voiRange, preset, slabThickness, ... })` | §3.4–3.5 |
| Orientation / jump | `VolumeViewport` methods | `setOrientation`, `setCamera`, `jumpToWorld`, `getCurrentImageId`, `getSliceIndex`, `getNumberOfSlices` | §3.1 |
| Crosshairs | `@cornerstonejs/tools` | `CrosshairsTool` | §3.2 |
| Reference lines / slice intersection | `@cornerstonejs/tools` | `ReferenceLinesTool`, `SliceIntersectionTool` | lighter alternative to CrosshairsTool |
| MIP click-to-jump | `@cornerstonejs/tools` | `MIPJumpToClickTool` | click a MIP slab to jump the stack viewport |
| 3D rotate | `@cornerstonejs/tools` | `TrackballRotateTool`, `VolumeRotateTool` | add to the 3D viewport's tool group |
| Synchronizers | `@cornerstonejs/tools` | `createCameraPositionSynchronizer`, `createVOISynchronizer`, `createZoomPanSynchronizer`, `createImageSliceSynchronizer`, `createSlabThicknessSynchronizer`, `createPresentationViewSynchronizer` | §3.3 |
| Volume actor / mapper (low level) | `@cornerstonejs/core` | `createVolumeActor`, `createVolumeMapper`, `convertMapperToNotSharedMapper` | §4.1; normally not called directly |
| Render capabilities | `@cornerstonejs/core` | `getRenderingCapabilities`, `detectRenderingCapabilities`, `getShouldUseCPURendering`, `setUseCPURendering`, `canRenderFloatTextures` | §4.2 |
| 3D presets | `@cornerstonejs/core` (`CONSTANTS.VIEWPORT_PRESETS`) | 26 names, e.g. `CT-Bone`, `CT-MIP`, `MR-MIP` | `setProperties({ preset: 'CT-Bone' })` |
| Volume classes | `@cornerstonejs/core` | `ImageVolume`, `StreamingImageVolume`, `StreamingDynamicImageVolume` | returned by the loaders |
| Local file imageIds | `@cornerstonejs/dicom-image-loader` (`wadouri.*`) | `wadouri.fileManager.add(file): string` → `dicomfile:<n>` | §1.3 |

### NOT available / NOT_VERIFIED items

- `@cornerstonejs/streaming-image-volume-loader` as a separate npm
  package: **not installed; not needed** (§2). Licence / version /
  requirements **NOT_VERIFIED** — do not cite any.
- A dedicated "MPR viewport type" or `MPRViewport` class: **does not
  exist** in 5.24.0; MPR is `ORTHOGRAPHIC` + orientation.
- `Synchronizer.add(...)` exact signature and whether `CrosshairsTool`
  links viewports across **different** tool groups: **NOT_VERIFIED**
  (signatures live in `tools/dist/esm/store/SynchronizerManager/`
  and in `CrosshairsTool.js` internals; read them before coding).
- Whether the app's existing custom measurement tools (distance /
  angle / ROI, computed in patient space in `lib/measurements.ts`)
  work unchanged on a `VolumeViewport`: **NOT_VERIFIED**. The tools
  operate on world coordinates via the viewport's camera; the
  `VolumeViewport` exposes `canvasToWorld` / `getCurrentImageId` /
  `getSliceIndex`, but no installed-file evidence was found that the
  annotation tools bind to volume viewports the same way. Treat
  measurement-on-MPR as a separate verification task.
- Runtime behaviour of every API above in a real browser (first MPR
  render, crosshairs jump, slab/MIP visual result, 3D preset look,
  large-series memory, headless-VM construction): **NOT_VERIFIED**.
- `createLocalVolume` with `scalarData` omitted (allocates a
  `Float32Array` of `dimensions` voxels) and its `cache.isCacheable`
  size limit for large volumes: signature verified; the limit value
  was **NOT_VERIFIED** (see `cache.isCacheable` in
  `core/dist/esm/cache/cache.js`).

---

## 6. Recommended integration approach (for the UI workstream)

1. **Do not install anything.** Core 5.24.0 already contains the
   streaming volume loader, the decimated loader, `VolumeViewport`,
   both 3D viewport classes, `CrosshairsTool`, and all synchronizers.
   Keep `events@3.3.0` + the Vite `events` alias (volume code imports
   the VTK volume profile on first use).
2. **Phase D1 — MPR from the existing stack (smallest slice).**
   Reuse `utilities.convertStackToVolumeViewport` or the manual
   equivalent: after the stack viewport has loaded a series (so
   metadata + images are cached), call
   `volumeLoader.createAndCacheVolume('cornerstoneStreamingImageVolumeLoader:<seriesUID>', { imageIds })`,
   `volume.load()`, then `setVolumesForViewports` onto three
   `ORTHOGRAPHIC` viewports with `defaultOptions.orientation` set to
   `AXIAL` / `CORONAL` / `SAGITTAL` (or `*_REFORMAT` if the
   acquisition plane is oblique — decide after the first render).
   Keep the existing stack viewport as the fourth pane until MPR is
   proven; do not replace it in one step.
3. **Preload before volume creation.** Because `dicomfile:` ids take
   the non-`wadouri` sorting branch, load all slices of the series
   through `loadImage` (they already load when the stack viewport
   shows them — but a series that was never displayed has no
   Cornerstone metadata) before creating the volume. Add an explicit
   guard: refuse / warn on series with missing IOP / PixelSpacing /
   IPP or mixed geometry instead of letting `generateVolumePropsFromImageIds`
   throw inside a render.
4. **Linking.** One tool group shared by the three MPR viewports for
   `CrosshairsTool` (verify multi-group linking before splitting
   groups); add `createVOISynchronizer` + `createCameraPositionSynchronizer`
   only if the crosshairs alone do not cover WW/WL and pan/zoom
   sync. Slab control: expose `setSlabThickness` (mm slider, 0.05–
   e.g. 50 mm) + a MIP/MinIP/AvgIP/Composite segmented control wired
   to `setBlendMode`; default the crosshairs slab handles to MIP
   (`slabThicknessBlendMode` default is already MIP).
5. **Phase D2 — 3D.** Same volume, fourth viewport of type
   `VOLUME_3D` (legacy first — its API surface in
   `RenderingEngine/VolumeViewport3D.d.ts` is the smaller, documented
   one; evaluate `VOLUME_3D_NEXT` only if a concrete gap appears),
   `setProperties({ preset })` with a small preset list (`CT-Bone`,
   `CT-Soft-Tissue`, `CT-Lung`, `CT-MIP`), `TrackballRotateTool` for
   interaction, `setSampleDistanceMultiplier` as the quality knob.
   Gate 3D on `getRenderingCapabilities().webgl === true` and show an
   explicit "3D unavailable without WebGL" state instead of letting
   the `BaseVolumeViewport` constructor throw.
6. **Verification order.** (a) GPU-machine browser: enable an
   `ORTHOGRAPHIC` viewport on the 5-slice synthetic phantom, check
   axial/coronal/sagittal renders + crosshairs jump + slab/MIP.
   (b) Same on a real multi-slice CT series (the phantom is only 5
   slices / 8 mm in z — reformats will look trivially thin).
   (c) Only then attempt the headless-VM probe, expecting a possible
   constructor throw under software GL — record the outcome, do not
   treat a headless failure as a product failure. (d) Memory: watch
   `cache` growth when switching series; `volume.destroy()` /
   `decache` on study close, mirroring the existing Milestone B7
   cleanup (which currently only purges images).
7. **Keep the MVP's calibration guarantees.** MPR slice positions come
   from the same IPP/IOP geometry the app already validates; any
   measurement drawn on an MPR plane must go through the same
   patient-space transform (`lib/geometry.ts`) and the same
   calibrated/uncalibrated gating — do not trust `canvasToWorld`
   output on a volume viewport until it is validated against the
   synthetic phantom's known 50.0 mm ground truth.

---

## 7. Open questions

1. Does a `VolumeViewport` construct and render under this VM's
   headless Chromium (software WebGL), or does the
   `BaseVolumeViewport` CPU-fallback throw fire? GPU-machine result
   needed first.
2. Does volume creation succeed on `dicomfile:` ids for a series that
   has been imported but never displayed (metadata precondition,
   §1.3)? What is the exact error if it fails?
3. Does `CrosshairsTool` link viewports that live in different tool
   groups (the app's per-slot groups), or must the three MPR panes
   share one group?
4. `Synchronizer.add(...)` exact call shape — read
   `tools/dist/esm/store/SynchronizerManager/Synchronizer.d.ts`
   before wiring synchronizers.
5. Legacy `VOLUME_3D` vs `VOLUME_3D_NEXT`: any functional difference
   for a plain CT volume render in 5.24.0 (presets, slab, clipping)?
6. Do the app's custom distance/angle/ROI tools work on a
   `VolumeViewport`, or do they need a volume-aware variant?
7. What is the `cache.isCacheable` byte limit, and what happens for a
   large series (e.g. 1000+ slices × 512×512 Int16 ≈ 500 MB voxel
   data) — streaming vs `createAndCacheVolumeFromImagesSync` choice?
8. `createLocalVolume` without `scalarData`: is the allocated
   `Float32Array` zero-filled and usable as a blank derived volume,
   and what is the intended use (segmentation masks)?
9. For DICOMweb (Milestone C5 client): do `wadors:` imageIds feed
   `createAndCacheVolume` the same way, and does the `wadouri`
   prefetch branch apply to them (scheme check is `=== 'wadouri'`)?
10. Single-slice / very thin series: is an MPR pane useful at all, or
    should the UI fall back to the stack viewport with an explicit note?
