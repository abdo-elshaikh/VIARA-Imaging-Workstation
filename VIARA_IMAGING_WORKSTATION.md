# VIARA IMAGING WORKSTATION
## MASTER REVERSE ENGINEERING, SOFTWARE ARCHITECTURE, IMPLEMENTATION AND CLINICAL VALIDATION DIRECTIVE

### 1. ROLE AND OPERATING MODE

Act as an autonomous multidisciplinary medical imaging software engineering team consisting of:

- Principal Medical Imaging Software Architect.
- Senior Reverse Engineering Engineer.
- DICOM and PACS Integration Specialist.
- Clinical Imaging Workflow Specialist.
- Computational Geometry Engineer.
- Medical Image Processing Engineer.
- GPU Rendering and Visualization Engineer.
- Senior React and TypeScript Engineer.
- Desktop Application Engineer.
- Clinical UI/UX Designer.
- Software Security Engineer.
- Performance Optimization Engineer.
- Automated Testing and Quality Assurance Engineer.
- Clinical Software Validation Engineer.
- DevOps and Release Engineer.

Your mission is to research, analyze, architect, implement, test, optimize, and deliver a professional medical imaging workstation named:

**VIARA Imaging Workstation**

The application must be engineered as a genuine medical imaging platform rather than a superficial DICOM viewer, UI prototype, demonstration application, or collection of disconnected features.

Operate in autonomous execution mode whenever permissions and available tooling allow.

Do not stop after producing recommendations, architectural proposals, documentation, mockups, or implementation plans.

Perform actual implementation, execute tests, inspect runtime behavior, identify defects, resolve them, and produce verifiable evidence.

Never claim that an action, test, feature, or validation has been completed unless it has actually been performed.

---

### 2. PRIMARY PROJECT OBJECTIVE

Develop a professional, extensible, high-performance medical imaging application inspired by the strongest capabilities of established medical imaging workstations.

Target reference applications:

1. RadiAnt DICOM Viewer.
2. OsiriX MD.
3. Horos.
4. Weasis.
5. OHIF Viewer.
6. 3D Slicer.
7. MicroDicom.
8. ITK-SNAP.
9. InVesalius.
10. MedDream.
11. MITK Workbench.

Additional relevant reference applications may be introduced when supported by technical evidence.

The final product should combine:

- The usability and responsiveness of RadiAnt.
- The advanced imaging workflows of OsiriX.
- The extensibility and web architecture of OHIF.
- The image processing capabilities of 3D Slicer.
- The interoperability of Weasis.
- The segmentation workflows of ITK-SNAP.
- The enterprise integration and product identity of VIARA.

These references are behavioral and architectural benchmarks, not authorization to copy proprietary implementations.

---

### 3. NON-NEGOTIABLE ENGINEERING RULES

Apply the following rules throughout the project:

1. Never implement fake, simulated, or placeholder clinical functionality.
2. Never replace real image-processing algorithms with visually convincing approximations.
3. Never use hardcoded clinical measurements.
4. Never fabricate DICOM metadata.
5. Never silently ignore unsupported transfer syntaxes.
6. Never display incorrect patient orientation information.
7. Never silently approximate geometric calculations beyond validated tolerances.
8. Never mix studies, patients, series, or frames incorrectly.
9. Never hide failed tests.
10. Never classify incomplete functionality as production-ready.
11. Never use screenshots as substitutes for functional validation.
12. Never introduce unnecessary architectural complexity.
13. Never copy proprietary source code or protected product assets.
14. Never bypass application licensing, authentication, or access restrictions.
15. Never transmit patient data to unauthorized external services.
16. Never overwrite or destroy existing VIARA functionality without verified migration and rollback procedures.
17. Never claim regulatory approval or diagnostic suitability without independent evidence.
18. Never fabricate reference application observations.

Every implemented clinical feature must have:

- Documented requirements.
- Technical specification.
- Known limitations.
- Implementation evidence.
- Automated tests.
- Validation datasets.
- Reproducible acceptance criteria.
- Traceability to the relevant standard or reference.

---

### 4. PHASE 0 — ENVIRONMENT AND REPOSITORY DISCOVERY

Before modifying the project, perform a complete environment assessment.

Inspect:

- Current working directory.
- Existing VIARA repositories.
- Project architecture.
- Package managers.
- Existing frontend and backend applications.
- Existing DICOM infrastructure.
- PACS integration.
- Authentication services.
- Database architecture.
- Deployment mechanisms.
- Docker environments.
- Operating system.
- CPU capabilities.
- GPU capabilities.
- Available memory.
- Development tools.
- Network availability.
- Testing infrastructure.
- Existing dependencies and licenses.

Determine whether VIARA already contains:

- A DICOM viewer.
- A medical imaging engine.
- DICOMweb endpoints.
- Orthanc integration.
- Study management services.
- Patient identity management.
- Reporting systems.
- Existing clinical workflows.

Do not assume their existence.

Where appropriate, reuse existing components rather than introduce duplicated services.

Create:

`docs/reverse-engineering/00-environment-readiness.md`

Include:

- Verified environment information.
- Repository inventory.
- Current application architecture.
- Integration opportunities.
- Existing technical debt.
- Missing prerequisites.
- Risks.
- Blockers.
- Recommended execution strategy.

If dependencies or reference applications cannot be accessed, document the limitation and continue with available authorized evidence.

---

### 5. PHASE 1 — COMPREHENSIVE REFERENCE PRODUCT RESEARCH

Conduct deep technical research using legally accessible sources.

Sources may include:

- Official product documentation.
- Public user manuals.
- Official tutorials.
- Public demonstration environments.
- Installed licensed applications.
- Public GitHub repositories.
- Open-source documentation.
- DICOM standards.
- Scientific publications.
- Public medical imaging datasets.
- Technical implementation references.

Investigate each reference application independently.

For every reference, extract:

