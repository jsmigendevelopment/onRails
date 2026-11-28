/** Edit the site identity and choose an installed Tranquiliti theme here. */
export const site = {
  title: "Field Notes",
  description: "Short notes on building and shipping for the web.",
  shareImage: { path: "/og.png", alt: "Field Notes" },
  theme: "onrails",
  mode: "system",
};

const localOrigin = "http://localhost:4321";

/** Use the same origin for canonicals, the feed, and the sitemap. */
export function siteOrigin(value = localOrigin) {
  const url = URL.parse(value);
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.href !== url.origin + "/"
  ) {
    throw new Error(
      "SITE_URL must be an HTTP(S) origin, such as https://example.com",
    );
  }
  return url.origin;
}

export const isPreview = process.env.SITE_PREVIEW === "1";
