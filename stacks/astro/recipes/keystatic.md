# Optional local authoring with Keystatic

The default publishing workflow is Markdown and MDX through pull requests. Choose this recipe when an editor wants a form on their own machine. Keystatic writes ordinary Markdown under `src/content/posts/editorial/`. Astro validates the same frontmatter as every other post. MDX with component imports stays file-authored. Keystatic's MDX editor supports registered components and has [limits on import statements and raw HTML](https://keystatic.com/docs/fields/mdx).

1. Install the editor and its React integration in the scaffold. These packages are development-only.

   ```sh
   pnpm add -D -E @keystatic/core@0.6.10 @keystatic/astro@6.0.0 @astrojs/react@7.1.9 oxc-transform-react@0.156.0 react@19.3.1 react-dom@19.3.1 @types/react@19.3.3 @types/react-dom@19.3.0
   ```

2. Copy `recipes/keystatic.config.example.mjs` to `keystatic.config.mjs` in the project root.
3. Start the editor on loopback. Open `http://127.0.0.1:4321/keystatic/`, create a post, and inspect the saved file. Local storage writes to your checkout. Commit it on a branch and open a pull request. Clear the draft checkbox when the post is approved for publication.

   ```sh
   pnpm exec astro dev --config recipes/astro.keystatic.config.mjs --host 127.0.0.1
   ```

4. Run `pnpm check:merge` before review. The normal dev, build and preview commands use `astro.config.mjs`, so the editor routes stay outside the public build.

EmDash is an alternative for teams that need hosted editorial roles and a database-backed CMS. It uses Portable Text and needs an Astro server runtime and Cloudflare bindings. Plan that as a separate integration. BuildLOG decisions 22, 64 and 70 document the comparison and the PR-first choice. [BuildLOG decisions](https://github.com/jsmigendevelopment/buildlog/blob/main/docs/decisions.md)