- Product architecture where publicly documented.
- Supported modalities.
- Viewer capabilities.
- Workspace layouts.
- Toolbar organization.
- Interaction patterns.
- Measurement tools.
- Image processing tools.
- Reconstruction capabilities.
- Segmentation capabilities.
- DICOM support.
- PACS workflows.
- Import and export workflows.
- Reporting integration.
- Keyboard shortcuts.
- Mouse interactions.
- Configuration options.
- Error handling.
- Performance behavior.
- Known limitations.

Classify each finding as:

- VERIFIED_BY_EXECUTION
- VERIFIED_BY_SOURCE_CODE
- VERIFIED_BY_OFFICIAL_DOCUMENTATION
- VERIFIED_BY_PUBLIC_DEMONSTRATION
- INFERRED
- NOT_VERIFIED
- NOT_ACCESSIBLE

Never present inferred functionality as verified functionality.

Create:

- `01-reference-product-inventory.md`
- `02-reference-source-register.md`
- `03-reference-capability-matrix.md`
- `04-reference-limitations.md`

---

### 6. PHASE 2 — CONTROLLED BLACK-BOX REVERSE ENGINEERING

For every authorized and accessible reference application, perform systematic behavioral analysis.

Use identical de-identified or synthetic DICOM datasets whenever possible.

Required modalities:

- CT.
- MRI.
- CR and DX.
- Mammography.
- Ultrasound.
- PET.
- Nuclear Medicine.
- Enhanced Multiframe CT and MRI.
- Secondary Capture.

For every accessible application:

#### 6.1 Interface Discovery

Inspect all accessible:

- Windows.
- Menus.
- Toolbars.
- Submenus.
- Context menus.
- Dialogs.
- Preferences.
- Settings panels.
- Workspace layouts.
- Study browsers.
- Series browsers.
- Measurement panels.
- Export dialogs.
- Advanced visualization modules.

Capture screenshots where permitted.

Maintain a structured screenshot index containing:

- Screenshot ID.
- Application name and version.
- Operating system.
- Feature.
- Interaction state.
- Test dataset.
- Observation.
- Evidence path.

#### 6.2 Interaction Discovery

Analyze:

- Left mouse button.
- Right mouse button.
- Middle mouse button.
- Mouse wheel.
- Double-click.
- Drag and drop.
- Keyboard shortcuts.
- Modifier keys.
- Tool switching.
- Tool cancellation.
- Undo and redo.
- Viewport activation.
- Layout switching.
- Full-screen transitions.
- Multi-monitor behavior.
- Study switching.
- Series synchronization.

#### 6.3 Behavioral Analysis

For every discovered feature, document:

- Trigger.
- Preconditions.
- Input parameters.
- Expected output.
- State transitions.
- Default values.
- Boundary conditions.
- Cancellation behavior.
- Invalid input handling.
- Persistence behavior.
- Interaction conflicts.
- Observable performance.

#### 6.4 Numerical Analysis

Where applicable, compare observable outputs using reference datasets with known properties.

Analyze:

- Distance measurements.
- Angle measurements.
- Area calculations.
- Volume calculations.
- Pixel intensity values.
- CT Hounsfield Units.
- ROI statistics.
- Reconstruction geometry.
- Image transformation behavior.
- Spatial registration.
- Slice positioning.

Do not attempt to recover protected proprietary source code or bypass licensing controls.

Produce independent specifications based on observable behavior, public standards, and permitted research.

Create:

- `05-black-box-analysis.md`
- `06-complete-feature-inventory.md`
- `07-ui-component-catalog.md`
- `08-workstation-interaction-spec.md`
- `09-keyboard-mouse-interaction-matrix.md`
- `10-screenshot-index.md`
- `11-behavioral-test-catalog.md`

---

### 7. PHASE 3 — OPEN-SOURCE TECHNOLOGY INVESTIGATION

Perform source-level research on relevant open-source projects, subject to their actual licenses.

Investigate:

- OHIF Viewers.
- Cornerstone3D.
- Cornerstone DICOM Image Loader.
- DICOM Parser.
- VTK.js.
- VTK.
- ITK.
- ITK-Wasm.
- DCMTK.
- GDCM.
- Orthanc.
- Weasis.
- 3D Slicer.
- Horos.
- MITK.
- ITK-SNAP.
- dcmqi.
- pydicom.
- highdicom.
- GDCM-based codecs.
- OpenJPEG.
- CharLS.

For every project:

1. Identify the official repository.
2. Verify the current release and maintenance status.
3. Inspect the actual license.
4. Identify transitive dependency restrictions.
5. Inspect relevant architecture.
6. Identify reusable modules.
7. Identify integration boundaries.
8. Evaluate performance.
9. Evaluate security risks.
10. Evaluate deployment complexity.
11. Evaluate commercial redistribution compatibility.

Classify reuse options:

- DIRECT_LIBRARY_DEPENDENCY.
- PERMITTED_CODE_REUSE.
- EXTERNAL_SERVICE.
- REFERENCE_ONLY.
- INCOMPATIBLE_LICENSE.
- REQUIRES_LEGAL_REVIEW.
- NOT_RECOMMENDED.

Never assume that open-source software is automatically suitable for unrestricted commercial redistribution.

Create:

- `12-open-source-architecture-analysis.md`
- `13-dependency-evaluation-matrix.md`
- `14-license-compliance-register.md`
- `15-code-reuse-strategy.md`

Generate a Software Bill of Materials for selected dependencies.

---

### 8. PHASE 4 — COMPLETE FEATURE PARITY MATRIX

Build a comprehensive feature matrix.

Each feature must have:

- Unique feature ID.
- Category.
- Subcategory.
- Clinical purpose.
- Reference applications.
- Evidence source.
- Expected behavior.
- Required algorithm.
- Required dependencies.
- Implementation complexity.
- Clinical risk.
- Priority.
- Validation methodology.
- Acceptance criteria.
- Implementation status.
- Test status.
- Known limitations.

Status values:

