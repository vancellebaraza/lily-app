import { describe, expect, it } from "vitest";
import { ApiError, createApi } from "./client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD, MOCK_DOWNLOAD_URL } from "./mock";
import { CV_MAX_BYTES, CV_TYPES } from "./types";

function setup() {
  const fetchImpl = createMockFetch(createMemoryStore());
  return { fetchImpl, api: createApi(fetchImpl) };
}

type Parts = ReturnType<typeof setup>;

async function seekerApi(): Promise<Parts> {
  const parts = setup();
  await parts.api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD });
  return parts;
}

const pdf = (size = 1234) => new Blob([new Uint8Array(size)], { type: CV_TYPES.pdf });

/** What the browser does with the ticket: a PUT to the storage link, no cookie, no CSRF. */
function put(parts: Parts, url: string, headers: Record<string, string>, body: Blob) {
  return parts.fetchImpl(url, { method: "PUT", headers, body });
}

async function uploadWholeCv(parts: Parts, name = "My CV.pdf", size = 1234) {
  const ticket = await parts.api.requestCvUpload({ filename: name, content_type: CV_TYPES.pdf, size });
  const stored = await put(parts, ticket.upload_url, ticket.headers, pdf(size));
  expect(stored.status).toBe(200);
  return parts.api.confirmCv();
}

const failure = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as ApiError;
  }
  throw new Error("Expected the call to fail.");
};

