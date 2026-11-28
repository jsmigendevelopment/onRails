import { getCollection } from "astro:content";

const dateLabel = new Intl.DateTimeFormat("en", {
  dateStyle: "long",
  timeZone: "UTC",
});

/** Return the posts that belong in all public surfaces, newest first. */
export async function getPublishedPosts() {
  const posts = await getCollection("posts", ({ data }) => !data.draft);
  return posts.sort(
    (a, b) =>
      b.data.date.localeCompare(a.data.date) || a.id.localeCompare(b.id),
  );
}

/** Keep nested content IDs as nested path segments. */
export function postPath(id: string) {
  return `/posts/${id.split("/").map(encodeURIComponent).join("/")}/`;
}

/** Interpret date-only frontmatter consistently across build hosts. */
export function postDate(date: string) {
  return new Date(`${date}T00:00:00Z`);
}

/** Format the date for a visible time element. */
export function formatPostDate(date: string) {
  return dateLabel.format(postDate(date));
}
