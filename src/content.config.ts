import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

/** Normalize frontmatter dates to a local calendar day (avoid UTC off-by-one). */
const dateString = z.preprocess((value) => {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) {
    return new Date(
      value.getUTCFullYear(),
      value.getUTCMonth(),
      value.getUTCDate(),
      12,
      0,
      0,
    );
  }
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
    if (match) {
      return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0);
    }
    return new Date(value);
  }
  return value;
}, z.date());

const posts = defineCollection({
  loader: glob({
    pattern: '**/[^_]*.{md,MD,markdown}',
    base: './contents',
  }),
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    author: z.string().optional(),
    date: dateString,
    updated: dateString.optional(),
    image: z.string().optional(),
    draft: z.boolean().default(false),
    tags: z.array(z.string()).default([]),
  }),
});

export const collections = { posts };
