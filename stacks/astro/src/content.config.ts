import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const posts = defineCollection({
  loader: glob({ base: "./src/content/posts", pattern: "**/*.{md,mdx}" }),
  schema: z.object({
    title: z.string().trim().min(1).max(90),
    description: z.string().trim().min(1).max(170),
    date: z.iso.date(),
    draft: z.boolean().default(false),
  }),
});

export const collections = { posts };
