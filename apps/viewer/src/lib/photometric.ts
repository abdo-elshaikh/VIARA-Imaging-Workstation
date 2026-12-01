/** DICOM MONOCHROME1 polarity is part of the image; the user inversion toggles it. */
export function effectiveGrayscaleInvert(photometric: string | undefined, userInvert: boolean): boolean {
  return (photometric?.trim().toUpperCase() === 'MONOCHROME1') !== userInvert;
}
