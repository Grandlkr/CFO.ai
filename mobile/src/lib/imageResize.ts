import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

// Downscale a picked image before it's uploaded. A raw camera photo is
// often several MB / 4000px+: decoding it can crash a low-RAM tablet, and
// every later view costs Storage egress. Logos go to 256px, stock/service
// photos to 800px on the longest side -- far under the backend's caps
// (images.py: 300KB logos, 500KB photos), which are only the backstop.
//
// Mirrors resizeImageFile in static/owo-app.js. Formats: JPEG for photos
// and PNG for logos (logos may need transparency, and at 256px PNG is
// small) -- both encode on every platform; WebP encoding isn't documented
// as available on iOS for this module.

export const LOGO_MAX_PX = 256;
export const PHOTO_MAX_PX = 800;
const PHOTO_QUALITY = 0.75;

export interface ResizedImage {
  uri: string;
  mimeType: string;
  fileName: string;
}

export async function resizeForUpload(
  uri: string,
  mimeType: string,
  fileName: string,
  maxPx: number,
  keepTransparency: boolean,
): Promise<ResizedImage> {
  try {
    const original = await ImageManipulator.manipulate(uri).renderAsync();
    const longest = Math.max(original.width, original.height);
    let rendered = original;
    if (longest > maxPx) {
      const landscape = original.width >= original.height;
      rendered = await ImageManipulator.manipulate(uri)
        .resize(landscape ? { width: maxPx, height: null } : { width: null, height: maxPx })
        .renderAsync();
    }
    const format = keepTransparency ? SaveFormat.PNG : SaveFormat.JPEG;
    const saved = await rendered.saveAsync({ format, compress: keepTransparency ? 1 : PHOTO_QUALITY });
    const ext = keepTransparency ? 'png' : 'jpg';
    return {
      uri: saved.uri,
      mimeType: keepTransparency ? 'image/png' : 'image/jpeg',
      fileName: fileName.replace(/\.[^.]+$/, '') + '.' + ext,
    };
  } catch {
    // Couldn't decode/encode -- send the original; the backend cap still
    // stops anything genuinely too large.
    return { uri, mimeType, fileName };
  }
}