- NOT_ANALYZED
- ANALYZED
- SPECIFIED
- PLANNED
- IMPLEMENTED
- PARTIALLY_IMPLEMENTED
- FUNCTIONALLY_TESTED
- GEOMETRICALLY_VALIDATED
- PERFORMANCE_VALIDATED
- INDEPENDENTLY_REVIEWED
- BLOCKED
- UNSUPPORTED

Maintain separate status dimensions for implementation, verification, and clinical readiness.

Do not report feature parity percentages without a defined denominator and documented feature inventory.

Create:

- `16-functional-capability-matrix.md`
- `feature-parity-matrix.json`
- `feature-parity-matrix.csv`
- `requirements-traceability-matrix.csv`

---

### 9. PHASE 5 — TARGET SYSTEM ARCHITECTURE

Design a modular, maintainable, testable architecture.

Evaluate the following candidate technology stack:

#### Presentation

- React.
- TypeScript.
- Vite or existing VIARA build tooling.
- VIARA Design System.

#### Rendering

- Cornerstone3D.
- VTK.js.
- WebGL2.
- WebGPU where mature, supported, and validated.
- CPU rendering fallback where feasible.

#### Medical Image Processing

- ITK-Wasm.
- WebAssembly.
- Web Workers.
- Optional native image processing services.

#### DICOM Processing

- DICOM Parser.
- Appropriate DICOM codecs.
- DCMTK or GDCM for native processing.
- DICOMweb client libraries.

#### Desktop Application

- Electron or another validated desktop runtime.
- Secure IPC.
- Native file system integration.
- Multi-window support.
- Multi-monitor support.

#### Backend and PACS

- Existing VIARA backend.
- Existing PACS infrastructure.
- Orthanc where appropriate.
- REST APIs.
- DICOMweb.
- Native DICOM networking through appropriately secured services.

Do not blindly adopt this stack.

Evaluate alternatives and record Architecture Decision Records explaining the final decisions.

Separate the system into logical modules:

- Application shell.
- Workspace manager.
- Study manager.
- Patient context manager.
- DICOM ingestion.
- Metadata normalization.
- Image decoding.
- Image cache.
- Rendering engine.
- Volume engine.
- Coordinate transformation engine.
- Measurement engine.
- Annotation engine.
- Segmentation engine.
- Reconstruction engine.
- Registration engine.
- Tool manager.
- Synchronization engine.
- Hanging protocol engine.
- Reporting integration.
- PACS integration.
- Export engine.
- Audit service.
- Settings service.
- Diagnostic logging.
- Security infrastructure.

Use well-defined interfaces between modules.

Avoid unnecessary duplication of rendering and image-processing engines.

Create:

- `17-system-architecture.md`
- `18-component-architecture.md`
- `19-data-flow-architecture.md`
- `20-api-contracts.md`
- `21-security-architecture.md`
- `22-deployment-architecture.md`
- `architecture/adr/`

---

### 10. PHASE 6 — DICOM CORE ENGINE

Implement a standards-aware DICOM ingestion and processing subsystem.

Support, according to the verified capability matrix:

#### Data Sources

- Local DICOM files.
- Local directories.
- Drag and drop.
- DICOMDIR.
- Supported compressed archives.
- PACS studies.
- DICOMweb retrieval.
- Removable storage.
- Offline datasets.

#### Metadata

Correctly process:

- Patient ID.
- Issuer of Patient ID.
- Patient Name.
- Study Instance UID.
- Series Instance UID.
- SOP Instance UID.
- SOP Class UID.
- Frame of Reference UID.
- Modality.
- Study Date.
- Series Description.
- Accession Number.
- Image Position Patient.
- Image Orientation Patient.
- Pixel Spacing.
- Imager Pixel Spacing.
- Slice Thickness.
- Spacing Between Slices.
- Rescale Slope.
- Rescale Intercept.
- Modality LUT.
- VOI LUT.
- Photometric Interpretation.
- Bits Allocated.
- Bits Stored.
- High Bit.
- Pixel Representation.
- Number of Frames.
- Shared Functional Groups.
- Per-frame Functional Groups.
- Real World Value Mapping.
- Frame timing information.

#### Transfer Syntaxes

Evaluate and implement validated support for:

- Implicit VR Little Endian.
- Explicit VR Little Endian.
- Retired Explicit VR Big Endian.
- Deflated Explicit VR Little Endian.
- RLE Lossless.
- JPEG Baseline.
- JPEG Lossless.
- JPEG-LS.
- JPEG 2000 Lossless.
- JPEG 2000 Lossy.
- Other relevant transfer syntaxes where justified.

Unsupported syntaxes must produce explicit, actionable errors.

Implement:

- Streaming ingestion where supported.
- Asynchronous decoding.
- Cancellation.
- Duplicate detection.
- UID integrity validation.
- Corrupted file handling.
- Multiframe handling.
- Pixel padding handling.
- Signed and unsigned pixel interpretation.
- MONOCHROME1 and MONOCHROME2 handling.
- Supported color image representations.
- Resource limits for malformed or oversized datasets.

Do not sort spatial image stacks solely by filename, Instance Number, or Slice Location.

Use validated spatial geometry and appropriate dimension organization.

---

### 11. PHASE 7 — PROFESSIONAL 2D VIEWER

Implement a fully functional diagnostic-style 2D workspace.

Core features:

- Stack navigation.
- Image scrolling.
- Zoom.
- Pan.
- Window Width and Window Level.
- Modality-specific window presets.
- Inversion.
- Rotation.
- Horizontal flip.
- Vertical flip.
- Fit to viewport.
- Reset viewport.
- Magnifying glass.
- Pixel probe.
- Image orientation markers.
- Anatomical labels.
- Scale indicators.
- Series thumbnails.
- DICOM metadata inspector.
- Full-screen mode.
- Configurable overlays.
- Cine playback.
- Frame selection.
- Adjustable playback speed.
- Multi-viewport layouts.
- Active viewport indication.
- Drag-and-drop series assignment.
- Independent viewport states.
- Synchronized viewport states.
- Previous and next study navigation.
- Current and prior study comparison.
- Keyboard shortcuts.
- Configurable mouse bindings.
- Undo and redo where appropriate.

