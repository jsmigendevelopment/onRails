/** Enforce an explicitly named, separate preview binding with only the Access-protected hostname. */
export function previewUrl(config, siteUrl) {
  const target = config.env?.preview;
  if (
    !target?.name ||
    target.name === config.name ||
    target.workers_dev !== false ||
    target.preview_urls !== false ||
    target.route ||
    target.routes?.length !== 1
  ) {
    throw new Error(
      "Set one custom-domain route in env.preview and keep workers.dev and preview URLs disabled.",
    );
  }
  const [route] = target.routes;
  if (
    route?.custom_domain !== true ||
    !/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/i.test(route.pattern)
  ) {
    throw new Error("The preview route must be a bare custom-domain hostname.");
  }

  const url = new URL(`https://${route.pattern}`);
  if (url.hostname.endsWith(".workers.dev")) {
    throw new Error("Use a custom domain for the preview.");
  }
  const site = URL.parse(siteUrl);
  if (
    site?.protocol !== "https:" ||
    ![site.origin, `${site.origin}/`].includes(siteUrl) ||
    [url.hostname, "localhost"].includes(site.hostname)
  ) {
    throw new Error(
      "Set SITE_URL to the separate HTTPS origin used for canonical URLs.",
    );
  }
  return url;
}

/** Check for the unauthenticated Cloudflare Access challenge without forwarding credentials. */
export async function requireAccess(url, request = fetch) {
  const response = await request(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  const destination = URL.parse(response.headers.get("location") ?? "", url);
  if (
    response.status !== 302 ||
    destination?.protocol !== "https:" ||
    !destination.hostname.endsWith(".cloudflareaccess.com") ||
    !destination.pathname.startsWith("/cdn-cgi/access/login")
  ) {
    throw new Error(
      `Expected a Cloudflare Access login redirect from ${url}. Check the preview hostname policy.`,
    );
  }
}
