// Runs at build time only. Turns data/quiz.json into the JSON baked into
// play.html, with every image filename replaced by its optimized,
// content-hashed astro:assets URL.

import { getImage } from "astro:assets";
import type { ImageMetadata } from "astro";
import quizJson from "../../data/quiz.json";
import { wrongAnswerPool } from "../../shared/rules.ts";
import type { ClientPart, PartsData, Quiz } from "../../shared/types.ts";

export const quiz = quizJson as Quiz;

const files = import.meta.glob<{ default: ImageMetadata }>("../assets/parts/*.jpg", { eager: true });

/** The source image for a filename from quiz.json. Fails the build if it's missing. */
export function partImage(filename: string): ImageMetadata {
  const file = files[`../assets/parts/${filename}`];
  if (!file) throw new Error(`quiz.json refers to a missing image: src/assets/parts/${filename}`);
  return file.default;
}

export const PART_IMAGE_WIDTH = 800;

export async function buildPartsData(): Promise<PartsData> {
  const parts: ClientPart[] = await Promise.all(
    quiz.parts.map(async (part) => ({
      id: part.id,
      answers: part.answers,
      images: await Promise.all(
        part.images.map(async (filename) => {
          const image = await getImage({ src: partImage(filename), width: PART_IMAGE_WIDTH, format: "avif" });
          return { src: image.src, w: Number(image.attributes.width), h: Number(image.attributes.height) };
        }),
      ),
    })),
  );

  return { quiz: quiz.version, parts, wrongAnswers: wrongAnswerPool(quiz.parts) };
}

/** JSON that is safe to place inside a <script> element. */
export const jsonForScript = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