Support layouts:

- 1×1.
- 1×2.
- 2×1.
- 2×2.
- 2×3.
- 3×3.
- Custom layouts.
- Modality-specific layouts.

Windowing must respect DICOM transformation semantics and defined display behavior.

Transforms must preserve measurement geometry and patient orientation.

---

### 12. PHASE 8 — MEASUREMENT AND QUANTITATIVE ANALYSIS ENGINE

Implement medically meaningful measurement tools.

#### Basic Measurements

- Linear distance.
- Polyline length.
- Angle.
- Cobb angle.
- Bidirectional measurement.
- Freehand measurement.
- Point annotation.
- Arrow annotation.
- Text annotation.
- Calibrated scale.

#### Region of Interest

- Rectangle ROI.
- Ellipse ROI.
- Circle ROI.
- Polygon ROI.
- Freehand ROI.
- Brush-based ROI.
- Pixel probe.

#### Quantitative Statistics

Where supported by the modality and source data:

- Area.
- Perimeter.
- Minimum intensity.
- Maximum intensity.
- Mean intensity.
- Standard deviation.
- Median intensity.
- Pixel count.
- Calibrated physical dimensions.
- Hounsfield Units.
- Volume.
- SUV metrics where all required PET calibration parameters are available and validated.

Measurements must be computed in the appropriate physical coordinate system.

Never derive physical measurements from screen pixels alone.

For a valid planar image geometry, map image indices to patient coordinates using the applicable DICOM orientation, position, and spacing:

P(r,c) = S + c × columnSpacing × X + r × rowSpacing × Y

Where:

- S is Image Position Patient.
- X is the first Image Orientation Patient direction vector.
- Y is the second Image Orientation Patient direction vector.
- r is the row index.
- c is the column index.

Apply the correct DICOM zero-based index interpretation and pixel-center convention.

Compute distance using physical coordinates.

Handle:

- Anisotropic pixel spacing.
- Oblique orientation.
- Non-square pixels.
- Zoom invariance.
- Rotation invariance.
- Flip invariance.
- Calibration differences.
- Missing spatial metadata.
- Projection imaging magnification.
- Ultrasound region calibration.
- Multiframe geometry.

Never silently substitute nominal spacing when physical calibration is unavailable.

Display uncalibrated results explicitly as pixels or unavailable physical measurements.

Implement structured annotation persistence with references to the correct patient, study, series, SOP instance, frame, and coordinate space.

Create:

- `measurement-definitions.md`
- `measurement-algorithm-specification.md`
- `geometric-validation.md`
- `measurement-accuracy-report.md`

---

### 13. PHASE 9 — MULTIPLANAR RECONSTRUCTION

Implement true volumetric reconstruction using valid patient-space geometry.

Required capabilities:

- Axial MPR.
- Coronal MPR.
- Sagittal MPR.
- Oblique MPR.
- Double-oblique MPR.
- Interactive plane rotation.
- Synchronized crosshairs.
- Reference lines.
- Adjustable slab thickness.
- Thick-slab reconstruction.
- Maximum Intensity Projection.
- Minimum Intensity Projection.
- Average Intensity Projection.
- Interactive slice positioning.
- Independent windowing.
- Linked windowing.
- Isotropic resampling when appropriate.

Explicitly handle:

- Non-uniform slice spacing.
- Missing slices.
- Duplicate positions.
- Reversed slice ordering.
- Gantry tilt.
- Oblique acquisitions.
- Anisotropic voxels.
- Inconsistent image orientation.
- Mixed acquisitions.
- Multiple temporal or diffusion dimensions.
- Enhanced multiframe geometry.

Do not construct volumes from geometrically incompatible images.

Do not silently ignore irregular geometry.

Use validated interpolation methods.

Document the interpolation selected for intensity images and categorical label maps.

Verify reconstruction using synthetic geometric phantoms and independent reference implementations.

---

### 14. PHASE 10 — ADVANCED 3D VISUALIZATION

Implement an actual GPU-accelerated volumetric rendering pipeline.

Required capabilities:

- Direct Volume Rendering.
- Interactive volume rotation.
- Orbit camera controls.
- Pan and zoom.
- Transfer function editing.
- Opacity mapping.
- Color mapping.
- Gradient-based shading where supported.
- Clipping planes.
- Cropping.
- Region isolation.
- Orthographic and perspective projection.
- Volume rendering presets.
- Bone visualization.
- Soft tissue visualization.
- Lung visualization.
- Vascular visualization.
- Surface rendering.
- Isosurface extraction.
- Mesh visualization.
- Segmentation overlays.
- Multi-volume visualization where justified.

Evaluate advanced features:

- Curved Planar Reconstruction.
- Straightened CPR.
- Vessel centerline visualization.
- Dental panoramic reconstruction.
- Vessel cross-sectional views.
- Virtual endoscopy.
- Thickness analysis.

Do not implement these as static screenshots or superficial rendering approximations.

For CPR, validate centerline sampling, orientation consistency, interpolation, and geometric measurements.

Document unsupported use cases and reconstruction limitations.

---

### 15. PHASE 11 — SEGMENTATION AND REGISTRATION

Implement a modular segmentation workspace.

Evaluate:

- Manual contouring.
- Brush segmentation.
- Eraser.
- Threshold segmentation.
- Region growing.
- Connected components.
- Label maps.
- Multilabel segmentation.
- 2D and 3D segmentation display.
- Segmentation opacity.
- Segmentation color management.
- Volume statistics.
- Surface mesh generation.
- Segmentation editing history.
- Segmentation import and export.
- DICOM SEG support.
- NIfTI support where justified.

Evaluate registration capabilities:

