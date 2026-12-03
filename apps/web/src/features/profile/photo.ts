import { PHOTO_MAX_BYTES, PHOTO_TYPES } from "@/lib/api/types";

export const PHOTO_WRONG_TYPE = "Use a JPG, PNG or WebP image.";
export const PHOTO_HEIC = "iPhone HEIC photos can’t be used here. Choose a JPG, PNG or WebP image.";
export const PHOTO_TOO_BIG = "The image must be 5 MB or smaller.";
export const PHOTO_EMPTY = "That file is empty. Choose another one.";
export const PHOTO_UNREADABLE = "We couldn’t open that image. Try another one.";
export const PHOTO_TOO_SMALL = "This image is too small. Use one at least 200 × 200 pixels.";
export const PHOTO_UNAVAILABLE = "Profile photos aren’t available yet. Please try again later.";

/** The smallest side we accept, and the size of the square we upload. */
export const PHOTO_MIN_SIDE = 200;
export const PHOTO_OUTPUT = 512;
export const PHOTO_ACCEPT = ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp";

const BY_ENDING: Record<string, string> = { jpg: PHOTO_TYPES.jpeg, jpeg: PHOTO_TYPES.jpeg, png: PHOTO_TYPES.png, webp: PHOTO_TYPES.webp };

export type PhotoCheck = { ok: true } | { ok: false; message: string };

/**
 * Checks the chosen file before anything is read. Some phones leave `file.type` empty, so the ending
 * of the name counts too. The server checks the uploaded image again.
 */
export function checkPhotoFile(file: Pick<File, "name" | "type" | "size">): PhotoCheck {
  const ending = file.name.toLowerCase().split(".").pop() ?? "";
  const type = file.type.toLowerCase();
  if (type === "image/heic" || type === "image/heif" || ending === "heic" || ending === "heif") {
    return { ok: false, message: PHOTO_HEIC };
  }
  const allowed = Object.values(PHOTO_TYPES) as string[];
  const known = type ? allowed.includes(type) : Boolean(BY_ENDING[ending]);
  if (!known) return { ok: false, message: PHOTO_WRONG_TYPE };
  if (file.size === 0) return { ok: false, message: PHOTO_EMPTY };
  if (file.size > PHOTO_MAX_BYTES) return { ok: false, message: PHOTO_TOO_BIG };
  return { ok: true };
}

/** Where the picture sits in the round frame: `zoom` 1 just covers the frame; x and y move it, in frame pixels. */
export type Crop = { zoom: number; x: number; y: number };
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 3;

/** The scale at which the image just covers a square frame of `frame` pixels. */
export function coverScale(width: number, height: number, frame: number): number {
  return Math.max(frame / width, frame / height);
}

/** Keeps the image covering the whole frame: it can never be moved so far that an edge shows. */
export function clampCrop(crop: Crop, width: number, height: number, frame: number): Crop {
  const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, crop.zoom));
  const scale = coverScale(width, height, frame) * zoom;
  const maxX = Math.max(0, (width * scale - frame) / 2);
  const maxY = Math.max(0, (height * scale - frame) / 2);
  const clamp = (value: number, max: number) => Math.min(max, Math.max(-max, value)) || 0;
  return { zoom, x: clamp(crop.x, maxX), y: clamp(crop.y, maxY) };
}

/** The square of the source image that the frame shows, in source pixels. */
export function sourceSquare(crop: Crop, width: number, height: number, frame: number) {
  const scale = coverScale(width, height, frame) * crop.zoom;
  const side = frame / scale;
  return {
    sx: width / 2 - crop.x / scale - side / 2,
    sy: height / 2 - crop.y / scale - side / 2,
    side,
  };
}

export type LoadedImage = { image: HTMLImageElement; url: string; width: number; height: number };

/** Reads the file into an image the browser can draw. Rejects with a plain message if it cannot. */
export function loadImage(file: Blob): Promise<LoadedImage> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      const { naturalWidth: width, naturalHeight: height } = image;
      if (width < PHOTO_MIN_SIDE || height < PHOTO_MIN_SIDE) {
        URL.revokeObjectURL(url);
        reject(new Error(PHOTO_TOO_SMALL));
        return;
      }
      resolve({ image, url, width, height });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(PHOTO_UNREADABLE));
    };
    image.src = url;
  });
}

/**
 * Draws the framed square onto a 512 x 512 canvas and returns it as a JPEG. Re-encoding also drops
 * the camera's hidden details (EXIF: place, time, device), so they never reach storage.
 */
export function cropToBlob(loaded: LoadedImage, crop: Crop, frame: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement("canvas");
    canvas.width = PHOTO_OUTPUT;
    canvas.height = PHOTO_OUTPUT;
    const context = canvas.getContext("2d");
    if (!context) {
      reject(new Error(PHOTO_UNREADABLE));
      return;
    }
    const { sx, sy, side } = sourceSquare(crop, loaded.width, loaded.height, frame);
    context.fillStyle = "#ffffff"; // a see-through PNG gets a white background, not black
    context.fillRect(0, 0, PHOTO_OUTPUT, PHOTO_OUTPUT);
    context.imageSmoothingQuality = "high";
    context.drawImage(loaded.image, sx, sy, side, side, 0, 0, PHOTO_OUTPUT, PHOTO_OUTPUT);
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(PHOTO_UNREADABLE))), PHOTO_TYPES.jpeg, 0.9);
  });
}
