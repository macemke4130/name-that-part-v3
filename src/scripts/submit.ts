// The /submit form. Each photo is redrawn on a canvas and sent as a new JPEG:
// smaller, the right way up, and without the camera's metadata (which can
// include where the photo was taken).

import { ApiError } from "./api.ts";
import { visitorId } from "./visitor.ts";
import { MAX_PHOTO_BYTES, MAX_PHOTO_SIDE, MIN_PHOTO, isEmail, submissionAnswers } from "../../shared/submissions.ts";

const form = document.querySelector<HTMLFormElement>("#submit-form")!;
const formError = document.querySelector<HTMLElement>("#form-error")!;
const button = document.querySelector<HTMLButtonElement>("#submit-button")!;
const thanks = document.querySelector<HTMLElement>("#thanks")!;
const fileInput = (n: number) => form.elements.namedItem(`photo${n}`) as HTMLInputElement;
const photoError = (n: number) => form.querySelector<HTMLElement>(`[data-error="photo${n}"]`)!;
const preview = (n: number) => form.querySelector<HTMLElement>(`[data-preview="${n}"]`)!;

/** The prepared JPEG for each photo input, as base64, once it's been read. */
const photos: (Promise<string> | null)[] = [null, null];

class PhotoError extends Error {}

/** A JPEG Blob from the canvas. */
const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new PhotoError("encode"))), "image/jpeg", quality));

async function preparePhoto(file: File): Promise<{ base64: string; url: string }> {
  // createImageBitmap turns the photo the right way up (from its orientation tag).
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new PhotoError("This photo couldn't be read. Try a JPEG or PNG.");
  });
  const { width, height } = bitmap;
  if (width < MIN_PHOTO.width || height < MIN_PHOTO.height) {
    bitmap.close();
    throw new PhotoError(`This photo is ${width} × ${height}. Photos need to be at least ${MIN_PHOTO.width} × ${MIN_PHOTO.height}.`);
  }
  const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  let blob = await toJpeg(canvas, 0.85);
  for (const quality of [0.75, 0.6]) if (blob.size > MAX_PHOTO_BYTES) blob = await toJpeg(canvas, quality);
  if (blob.size > MAX_PHOTO_BYTES) throw new PhotoError("This photo is too detailed to send. Try another one.");

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new PhotoError("This photo couldn't be read."));
    reader.readAsDataURL(blob);
  });
  return { base64: dataUrl.slice(dataUrl.indexOf(",") + 1), url: URL.createObjectURL(blob) };
}

for (const n of [1, 2]) {
  const input = fileInput(n);
  input.addEventListener("change", () => {
    photoError(n).textContent = "";
    const file = input.files?.[0];
    if (!file) {
      photos[n - 1] = null;
      preview(n).replaceChildren(Object.assign(document.createElement("span"), { textContent: "Choose a photo" }));
      return;
    }
    preview(n).dataset.loading = "";
    const prepared = preparePhoto(file);
    const base64 = prepared.then((p) => p.base64);
    base64.catch(() => {}); // the error is shown below; only a submit waiting on it needs the rejection
    photos[n - 1] = base64;
    prepared.then(
      ({ url }) => {
        // Shown with the same 4:3 crop the game uses.
        const img = Object.assign(document.createElement("img"), { src: url, alt: "" });
        preview(n).replaceChildren(img);
        delete preview(n).dataset.loading;
      },
      (error: Error) => {
        photos[n - 1] = null;
        input.value = "";
        delete preview(n).dataset.loading;
        preview(n).replaceChildren(Object.assign(document.createElement("span"), { textContent: "Choose a photo" }));
        photoError(n).textContent = error instanceof PhotoError ? error.message : "This photo couldn't be read.";
      },
    );
  });
}

function showError(message: string, field?: HTMLElement) {
  formError.textContent = message;
  field?.focus();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  formError.textContent = "";
  const fields = form.elements;
  const value = (name: string) => (fields.namedItem(name) as HTMLInputElement).value;

  if (!photos[0] || !photos[1]) return showError("Choose two photos of the part.", fileInput(!photos[0] ? 1 : 2));
  const wrong = [...form.querySelectorAll<HTMLInputElement>('input[name="wrong"]')].map((input) => input.value);
  const answers = submissionAnswers(value("answer"), wrong);
  if (typeof answers === "string") return showError(answers, fields.namedItem("answer") as HTMLInputElement);
  const email = value("email").trim();
  if (email && !isEmail(email)) return showError("That email address doesn't look right.", fields.namedItem("email") as HTMLInputElement);
  const consent = fields.namedItem("consent") as HTMLInputElement;
  if (!consent.checked) return showError("Please confirm you took these photos.", consent);

  button.disabled = true;
  button.textContent = "Sending…";
  try {
    const [photo1, photo2] = await Promise.all([photos[0], photos[1]]);
    const response = await fetch("/api/submissions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        photos: [photo1, photo2],
        answer: value("answer"),
        wrong,
        email,
        uuid: visitorId(),
        website: value("website"),
      }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new ApiError(response.status, body.message ?? body.error ?? "unknown");
    form.hidden = true;
    thanks.hidden = false;
    thanks.focus();
    window.scrollTo({ top: 0 });
  } catch (error) {
    if (error instanceof ApiError && error.status === 429) showError("That's a lot of parts! Please try again in an hour.");
    else if (error instanceof ApiError && error.status === 413) showError("The photos are too large to send. Try smaller ones.");
    else if (error instanceof ApiError && /\s/.test(error.code)) showError(error.code); // the server's own message
    else showError("Your part couldn't be sent. Please try again in a moment.");
  } finally {
    button.disabled = false;
    button.textContent = "Submit part";
  }
});

document.querySelector("#submit-another")!.addEventListener("click", () => {
  form.reset();
  photos.fill(null);
  for (const n of [1, 2]) {
    photoError(n).textContent = "";
    preview(n).replaceChildren(Object.assign(document.createElement("span"), { textContent: "Choose a photo" }));
  }
  thanks.hidden = true;
  form.hidden = false;
  fileInput(1).focus();
});
