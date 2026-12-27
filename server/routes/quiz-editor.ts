// The parts editor behind /admin/parts. Local only: it writes data/quiz.json in
// the working copy, which is then committed and deployed. In production (where
// files written at runtime don't survive a restart, and quiz.json is only read
// at build time) every route answers 404 "local_only". Mounted after the admin
// login check in admin.ts.
//
//   GET   /                      parts, photos and problems
//   GET   /photo/:name           a 400 px wide JPEG preview of a photo
//   POST  /parts { images, answers }        a new part from two unused photos
//   PATCH /parts/:id { answers?, easy? }    change a part's wrong answers (never its correct answer), or mark it easy

import { readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { MAX_ANSWER_LENGTH, loadQuiz, nextVersion, partId, type QuizSource } from "../../shared/quiz.ts";
import { centralDate } from "../central-time.ts";

export const quizEditor = Router();

const QUIZ_FILE = path.resolve(import.meta.dirname, "../../data/quiz.json");
const PHOTO_DIR = path.resolve(import.meta.dirname, "../../src/assets/parts");
/** The build only picks up .jpg files (src/lib/parts.ts). */
const PHOTO_PATTERN = /^[\w.-]+\.jpg$/;
const SERVED = { width: 800, height: 600 };

// sharp is a dev dependency (Heroku removes it after the build), so it's only
// loaded here, locally, never when the production server starts.
const loadSharp = async () => (await import("sharp")).default;

quizEditor.use((_req, res, next) => {
  if (process.env.NODE_ENV === "production") return res.status(404).json({ error: "local_only" });
  next();
});

const readQuiz = async () => JSON.parse(await readFile(QUIZ_FILE, "utf8")) as QuizSource;

/** Written to a temporary file first, so a crash can't leave half a quiz.json. Same formatting as the file has. */
async function writeQuiz(quiz: QuizSource) {
  const temporary = `${QUIZ_FILE}.tmp`;
  await writeFile(temporary, `${JSON.stringify(quiz, null, 2)}\n`);
  await rename(temporary, QUIZ_FILE);
}

/** "2026-12-26" → "12/26/2026", the version's format. */
function today(): string {
  const [y, m, d] = centralDate(Date.now()).split("-");
  return `${m}/${d}/${y}`;
}

type Photo = { name: string; width: number | null; height: number | null; usedBy: string[] };

async function listPhotos(): Promise<{ photos: Map<string, Photo>; ignored: string[] }> {
  const sharp = await loadSharp();
  const files = (await readdir(PHOTO_DIR)).filter((name) => !name.startsWith("."));
  const photos = new Map<string, Photo>();
  const ignored: string[] = [];
  await Promise.all(
    files.map(async (name) => {
      if (!PHOTO_PATTERN.test(name)) return void ignored.push(name);
      const meta = await sharp(path.join(PHOTO_DIR, name)).metadata().catch(() => null);
      // Rotated phone photos store their size before rotation: report what's seen.
      const turned = (meta?.orientation ?? 1) >= 5;
      photos.set(name, {
        name,
        width: (turned ? meta?.height : meta?.width) ?? null,
        height: (turned ? meta?.width : meta?.height) ?? null,
        usedBy: [],
      });
    }),
  );
  return { photos, ignored: ignored.sort() };
}

async function editorState() {
  const source = await readQuiz();
  const quiz = loadQuiz(source); // throws if the file on disk is already broken
  const { photos, ignored } = await listPhotos();
  const problems: { photo?: string; part?: string; message: string }[] = [];

  for (const part of quiz.parts) {
    for (const image of part.images) {
      const photo = photos.get(image);
      if (photo) photo.usedBy.push(part.id);
      else problems.push({ part: part.id, message: `Uses ${image}, which isn't in src/assets/parts (the build will fail).` });
    }
  }
  for (const photo of photos.values()) {
    if (photo.usedBy.length > 1) problems.push({ photo: photo.name, message: `Used by ${photo.usedBy.length} parts: ${photo.usedBy.join(", ")}.` });
    if (photo.width === null) problems.push({ photo: photo.name, message: "Couldn't be read as an image." });
    else if (photo.width! < SERVED.width || photo.height! < SERVED.height) {
      problems.push({ photo: photo.name, message: `Only ${photo.width} × ${photo.height}: it will be enlarged to 800 × 600 and look soft.` });
    }
  }
  for (const name of ignored) problems.push({ photo: name, message: "Not a .jpg file, so the build ignores it." });

  return {
    version: source.version,
    parts: quiz.parts.map((part, i) => ({ ...part, pinnedId: source.parts[i].id !== undefined })),
    photos: [...photos.values()].sort((a, b) => a.name.localeCompare(b.name)),
    problems,
  };
}

quizEditor.get("/", async (_req, res) => {
  res.json(await editorState());
});

// Previews, cached in memory by name and file time (they're re-made if a photo is replaced).
const previews = new Map<string, { mtime: number; jpeg: Buffer }>();
quizEditor.get("/photo/:name", async (req, res) => {
  const name = req.params.name;
  if (!PHOTO_PATTERN.test(name)) return res.status(400).json({ error: "bad_name" });
  const file = path.join(PHOTO_DIR, name);
  const info = await stat(file).catch(() => null);
  if (!info) return res.status(404).json({ error: "not_found" });
  let preview = previews.get(name);
  if (!preview || preview.mtime !== info.mtimeMs) {
    // The same crop the build makes (800 × 600, centered), at half size.
    const sharp = await loadSharp();
    const jpeg = await sharp(file).rotate().resize(400, 300, { fit: "cover" }).jpeg({ quality: 75 }).toBuffer();
    preview = { mtime: info.mtimeMs, jpeg };
    previews.set(name, preview);
  }
  res.type("jpeg").set("Cache-Control", "private, max-age=300").send(preview.jpeg);
});

/** Trims and collapses spaces. Exactly 4 strings, or null. */
function cleanAnswers(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length !== 4 || raw.some((a) => typeof a !== "string")) return null;
  return raw.map((a: string) => a.replace(/\s+/g, " ").trim());
}