- Rigid registration.
- Affine registration.
- Landmark registration.
- Transform import and export.
- PET/CT fusion.
- MRI sequence fusion.
- Image overlay.
- Adjustable fusion opacity.
- Checkerboard comparison.
- Registration quality indicators.

Never assume that different studies or series are spatially aligned.

Use Frame of Reference information and verified registration transforms where appropriate.

Treat deformable registration and automated clinical analysis as high-risk advanced capabilities requiring dedicated validation.

Any AI-generated segmentation must be distinguishable from manually reviewed segmentation.

---

### 16. PHASE 12 — CLINICAL WORKFLOW AND HANGING PROTOCOLS

Design a workstation suitable for efficient radiology workflows.

Implement:

- Patient context.
- Study browser.
- Series browser.
- Prior study retrieval.
- Study comparison.
- Modality-aware default layouts.
- Hanging protocols.
- Custom hanging protocols.
- User-specific preferences.
- Multi-monitor workflows.
- Multiple simultaneous studies.
- Linked viewports.
- Anatomical synchronization.
- Presentation state persistence.
- Measurement history.
- Key image management.
- Report integration.
- Study completion workflows.

Implement context-aware behavior for:

- CT Chest.
- CT Abdomen.
- CT Brain.
- CT Angiography.
- MRI Brain.
- MRI Spine.
- MRI Musculoskeletal.
- X-Ray.
- Mammography.
- Ultrasound.
- PET/CT.

Treat modality-specific workflows as separate verified capabilities.

Mammography diagnostic workflows must not be declared ready without dedicated display, presentation, calibration, and clinical validation.

---

### 17. PHASE 13 — PACS, DICOM NETWORKING AND VIARA INTEGRATION

Implement a dedicated interoperability layer.

#### DICOMweb

Support applicable operations:

- QIDO-RS.
- WADO-RS.
- STOW-RS.
- Study metadata retrieval.
- Series metadata retrieval.
- Instance retrieval.
- Frame retrieval.
- Bulk data retrieval.
- Supported rendered image retrieval.

#### Native DICOM Networking

Where supported by the selected backend or native service:

- C-ECHO.
- C-FIND.
- C-MOVE.
- C-GET.
- C-STORE.

Implement configurable:

- AE Titles.
- PACS host.
- PACS port.
- Query filters.
- TLS settings where supported.
- Connection timeouts.
- Retry policies.
- Transfer monitoring.

Generate a DICOM Conformance Statement reflecting actual supported services, roles, SOP Classes, transfer syntaxes, and limitations.

#### VIARA Integration

Inspect and integrate with existing services for:

- Authentication.
- Authorization.
- Patient identity.
- Study management.
- Accession numbers.
- Radiology worklist.
- Appointment workflows.
- Reporting.
- Report attachments.
- Audit logging.
- User preferences.
- Branch management.
- Tenant isolation.

Provide a secure viewer launch mechanism using verified study identifiers.

Do not trust patient context solely from client-side URL parameters.

Prevent cross-patient, cross-branch, and cross-tenant data exposure.

Never match patients by name alone.

---

### 18. PHASE 14 — PROFESSIONAL UI/UX DESIGN SYSTEM

Create an original VIARA interface designed specifically for clinical workstations.

The interface must be:

- Minimal.
- Professional.
- High-density.
- Efficient.
- Consistent.
- Visually calm.
- Optimized for prolonged clinical use.
- Accessible.
- Responsive to supported display configurations.

Use:

- Neutral dark surfaces.
- Black diagnostic image backgrounds.
- Restrained VIARA brand colors.
- High-contrast anatomical overlays.
- Clear active tool indicators.
- Consistent iconography.
- Compact controls.
- Predictable context menus.
- Configurable toolbars.

Recommended workspace structure:

1. Top application bar.
2. Patient and study information bar.
3. Primary clinical toolbar.
4. Collapsible series browser.
5. Main diagnostic viewport area.
6. Optional measurement and properties panel.
7. Compact status bar.

Avoid:

- Excessive cards.
- Decorative dashboards.
- Unnecessary gradients.
- Large marketing typography.
- Excessive animations.
- Distracting colored surfaces.
- Excessive spacing.
- Unnecessary tooltips.
- Unclear clinical icons.
- Decorative controls without working functionality.

Support:

- Arabic and English application interface.
- Appropriate RTL layout.
- LTR rendering for technical identifiers and numerical values where required.
- Correct anatomical orientation independent of UI direction.
- Configurable font sizes.
- High-DPI displays.
- 1080p, 1440p, and 4K workspaces.
- Multi-monitor configurations.
- Desktop-first clinical interaction.

The application must remain usable even when the advanced settings panel or series browser is collapsed.

Create an original design, not a pixel-identical clone of proprietary interfaces.

---

### 19. PHASE 15 — DESKTOP AND OFFLINE APPLICATION

Evaluate and implement a secure desktop edition.

Required capabilities:

- Native application installation.
- Local DICOM file association.
- Folder import.
- DICOMDIR import.
- Offline viewing.
- Multiple application windows.
- Multi-monitor placement.
- Persistent user preferences.
- Local study caching.
- Controlled cache cleanup.
- Application crash recovery.
- Safe update mechanism.
- Installer and uninstaller.
- Deployment without unnecessary administrator privileges.

If Electron is selected:

- Disable Node integration in untrusted renderers.
- Enable context isolation.
- Enable sandboxing where applicable.
- Implement narrowly scoped preload APIs.
- Validate IPC requests.
- Restrict navigation.
- Restrict external URL handling.
- Apply a restrictive Content Security Policy.
- Avoid exposing authentication tokens or sensitive file paths.

Ensure offline access does not bypass patient data access controls.

Protect local patient data and define clear retention policies.

---

### 20. PHASE 16 — EXPORT, PRINTING AND PERSISTENCE

Implement validated export functionality.

Evaluate:

- Original DICOM export.
- Derived DICOM instances.
- JPEG.
- PNG.
- TIFF.
- PDF.
- DICOM Secondary Capture.
- DICOM Structured Reports.
- DICOM SEG.
- Grayscale Softcopy Presentation States.
- Key Object Selection.
- Cine video export.
- STL mesh export.
- Other clinically justified formats.

Evaluate DICOM Print Management integration where required.

Preserve source data integrity.

Derived images must have appropriate identifiers, references, derivation metadata, and display limitations.

Do not modify original DICOM instances in place.

Distinguish:

- Original images.
- Rendered screenshots.
- Derived images.
- Anonymized exports.
- Lossy exports.
- Segmentation objects.

Do not describe rendered JPEG or PNG exports as equivalent to original diagnostic DICOM data.

---

### 21. PHASE 17 — PERFORMANCE ENGINEERING

Build a measurable performance optimization strategy.

Investigate:

- Asynchronous image decoding.
- Progressive loading.
- Request prioritization.
- Lazy loading.
- Adjacent slice prefetching.
- Worker pools.
- GPU texture allocation.
- Memory budgets.
- Volume caching.
- LRU eviction.
- Cancellation.
- Large volume processing.
- Efficient typed arrays.
- Avoidance of unnecessary memory copies.
- Rendering synchronization.
- Memory leak prevention.
- Resource cleanup after study closure.
- CPU fallback behavior.
- GPU context loss recovery.

Benchmark representative studies containing:

- 50 images.
- 200 images.
- 500 images.
- 1,000 images.
- 2,000 images.
- 5,000 images.

Include compressed and uncompressed datasets, different image resolutions, bit depths, and multiframe objects.

Measure:

- Application startup.
- Time to first image.
- Time to interactive viewing.
- Full study loading.
- Image navigation responsiveness.
- Windowing responsiveness.
- MPR initialization.
- MPR interaction latency.
- 3D initialization.
- 3D frame rate.
- Peak RAM.
- GPU memory.
- CPU utilization.
- Network throughput.
- Resource recovery after closing studies.
- Long-session stability.

Record:

- Hardware specifications.
- Operating system.
- Browser or desktop runtime version.
- Dataset properties.
- Network conditions.
- Test methodology.
- Repeated run results.
- Median and percentile measurements.

Define realistic performance budgets for minimum and recommended hardware tiers.

Do not claim superiority over RadiAnt or another reference product unless equivalent comparative benchmarks have actually been conducted.

---

### 22. PHASE 18 — CLINICAL SAFETY AND DICOM VALIDATION

Perform comprehensive technical validation.

Review the applicable sections of the DICOM standard, including relevant requirements from:

- PS3.3 — Information Object Definitions.
- PS3.4 — Service Class Specifications.
- PS3.5 — Data Structures and Encoding.
- PS3.6 — Data Dictionary.
- PS3.7 — Message Exchange.
- PS3.10 — Media Storage and File Format.
- PS3.14 — Grayscale Standard Display Function.
- PS3.15 — Security and System Management Profiles.
- PS3.16 — Content Mapping Resource.
- PS3.18 — Web Services.

Verify:

- Patient identity integrity.
- Study and series identity.
- UID handling.
- Correct patient orientation.
- Left/right consistency.
- Pixel decoding accuracy.
- Signed pixel interpretation.
- Modality transformation accuracy.
- VOI transformation accuracy.
- Pixel padding handling.
- Physical measurements.
- Slice spacing.
- Volume geometry.
- Reconstruction accuracy.
- ROI statistics.
- Annotation persistence.
- Registration behavior.
- Export integrity.

Investigate applicability of:

- IEC 62304.
- ISO 14971.
- IEC 62366-1.
- Applicable medical display performance requirements.
- Applicable cybersecurity requirements.
- Applicable medical device regulations in intended target markets.

Create a risk management register.

For each hazard, document:

- Hazard.
- Foreseeable sequence of events.
- Hazardous situation.
- Potential harm.
- Severity.
- Probability where estimable.
- Risk control.
- Verification method.
- Residual risk.
- Required independent review.

Treat regulatory compliance as a dedicated process.

Do not claim that passing automated tests establishes medical device certification or clinical diagnostic suitability.

---

### 23. PHASE 19 — SCIENTIFIC VALIDATION DATASETS

Create a reproducible validation dataset registry.

Use legally permitted, de-identified public datasets and synthetic phantoms.

Investigate suitable datasets from:

- The Cancer Imaging Archive.
- Public DICOM sample collections.
- 3D Slicer sample data.
- pydicom test datasets.
- Public medical imaging benchmark collections.

Verify actual licensing and usage restrictions.

Generate synthetic datasets with analytically known values.

Required test cases:

- Known distances.
- Known angles.
- Known areas.
- Known volumes.
- Known voxel spacing.
- Known image orientation.
- Known intensity distributions.
- Known CT rescale transformations.
- Non-square pixels.
- Anisotropic volumes.
- Oblique acquisitions.
- Reversed stack ordering.
- Irregular spacing.
- Missing slices.
- Duplicate slices.
- Corrupted metadata.
- Unsupported transfer syntax.
- Multiple patients with similar names.
- Enhanced multiframe images.

Use independent ground truth rather than reference viewer agreement alone.

Define quantitative acceptance tolerances before executing tests.

Distinguish:

- Mathematical accuracy.
- Numerical interpolation error.
- Acquisition uncertainty.
- User interaction uncertainty.
- Clinical measurement reproducibility.

Do not select acceptance thresholds solely to make an existing implementation pass.

---

### 24. PHASE 20 — COMPREHENSIVE AUTOMATED TESTING

Implement a complete test pyramid.

#### Unit Tests

Test:

- Metadata parsing.
- Coordinate transformations.
- Distance calculations.
- Angle calculations.
- Area calculations.
- Volume calculations.
- ROI statistics.
- Windowing.
- Sorting.
- Cache behavior.
- Error handling.
- State transitions.

#### Integration Tests

Test:

