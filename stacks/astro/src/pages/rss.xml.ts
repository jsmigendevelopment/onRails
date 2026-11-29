import rss from "@astrojs/rss";
import type { APIRoute } from "astro";

import { getPublishedPosts, postDate, postPath } from "../lib/posts";
import { site } from "../site.config.mjs";

export const GET: APIRoute = async ({ site: origin }) => {
  if (!origin) throw new Error("The Astro site origin is required for RSS");
  const posts = await getPublishedPosts();
  return rss({
    title: site.title,
    description: site.description,
    site: origin,
    items: posts.map(({ id, data }) => ({
      title: data.title,
      description: data.description,
      pubDate: postDate(data.date),
      link: postPath(id),
    })),
  });
};