/** Validates the whole quiz as the build would, bumps the version and writes it. */
async function save(source: QuizSource) {
  loadQuiz(source); // throws with every problem listed
  source.version = nextVersion(source.version, today());
  await writeQuiz(source);
}

quizEditor.post("/parts", async (req, res) => {
  const answers = cleanAnswers(req.body?.answers);
  const images = req.body?.images;
  if (!answers || !answers[0]) return res.status(400).json({ error: "bad_answers", message: "A correct answer and 3 more answer fields are needed." });
  if (answers.some((a) => a.length > MAX_ANSWER_LENGTH)) return res.status(400).json({ error: "bad_answers", message: `Answers can be at most ${MAX_ANSWER_LENGTH} characters.` });
  if (!Array.isArray(images) || images.length !== 2 || images[0] === images[1] || !images.every((i) => typeof i === "string" && PHOTO_PATTERN.test(i))) {
    return res.status(400).json({ error: "bad_images", message: "Pick two different photos." });
  }

  const source = await readQuiz();
  const { photos } = await listPhotos();
  const used = new Set(source.parts.flatMap((part) => part.images));
  for (const image of images) {
    if (!photos.has(image)) return res.status(400).json({ error: "bad_images", message: `${image} isn't in src/assets/parts.` });
    if (used.has(image)) return res.status(409).json({ error: "photo_used", message: `${image} is already part of another part.` });
  }
  const id = partId(answers[0]);
  if (loadQuiz(source).parts.some((part) => part.id === id)) {
    return res.status(409).json({ error: "duplicate", message: `A part named like "${answers[0]}" (id ${id}) already exists.` });
  }

  source.parts.push({ images, answers });
  try {
    await save(source);
  } catch (error) {
    return res.status(400).json({ error: "invalid", message: (error as Error).message });
  }
  res.status(201).json(await editorState());
});

quizEditor.patch("/parts/:id", async (req, res) => {
  const hasAnswers = req.body?.answers !== undefined;
  const easy = req.body?.easy;
  if (!hasAnswers && easy === undefined) return res.status(400).json({ error: "bad_request", message: "Nothing to change." });
  if (easy !== undefined && typeof easy !== "boolean") return res.status(400).json({ error: "bad_easy", message: '"easy" must be true or false.' });
  const answers = hasAnswers ? cleanAnswers(req.body.answers) : null;
  if (hasAnswers && !answers) return res.status(400).json({ error: "bad_answers", message: "4 answer fields are needed." });
  if (answers?.some((a) => a.length > MAX_ANSWER_LENGTH)) return res.status(400).json({ error: "bad_answers", message: `Answers can be at most ${MAX_ANSWER_LENGTH} characters.` });

  const source = await readQuiz();
  const index = loadQuiz(source).parts.findIndex((part) => part.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: "not_found", message: "That part isn't in quiz.json any more." });
  const part = source.parts[index];
  // The correct answer can't be changed here: it names the part (and makes its id).
  if (answers && answers[0] !== part.answers[0]) return res.status(400).json({ error: "correct_answer_locked", message: "The correct answer can't be changed in this tool." });
  const answersChanged = answers !== null && answers.some((a, i) => a !== part.answers[i]);
  const easyChanged = easy !== undefined && easy !== (part.easy === true);
  if (!answersChanged && !easyChanged) return res.json(await editorState()); // nothing changed: keep the version

  if (answers) part.answers = answers;
  // Written only on easy parts ("easy": true), so the other entries stay as they were.
  if (easy) part.easy = true;
  else if (easy === false) delete part.easy;
  try {
    await save(source);
  } catch (error) {
    return res.status(400).json({ error: "invalid", message: (error as Error).message });
  }
  res.json(await editorState());
});
