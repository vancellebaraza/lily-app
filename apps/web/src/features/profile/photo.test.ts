import { describe, expect, it } from "vitest";
import { createApi } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";
import {
  checkPhotoFile,
  clampCrop,
  coverScale,
  PHOTO_EMPTY,
  PHOTO_HEIC,
  PHOTO_TOO_BIG,
  PHOTO_WRONG_TYPE,
  sourceSquare,
} from "./photo";

const file = (name: string, type: string, size = 1000) => ({ name, type, size });

describe("checking a chosen photo", () => {
  it("takes JPG, PNG and WebP, also by the name's ending when the phone gives no type", () => {
    expect(checkPhotoFile(file("me.jpg", "image/jpeg"))).toEqual({ ok: true });
    expect(checkPhotoFile(file("me.png", "image/png"))).toEqual({ ok: true });
    expect(checkPhotoFile(file("me.webp", "image/webp"))).toEqual({ ok: true });
    expect(checkPhotoFile(file("ME.JPEG", ""))).toEqual({ ok: true });
  });
  it("explains what is wrong", () => {
    expect(checkPhotoFile(file("cv.pdf", "application/pdf"))).toEqual({ ok: false, message: PHOTO_WRONG_TYPE });
    expect(checkPhotoFile(file("anim.gif", "image/gif"))).toEqual({ ok: false, message: PHOTO_WRONG_TYPE });
    expect(checkPhotoFile(file("IMG_0001.HEIC", ""))).toEqual({ ok: false, message: PHOTO_HEIC });
    expect(checkPhotoFile(file("x.heic", "image/heic"))).toEqual({ ok: false, message: PHOTO_HEIC });
    expect(checkPhotoFile(file("me.jpg", "image/jpeg", 0))).toEqual({ ok: false, message: PHOTO_EMPTY });
    expect(checkPhotoFile(file("me.jpg", "image/jpeg", 5 * 1024 * 1024))).toEqual({ ok: true });
    expect(checkPhotoFile(file("me.jpg", "image/jpeg", 5 * 1024 * 1024 + 1))).toEqual({ ok: false, message: PHOTO_TOO_BIG });
  });
});

describe("the round crop", () => {
  it("covers the frame at zoom 1, using the short side", () => {
    expect(coverScale(1000, 500, 200)).toBe(0.4);
    expect(coverScale(400, 800, 200)).toBe(0.5);
  });

  it("never lets an edge of the image show in the frame", () => {
    // 1000 x 500 in a 200 frame: shown 400 x 200 at zoom 1, so it can move 100 sideways and not at all up or down.
    expect(clampCrop({ zoom: 1, x: 500, y: 50 }, 1000, 500, 200)).toEqual({ zoom: 1, x: 100, y: 0 });
    expect(clampCrop({ zoom: 1, x: -500, y: -50 }, 1000, 500, 200)).toEqual({ zoom: 1, x: -100, y: 0 });
    // Zoom stays between 1 and 3; at 2 there is room to move both ways.
    expect(clampCrop({ zoom: 9, x: 0, y: 0 }, 1000, 500, 200).zoom).toBe(3);
    expect(clampCrop({ zoom: 0.2, x: 0, y: 0 }, 1000, 500, 200).zoom).toBe(1);
    expect(clampCrop({ zoom: 2, x: 0, y: 999 }, 1000, 500, 200)).toEqual({ zoom: 2, x: 0, y: 100 });
  });

  it("cuts the square the frame shows out of the original", () => {
    // Centred at zoom 1: the middle 500 x 500 of a 1000 x 500 image.
    expect(sourceSquare({ zoom: 1, x: 0, y: 0 }, 1000, 500, 200)).toEqual({ sx: 250, sy: 0, side: 500 });
    // Moved fully right (the image slides right, so the frame shows its left part).
    expect(sourceSquare({ zoom: 1, x: 100, y: 0 }, 1000, 500, 200)).toEqual({ sx: 0, sy: 0, side: 500 });
    // Zoom 2 shows half as much, still centred.
    expect(sourceSquare({ zoom: 2, x: 0, y: 0 }, 1000, 500, 200)).toEqual({ sx: 375, sy: 125, side: 250 });
  });
});

describe("mock mode: the photo calls work like the CV calls", () => {
  async function seeker() {
    const fetcher = createMockFetch(createMemoryStore());
    const api = createApi(fetcher);
    await api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD });
    return { api, fetcher };
  }
  const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])], { type: "image/jpeg" });

  it("asks for a link, takes the file at that link, and confirms it onto the profile", async () => {
    const { api, fetcher } = await seeker();
    const ticket = await api.requestPhotoUpload({ content_type: "image/jpeg", size: jpeg.size });
    expect(ticket).toMatchObject({ method: "PUT", headers: { "Content-Type": "image/jpeg" } });
    const put = await fetcher(ticket.upload_url, { method: "PUT", headers: ticket.headers, body: jpeg });
    expect(put.status).toBe(200);
    const profile = await api.confirmPhoto();
    expect(profile.photo?.url).toBe("data:image/jpeg;base64,/9j/4AECAwQ=");
    expect((await api.getSeekerProfile()).photo?.url).toBe(profile.photo?.url);

    // Saving the form never drops the photo, and the photo is not part of the score.
    const before = (await api.getSeekerProfile()).completeness;
    const saved = await api.saveSeekerProfile({ headline: "", summary: "", location: "", expected_salary: null, availability: "now", skills: [], experience: [], education: [] });
    expect(saved.photo?.url).toBe(profile.photo?.url);
    expect(saved.completeness).toBe(before);

    await api.deletePhoto();
    expect((await api.getSeekerProfile()).photo).toBeNull();
  });

  it("refuses a file that does not match the link, a wrong type, too big, and confirming with nothing sent", async () => {
    const { api, fetcher } = await seeker();
    const ticket = await api.requestPhotoUpload({ content_type: "image/jpeg", size: jpeg.size + 1 });
    expect((await fetcher(ticket.upload_url, { method: "PUT", headers: ticket.headers, body: jpeg })).status).toBe(403);
    await expect(api.confirmPhoto()).rejects.toMatchObject({ status: 422, fields: { file: "We could not find your photo yet. Upload it and try again." } });
    await expect(api.requestPhotoUpload({ content_type: "image/gif", size: 10 })).rejects.toMatchObject({ status: 422, fields: { content_type: "Use a JPG, PNG or WebP image." } });
    await expect(api.requestPhotoUpload({ content_type: "image/png", size: 5 * 1024 * 1024 + 1 })).rejects.toMatchObject({ fields: { size: "The image must be 5 MB or smaller." } });
  });

  it("is for job seekers only", async () => {
    const api = createApi(createMockFetch(createMemoryStore()));
    await api.login({ email: "employer@lily.test", password: DEMO_PASSWORD });
    await expect(api.requestPhotoUpload({ content_type: "image/jpeg", size: 10 })).rejects.toMatchObject({ status: 403 });
  });
});
