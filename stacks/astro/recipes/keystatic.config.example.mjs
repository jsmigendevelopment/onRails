import { collection, config, fields } from "@keystatic/core";

export default config({
  storage: { kind: "local" },
  collections: {
    editorial: collection({
      label: "Editorial posts",
      slugField: "title",
      path: "src/content/posts/editorial/*",
      // JSON frontmatter keeps date strings quoted for Astro’s Markdown parser.
      format: { data: "json", contentField: "body" },
      schema: {
        title: fields.slug({
          name: {
            label: "Title",
            validation: { isRequired: true, length: { max: 90 } },
          },
        }),
        description: fields.text({
          label: "Description",
          validation: { isRequired: true, length: { max: 170 } },
        }),
        date: fields.date({
          label: "Publication date",
          validation: { isRequired: true },
        }),
        draft: fields.checkbox({ label: "Draft", defaultValue: true }),
        body: fields.mdx({ label: "Body", extension: "md" }),
      },
    }),
  },
});