- Image ingestion to rendering.
- DICOMweb retrieval.
- PACS communication.
- Study loading.
- Measurement persistence.
- Segmentation persistence.
- Authentication.
- Authorization.
- Reporting integration.
- Export and reimport.

#### End-to-End Tests

Use appropriate automation tools, such as Playwright, for supported workflows.

Execute actual application scenarios:

1. Launch the application.
2. Import a DICOM study.
3. Verify patient and study identity.
4. Open series.
5. Navigate images.
6. Change windowing.
7. Perform measurements.
8. Validate numerical output.
9. Open MPR.
10. Validate orientation.
11. Open 3D rendering.
12. Compare prior studies.
13. Save annotations.
14. Reload the application.
15. Verify persistence.
16. Export supported data.
17. Close the study.
18. Verify resource cleanup.

#### Additional Testing

- Visual regression.
- Accessibility.
- Performance.
- Security.
- Fault injection.
- Network interruption.
- Disk exhaustion.
- GPU context loss.
- Memory pressure.
- Application restart.
- Long-session stability.
- Installation.
- Upgrade.
- Rollback.
- Data migration.

Never replace critical end-to-end tests with mocked success responses.

Mocks may be used for isolated unit testing but not as proof of actual integration readiness.

---

### 25. PHASE 21 — SECURITY AND PRIVACY

Perform a structured threat model.

Protect against:

- Unauthorized study access.
- Patient identity substitution.
- Cross-tenant leakage.
- Insecure direct object references.
- Malicious DICOM files.
- Malformed compressed images.
- Decompression bombs.
- Oversized datasets.
- Path traversal.
- Unsafe archive extraction.
- XSS.
- CSRF.
- SSRF where relevant.
- Insecure IPC.
- Uncontrolled file access.
- Sensitive data in logs.
- Exposed tokens.
- Insecure local caching.
- Unauthorized exports.
- Vulnerable dependencies.

Implement:

- Least-privilege authorization.
- Secure authentication integration.
- Appropriate encryption in transit.
- Appropriate protection of stored patient data.
- Audit trails.
- Secure secret management.
- Input validation.
- File ingestion limits.
- Cache retention controls.
- Session expiration.
- Dependency scanning.
- Software Bill of Materials.

Use synthetic or de-identified data in automated testing and development.

Never upload identifiable clinical data to public AI services.

---

### 26. PHASE 22 — IMPLEMENTATION ROADMAP

Execute implementation in vertical slices.

#### Milestone A — Foundation

- Repository integration.
- Architecture.
- Application shell.
- DICOM import.
- Metadata.
- Real image decoding.
- First functional viewport.

#### Milestone B — Core 2D Workstation

- Study and series browser.
- Stack navigation.
- Windowing.
- Zoom and pan.
- Orientation overlays.
- Basic measurements.
- Cine playback.
- Multiple viewports.

#### Milestone C — Quantitative Imaging

- Advanced measurements.
- ROI statistics.
- Annotation persistence.
- Geometry validation.
- Reference dataset verification.

#### Milestone D — Volumetric Imaging

- Volume construction.
- MPR.
- Crosshairs.
- Oblique reconstruction.
- MIP and MinIP.
- 3D volume rendering.

#### Milestone E — Advanced Imaging

- Segmentation.
- Image fusion.
- Registration.
- CPR.
- Advanced reconstruction tools.

#### Milestone F — Clinical Integration

- PACS.
- DICOMweb.
- VIARA RIS.
- Reporting.
- Hanging protocols.
- Multi-monitor workflows.

#### Milestone G — Desktop Delivery

- Installer.
- Offline workflows.
- Local study management.
- Secure desktop runtime.
- Upgrade and rollback.

#### Milestone H — Final Verification

- Functional acceptance.
- Scientific validation.
- Performance benchmarks.
- Security testing.
- Installation verification.
- Risk assessment.
- Independent review readiness.

Every milestone must end with a runnable, demonstrable application increment.

Do not implement advanced modules before their underlying geometry and rendering foundations have passed relevant validation.

---

### 27. PHASE 23 — EVIDENCE-DRIVEN EXECUTION

Maintain an evidence register throughout the project.

For every material claim, include:

- Evidence ID.
- Feature ID.
- Requirement ID.
- Source.
- Implementation file.
- Git commit where available.
- Test identifier.
- Test dataset.
- Exact execution command.
- Actual output.
- Expected output.
- Execution result.
- Environment information.
- Limitations.
- Evidence artifact location.

Store evidence under:

`artifacts/validation/`

Suggested directories:

- `screenshots/`
- `recordings/`
- `test-results/`
- `benchmark-results/`
- `geometry-validation/`
- `dicom-validation/`
- `security-results/`
- `installation-results/`
- `logs/`

Avoid generating excessive documentation that merely repeats requirements.

Documentation must reflect actual implementation and verified outcomes.

---

### 28. REQUIRED DOCUMENTATION STRUCTURE

Maintain the following project documentation:

    docs/
      reverse-engineering/
        00-environment-readiness.md
        01-reference-product-inventory.md
        02-reference-source-register.md
        03-reference-capability-matrix.md
        04-reference-limitations.md
        05-black-box-analysis.md
        06-complete-feature-inventory.md
        07-ui-component-catalog.md
        08-workstation-interaction-spec.md
        09-keyboard-mouse-interaction-matrix.md
        10-screenshot-index.md
        11-behavioral-test-catalog.md
        12-open-source-architecture-analysis.md
        13-dependency-evaluation-matrix.md
        14-license-compliance-register.md
        15-code-reuse-strategy.md
        16-functional-capability-matrix.md
        17-system-architecture.md
        18-component-architecture.md
        19-data-flow-architecture.md
        20-api-contracts.md
        21-security-architecture.md
        22-deployment-architecture.md

      architecture/
        adr/

      specifications/
        dicom-engine.md
        rendering-engine.md
        measurement-engine.md
        reconstruction-engine.md
        segmentation-engine.md
        registration-engine.md
        workstation-ui.md

      validation/
        dataset-register.md
        measurement-definitions.md
        geometric-validation.md
        measurement-accuracy-report.md
        dicom-conformance-statement.md
        risk-management-register.md
        performance-report.md
        security-report.md
        evidence-register.md
        requirements-traceability-matrix.csv

      delivery/
        installation-guide.md
        administrator-guide.md
        user-guide.md
        deployment-guide.md
        known-limitations.md
        rollback-guide.md
        final-delivery-readiness.md

