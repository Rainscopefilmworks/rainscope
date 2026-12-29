import { defineType, defineField, defineArrayMember } from "sanity";

// One document per page under /filmworks/, e.g. /filmworks/corporate-video/.
const textItems = (name: string, title: string, group: string) =>
  defineField({
    name,
    title,
    type: "array",
    group,
    of: [
      defineArrayMember({
        type: "object",
        name: "textItem",
        fields: [
          defineField({ name: "title", type: "string", validation: (rule) => rule.required() }),
          defineField({ name: "text", type: "text", rows: 3, validation: (rule) => rule.required() })
        ],
        preview: { select: { title: "title", subtitle: "text" } }
      })
    ]
  });

export default defineType({
  name: "filmworksPage",
  title: "Filmworks video service page",
  type: "document",
  groups: [
    { name: "seo", title: "SEO", default: true },
    { name: "hero", title: "Hero" },
    { name: "content", title: "Page content" },
    { name: "work", title: "Work" },
    { name: "cost", title: "Cost and FAQ" },
    { name: "contact", title: "Contact" }
  ],
  fields: [
    defineField({
      name: "slug",
      type: "string",
      title: "Slug",
      description: "Web address after /filmworks/, e.g. corporate-video. Changing it breaks existing links.",
      group: "seo",
      validation: (rule) => rule.required().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, { name: "lowercase words joined by hyphens" })
    }),
    defineField({ name: "title", type: "string", title: "Page title (Google)", group: "seo", validation: (rule) => rule.required().max(65) }),
    defineField({ name: "description", type: "text", rows: 3, title: "Meta description", group: "seo", validation: (rule) => rule.required().max(160) }),
    defineField({ name: "serviceName", type: "string", title: "Service name", description: "Used in links from the Filmworks page and in Google's structured data.", group: "seo", validation: (rule) => rule.required() }),
    defineField({ name: "crumb", type: "string", title: "Short name", description: "Shown in the breadcrumb.", group: "seo", validation: (rule) => rule.required() }),
    defineField({ name: "teaser", type: "text", rows: 2, title: "Teaser", description: "One line shown where other pages link here.", group: "seo" }),
    defineField({ name: "sortOrder", type: "number", group: "seo" }),

    defineField({ name: "heroTitle", type: "string", title: "Hero title (H1)", group: "hero", validation: (rule) => rule.required() }),
    defineField({ name: "lede", type: "text", rows: 3, title: "Hero text", group: "hero" }),
    defineField({ name: "heroImage", type: "string", title: "Hero image", description: "Full image URL, or a path in the site repo such as assets/filmworks/corporate-video.jpg.", group: "hero", validation: (rule) => rule.required() }),
    defineField({ name: "heroAlt", type: "string", title: "Hero image description", group: "hero", validation: (rule) => rule.required() }),
    defineField({ name: "heroVideo", type: "url", title: "Hero background video", description: "Optional looping MP4 shown over the hero image.", group: "hero" }),

    defineField({ name: "coverTitle", type: "string", title: "Intro heading", group: "content" }),
    defineField({ name: "coverIntro", type: "array", title: "Intro paragraphs", of: [defineArrayMember({ type: "text" })], group: "content" }),
    textItems("covers", "What we make", "content"),
    defineField({ name: "stepsTitle", type: "string", title: "Process heading", group: "content" }),
    textItems("steps", "Process steps", "content"),

    defineField({ name: "workTitle", type: "string", title: "Work heading", group: "work" }),
    defineField({ name: "workIntro", type: "text", rows: 2, title: "Work intro", group: "work" }),
    defineField({
      name: "reels",
      type: "array",
      title: "Work reels",
      description: "Shown in this order. Only published reels appear on the site.",
      of: [defineArrayMember({ type: "reference", to: [{ type: "workReel" }] })],
      group: "work"
    }),

    defineField({ name: "costTitle", type: "string", title: "Cost heading", group: "cost" }),
    defineField({ name: "costIntro", type: "text", rows: 2, title: "Cost intro", group: "cost" }),
    textItems("costItems", "Cost factors", "cost"),
    defineField({
      name: "faqs",
      type: "array",
      title: "Questions and answers",
      group: "cost",
      of: [
        defineArrayMember({
          type: "object",
          name: "faq",
          fields: [
            defineField({ name: "question", type: "string", validation: (rule) => rule.required() }),
            defineField({ name: "answer", type: "text", rows: 3, validation: (rule) => rule.required() })
          ],
          preview: { select: { title: "question", subtitle: "answer" } }
        })
      ]
    }),

    defineField({
      name: "projectType",
      type: "string",
      title: "Project focus pre-selected in the form",
      options: {
        list: [
          { title: "Corporate video project", value: "corporate_video" },
          { title: "Commercial campaign", value: "commercial" },
          { title: "Testimonial / interview video", value: "testimonial" }
        ]
      },
      group: "contact"
    }),
    defineField({ name: "contactIntro", type: "text", rows: 3, title: "Contact intro", group: "contact" })
  ],
  orderings: [{ title: "Sort Order", name: "sortOrder", by: [{ field: "sortOrder", direction: "asc" }] }],
  preview: {
    select: { title: "serviceName", slug: "slug" },
    prepare({ title, slug }) {
      return { title: title || "Untitled page", subtitle: slug ? `/filmworks/${slug}/` : "No slug" };
    }
  }
});
