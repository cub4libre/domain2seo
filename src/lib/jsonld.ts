/**
 * Schema.org JSON-LD builders for document pages and locale homes.
 * Keep markup in sync with visible blocks (HowTo ↔ steps, FAQ ↔ faq).
 */
import { documentPath, getLocale } from "./content";
import { stripInlineMarkdown } from "./inline-text";
import { SITE_NAME, SITE_URL, siteH1For } from "./site";
import { normalizeStepImages, type SeoDocument } from "./types";

type Ld = Record<string, unknown>;

function abs(pathOrUrl: string): string {
  return new URL(pathOrUrl, SITE_URL).toString();
}

/** The site as publisher: one @id everywhere, so every page names the same entity. */
export function organizationLd(): Ld {
  return {
    "@type": "Organization",
    "@id": `${SITE_URL}/#organization`,
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    logo: {
      "@type": "ImageObject",
      url: abs("/logo.png"),
      width: 512,
      height: 512,
    },
  };
}

export function buildDocumentJsonLd(input: {
  doc: SeoDocument;
  hub?: { href: string; label: string };
}): { "@context": string; "@graph": Ld[] } {
  const { doc, hub } = input;
  const locale = getLocale(doc.locale);
  const segment = locale?.urlSegment ?? doc.locale;
  const canonical = abs(documentPath(doc));
  const localeHome = abs(`/${segment}/`);
  const homeLabel = siteH1For(doc.locale);
  const dateModified = doc.updatedAt?.slice(0, 10) || doc.reviewedAt;
  const datePublished = doc.publishedAt || doc.reviewedAt;

  const faqBlock = doc.blocks.find((b) => b.type === "faq");
  const stepsBlock = doc.blocks.find((b) => b.type === "steps");

  const articleLd: Ld = {
    "@type": "Article",
    "@id": `${canonical}#article`,
    headline: doc.title,
    description: doc.description,
    datePublished,
    dateModified,
    inLanguage: doc.locale,
    mainEntityOfPage: canonical,
    isPartOf: { "@id": `${localeHome}#website` },
    // The site name (or no author) means the site itself; any other name is a person.
    author: (doc.authors?.length ? doc.authors : [SITE_NAME]).map((name) =>
      name === SITE_NAME
        ? { "@id": `${SITE_URL}/#organization` }
        : { "@type": "Person", name }
    ),
    publisher: organizationLd(),
  };

  if (doc.cover?.src) {
    const imageUrl = abs(doc.cover.src);
    articleLd.image = {
      "@type": "ImageObject",
      url: imageUrl,
      contentUrl: imageUrl,
      caption: doc.cover.alt,
      ...(doc.cover.width ? { width: doc.cover.width } : {}),
      ...(doc.cover.height ? { height: doc.cover.height } : {}),
    };
  }

  const breadcrumbItems: Ld[] = [
    {
      "@type": "ListItem",
      position: 1,
      name: homeLabel,
      item: localeHome,
    },
  ];
  if (hub && doc.template !== "hub") {
    breadcrumbItems.push({
      "@type": "ListItem",
      position: 2,
      name: hub.label,
      item: abs(hub.href),
    });
    breadcrumbItems.push({
      "@type": "ListItem",
      position: 3,
      name: doc.h1,
      item: canonical,
    });
  } else {
    breadcrumbItems.push({
      "@type": "ListItem",
      position: 2,
      name: doc.h1,
      item: canonical,
    });
  }

  const graph: Ld[] = [
    articleLd,
    {
      "@type": "BreadcrumbList",
      "@id": `${canonical}#breadcrumb`,
      itemListElement: breadcrumbItems,
    },
  ];

  if (faqBlock && faqBlock.type === "faq" && faqBlock.items.length > 0) {
    graph.push({
      "@type": "FAQPage",
      "@id": `${canonical}#faq`,
      mainEntity: faqBlock.items.map((item) => ({
        "@type": "Question",
        name: stripInlineMarkdown(item.question),
        acceptedAnswer: {
          "@type": "Answer",
          text: stripInlineMarkdown(item.answer),
        },
      })),
    });
  }

  if (
    doc.template === "do" &&
    stepsBlock &&
    stepsBlock.type === "steps" &&
    stepsBlock.items.length > 0
  ) {
    const sorted = [...stepsBlock.items].sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0)
    );
    graph.push({
      "@type": "HowTo",
      "@id": `${canonical}#howto`,
      name: doc.h1,
      description: doc.description,
      inLanguage: doc.locale,
      step: sorted.map((item, i) => {
        const body = stripInlineMarkdown(item.text);
        const verify = item.verify
          ? stripInlineMarkdown(item.verify)
          : "";
        const text = verify ? `${body} ${verify}` : body;
        const imgs = normalizeStepImages(item);
        const step: Ld = {
          "@type": "HowToStep",
          position: item.order ?? i + 1,
          name: body.slice(0, 80),
          text,
        };
        if (imgs[0]?.src) {
          step.image = abs(imgs[0].src);
        }
        return step;
      }),
    });
  }

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
}

/** Locale home: WebSite + SearchAction (?q= already wired in BaseLayout). */
export function buildWebsiteJsonLd(input: {
  locale: string;
  urlSegment: string;
  name: string;
  description: string;
}): { "@context": string; "@graph": Ld[] } {
  const home = abs(`/${input.urlSegment}/`);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${home}#website`,
        name: input.name,
        description: input.description,
        url: home,
        inLanguage: input.locale,
        publisher: organizationLd(),
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: `${home}?q={search_term_string}`,
          },
          "query-input": "required name=search_term_string",
        },
      },
    ],
  };
}