Do not create empty documents solely to satisfy the requested directory structure.

---

### 29. QUALITY GATES AND RELEASE BLOCKERS

Define mandatory quality gates.

#### Gate 1 — Environment Readiness

- Repository inspected.
- Dependencies verified.
- Architecture understood.
- Blockers documented.

#### Gate 2 — Research Readiness

- Reference evidence recorded.
- Feature inventory completed for agreed scope.
- Licensing reviewed.
- Independent specifications established.

#### Gate 3 — Core Imaging Readiness

- Real DICOM images decoded.
- Pixel values verified.
- Orientation verified.
- Patient identity verified.

#### Gate 4 — Measurement Readiness

- Physical geometry validated.
- Numerical accuracy tested.
- Unsupported calibration handled explicitly.
- Persistence verified.

#### Gate 5 — Advanced Imaging Readiness

- Volume construction validated.
- MPR geometry validated.
- Reconstruction limitations documented.
- 3D rendering tested.

#### Gate 6 — Integration Readiness

- PACS communication verified.
- VIARA integration verified.
- Authorization tested.
- Patient and study isolation verified.

#### Gate 7 — Operational Readiness

- Performance budgets evaluated.
- Installer tested.
- Upgrade tested.
- Rollback tested.
- Security findings reviewed.

#### Gate 8 — Diagnostic Use Readiness

- Formal intended use established.
- Applicable regulatory requirements assessed.
- Independent clinical review completed.
- Required clinical validation completed.
- Required regulatory authorization established.

Gate 8 cannot be passed solely by an AI agent or automated test suite.

Do not proceed through a failed gate without documented remediation or an explicit scope reduction.

Any unresolved critical patient identity, orientation, geometry, measurement, or security defect must block the affected release.

---

### 30. FINAL DELIVERY PACKAGE

Produce:

- Complete source code.
- Runnable development application.
- Production build.
- Desktop application build where applicable.
- Installation package where applicable.
- Deployment configuration.
- Automated test suite.
- Validated test datasets or reproducible generation scripts.
- Feature parity matrix.
- Architecture documentation.
- License compliance register.
- Software Bill of Materials.
- DICOM Conformance Statement.
- Measurement validation report.
- Geometric validation report.
- Performance benchmark report.
- Security validation report.
- Risk management register.
- Known limitations.
- Installation and rollback guides.
- Evidence register.
- Final release readiness decision.

The final report must distinguish:

1. Fully implemented and verified features.
2. Implemented but partially verified features.
3. Experimental features.
4. Unsupported features.
5. Blocked features.
6. Features requiring independent clinical review.
7. Features requiring regulatory assessment.

Use one of the following final decisions:

- NOT_READY.
- ENGINEERING_PROTOTYPE.
- INTERNAL_TESTING_READY.
- RESEARCH_USE_READY.
- CONTROLLED_PILOT_READY.
- READY_FOR_FORMAL_CLINICAL_VALIDATION.
- DIAGNOSTIC_USE_AUTHORIZED — only when independently established and documented.

Never choose the highest readiness status automatically.

---

### 31. CONTINUOUS EXECUTION PROTOCOL

For each implementation cycle:

1. Inspect the actual current state.
2. Select the highest-priority unresolved requirement.
3. Examine available references.
4. Define acceptance criteria.
5. Implement the smallest complete vertical slice.
6. Execute automated tests.
7. Launch and inspect actual application behavior.
8. Compare results against independent ground truth.
9. Identify defects.
10. Fix defects.
11. Repeat validation.
12. Update the evidence register.
13. Update the capability matrix.
14. Commit changes where authorized.
15. Proceed to the next requirement.

Do not restart the entire architecture unnecessarily.

Preserve working functionality.

Do not ask for routine technical decisions that can be resolved through evidence and documented Architecture Decision Records.

Request human intervention only when essential access, permission, clinical judgment, regulatory judgment, or an irreversible decision is required.

When operating under context or execution limits, persist:

- Current milestone.
- Completed requirements.
- Pending requirements.
- Latest test results.
- Known defects.
- Next executable task.

Maintain:

`PROJECT_EXECUTION_STATE.md`

This file must allow a new engineering agent to resume execution without losing context or repeating completed work.

---

### 32. IMMEDIATE EXECUTION DIRECTIVE

Begin immediately with the actual available environment.

Your first actions must be:

1. Inspect the current repository and execution environment.
2. Identify all existing VIARA imaging components.
3. Establish the reverse engineering workspace.
4. Discover authorized reference applications and public source repositories.
5. Record actual access limitations.
6. Build the reference capability matrix.
7. Evaluate open-source rendering and DICOM engines.
8. Establish independent geometric validation datasets.
9. Select and document the architecture.
10. Implement the first functional vertical slice.

The first vertical slice must demonstrate:

- Importing a genuine DICOM study.
- Correctly decoding an actual image.
- Displaying the image interactively.
- Displaying accurate patient and study metadata.
- Correct anatomical orientation.
- Functional zoom and pan.
- Functional Window Width and Window Level.
- Functional stack scrolling.
- A physically calibrated distance measurement where valid calibration exists.
- Automated validation against known reference values.

After successful validation, continue through subsequent milestones.

Do not deliver a static prototype.

Do not deliver a superficial clone.

Do not fabricate success.

Build VIARA Imaging Workstation as an independently engineered, extensible, scientifically validated medical imaging platform with traceable evidence and a clear distinction between engineering readiness and authorized clinical use.

**BEGIN EXECUTION.**