describe("mock CV upload", () => {
  it("runs the whole flow: link, PUT, confirm, then the profile has the CV and 10 more points", async () => {
    const parts = await seekerApi();
    const before = await parts.api.getSeekerProfile();
    expect(before.cv).toBeNull();

    const profile = await uploadWholeCv(parts, "Wanjiru CV.pdf", 2048);
    expect(profile.cv).toMatchObject({ filename: "Wanjiru CV.pdf", size: 2048 });
    expect(profile.cv?.uploaded_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(profile.completeness).toBe(before.completeness + 10);
    expect((await parts.api.getSeekerProfile()).cv?.filename).toBe("Wanjiru CV.pdf");
  });

  it("gives a link that matches the request and expires in 10 minutes", async () => {
    const { api } = await seekerApi();
    const ticket = await api.requestCvUpload({ filename: "a.pdf", content_type: CV_TYPES.pdf, size: 10 });
    expect(ticket.method).toBe("PUT");
    expect(ticket.headers).toEqual({ "Content-Type": CV_TYPES.pdf });
    expect(ticket.expires_in).toBe(600);
  });

  it("refuses a wrong type, a size over 5 MB, an empty name and unknown fields with 422 and field errors", async () => {
    const { api } = await seekerApi();
    const wrongType = await failure(api.requestCvUpload({ filename: "a.png", content_type: "image/png", size: 10 }));
    expect(wrongType.status).toBe(422);
    expect(wrongType.fields.content_type).toBe("Only PDF and Word (.docx) files are allowed.");

    const tooBig = await failure(
      api.requestCvUpload({ filename: "a.pdf", content_type: CV_TYPES.pdf, size: CV_MAX_BYTES + 1 }),
    );
    expect(tooBig.fields.size).toBe("The file must be 5 MB or smaller.");

    const noName = await failure(api.requestCvUpload({ filename: "  ", content_type: CV_TYPES.pdf, size: 10 }));
    expect(noName.fields).toHaveProperty("filename");

    const extra = await failure(
      api.requestCvUpload({ filename: "a.pdf", content_type: CV_TYPES.pdf, size: 10, key: "cvs/x.pdf" } as never),
    );
    expect(extra.fields).toHaveProperty("key");
  });

  it("strips folders from the display name", async () => {
    const parts = await seekerApi();
    const profile = await uploadWholeCv(parts, "C:\\Users\\me\\Documents\\cv.pdf");
    expect(profile.cv?.filename).toBe("cv.pdf");
  });

  it("refuses to confirm with nothing pending, or before the file arrived", async () => {
    const { api } = await seekerApi();
    const nothing = await failure(api.confirmCv());
    expect(nothing.status).toBe(422);
    expect(nothing.fields).toHaveProperty("file");

    await api.requestCvUpload({ filename: "a.pdf", content_type: CV_TYPES.pdf, size: 10 });
    const early = await failure(api.confirmCv());
    expect(early.status).toBe(422);
    expect(early.fields).toHaveProperty("file");
  });

  it("makes storage refuse a PUT with the wrong type or the wrong number of bytes", async () => {
    const parts = await seekerApi();
    const ticket = await parts.api.requestCvUpload({ filename: "a.pdf", content_type: CV_TYPES.pdf, size: 100 });
    expect((await put(parts, ticket.upload_url, ticket.headers, pdf(99))).status).toBe(403);
    expect((await put(parts, ticket.upload_url, { "Content-Type": "text/plain" }, pdf(100))).status).toBe(403);
  });

  it("keeps the current CV when a replacement fails to confirm, and swaps it when it works", async () => {
    const parts = await seekerApi();
    await uploadWholeCv(parts, "first.pdf", 100);

    await parts.api.requestCvUpload({ filename: "second.pdf", content_type: CV_TYPES.pdf, size: 200 });
    await failure(parts.api.confirmCv()); // never uploaded
    expect((await parts.api.getSeekerProfile()).cv?.filename).toBe("first.pdf");

    const replaced = await uploadWholeCv(parts, "second.pdf", 200);
    expect(replaced.cv?.filename).toBe("second.pdf");
  });

  it("keeps the CV when the profile is saved", async () => {
    const parts = await seekerApi();
    const withCv = await uploadWholeCv(parts);
    const { completeness, cv, ...input } = withCv;
    expect(completeness).toBe(10);
    expect(cv).not.toBeNull();
    const saved = await parts.api.saveSeekerProfile({ ...input, headline: "Electrician" });
    expect(saved.cv?.filename).toBe("My CV.pdf");
    expect(saved.completeness).toBe(20); // headline 10 and the CV 10
  });

  it("deletes the CV with 204, drops 10 points, and is fine when there is none", async () => {
    const parts = await seekerApi();
    await uploadWholeCv(parts);
    await expect(parts.api.deleteCv()).resolves.toBeUndefined();
    const after = await parts.api.getSeekerProfile();
    expect(after.cv).toBeNull();
    expect(after.completeness).toBe(0);
    await expect(parts.api.deleteCv()).resolves.toBeUndefined();
  });

  it("gives a download link only when there is a CV", async () => {
    const parts = await seekerApi();
    const none = await failure(parts.api.cvDownloadUrl());
    expect(none.status).toBe(404);
    expect(none.code).toBe("not_found");

    await uploadWholeCv(parts);
    expect(await parts.api.cvDownloadUrl()).toEqual({ download_url: MOCK_DOWNLOAD_URL, expires_in: 300 });
  });

  it("is for seekers only, needs a session, and needs the CSRF token on writes", async () => {
    const employer = setup();
    await employer.api.login({ email: "employer@lily.test", password: DEMO_PASSWORD });
    const forbidden = await failure(
      employer.api.requestCvUpload({ filename: "a.pdf", content_type: CV_TYPES.pdf, size: 10 }),
    );
    expect(forbidden.status).toBe(403);

    const signedOut = await failure(setup().api.confirmCv());
    expect(signedOut.status).toBe(401);

    const parts = await seekerApi();
    const noCsrf = await parts.fetchImpl("/api/seekers/me/cv/confirm", { method: "POST", headers: {} });
    expect(noCsrf.status).toBe(403);
  });

  it("allows 10 upload links an hour, then answers 429", async () => {
    const { api } = await seekerApi();
    for (let i = 0; i < 10; i += 1) {
      await api.requestCvUpload({ filename: "a.pdf", content_type: CV_TYPES.pdf, size: 10 });
    }
    const limited = await failure(api.requestCvUpload({ filename: "a.pdf", content_type: CV_TYPES.pdf, size: 10 }));
    expect(limited.status).toBe(429);
    expect(limited.code).toBe("rate_limited");
  });
});
