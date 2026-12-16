// Server-side route registry for scripts/prerender.mjs. Never import this from
// a client entry — it pulls every page into one bundle.
import type { ComponentType } from 'react';
import { Home } from './pages/Home';
import { LivePage, FAQ_ITEMS as LIVE_FAQ } from './pages/LivePage';
import { PosPage, FAQ_ITEMS as POS_FAQ } from './pages/PosPage';
import { ComparePage, FAQ_ITEMS as COMPARE_FAQ } from './pages/ComparePage';
import { ArticlePage } from './pages/ArticlePage';
import { DovidkaIndexPage } from './pages/DovidkaIndexPage';
import { AboutPage } from './pages/AboutPage';
import { PrivacyPage, PRIVACY_UPDATED } from './pages/PrivacyPage';
import { VerticalPage } from './pages/VerticalPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ARTICLES, findArticle } from './content/dovidka';
import { VERTICAL_PAGES } from './content/verticals';
import type { PageHead } from './lib/seo';
import { organizationJsonLd, aboutPageJsonLd } from './lib/jsonLd/organization';
import { posSoftwareJsonLd, liveSoftwareJsonLd } from './lib/jsonLd/softwareApplication';
import { buildFaqJsonLd } from './lib/faqJsonLd';
import { breadcrumbJsonLd } from './lib/jsonLd/breadcrumb';
import { techArticleJsonLd } from './lib/jsonLd/article';
import { verticalPageJsonLd } from './lib/jsonLd/verticalPage';
import { roadmapFor } from './lib/productFacts';

export interface SiteRoute {
  path: string;
  /** Built HTML template in dist/ to inject into. */
  template: string;
  /** Output path relative to dist/. */
  out: string;
  Component: ComponentType;
  /** Undefined for the four templates that carry their own title/meta. */
  head?: PageHead;
  jsonLd: object[];
  /**
   * The sitemap's fallback only: <lastmod> comes from site/sitemap-lastmod.json,
   * stamped from a hash of the page's content (scripts/prerender.mjs). An
   * article's or a landing's own date also feeds its JSON-LD dateModified.
   */
  updatedAt: string;
  sitemap: boolean;
}

const org = organizationJsonLd();
const DOVIDKA_CRUMB = { name: 'Довідка', path: '/dovidka' };
const POS_CRUMB = { name: 'POS каса', path: '/pos' };

// A landing links its guide by slug (importing the guide there would ship its
// HTML in the landing's bundle), so a renamed guide must fail the prerender.
// A row written as a promise names its ROADMAP item the same way: renaming or
// shipping that item without touching the row must fail too, or the page
// would keep promising — or start claiming — something nobody tracks.
for (const { fact, content } of VERTICAL_PAGES) {
  if (content.guide && !findArticle(content.guide.slug)) {
    throw new Error(`routes: ${content.id} links the unknown guide /dovidka/${content.guide.slug}`);
  }
  for (const a of content.articles ?? []) {
    if (!findArticle(a.slug)) throw new Error(`routes: ${content.id} links the unknown article /dovidka/${a.slug}`);
  }
  for (const row of content.rows) {
    if (row.roadmap && !roadmapFor(fact.id).some((item) => item.id === row.roadmap)) {
      throw new Error(`routes: ${content.id} row «${row.title}» promises the unknown roadmap item ${row.roadmap}`);
    }
    // A headline says the feature works today; a roadmap item says it does not.
    if (row.headline && row.roadmap) {
      throw new Error(`routes: ${content.id} row «${row.title}» is both the working headline and a promise`);
    }
  }
  if (content.rows.filter((row) => row.headline).length > 1) {
    throw new Error(`routes: ${content.id} has more than one headline row`);
  }
  // HeroStack lays a screen on a drawing; a «Скоро» landing has no screen to lay.
  if (content.heroOverlay && !content.hero.drawing) {
    throw new Error(`routes: ${content.id} lays its hero screen on a hero that is not a drawing`);
  }
  if (content.heroOverlay && fact.status === 'coming') {
    throw new Error(`routes: ${content.id} is «Скоро» but its hero shows a screen`);
  }
}

export const ROUTES: SiteRoute[] = [
  {
    path: '/',
    template: 'index.html',
    out: 'index.html',
    Component: Home,
    jsonLd: [org],
    updatedAt: '2026-11-03',
    sitemap: true,
  },
  {
    path: '/live',
    template: 'live.html',
    out: 'live.html',
    Component: LivePage,
    jsonLd: [org, liveSoftwareJsonLd(), buildFaqJsonLd(LIVE_FAQ)],
    updatedAt: '2026-12-09',
    sitemap: true,
  },
  {
    path: '/pos',
    template: 'pos.html',
    out: 'pos.html',
    Component: PosPage,
    jsonLd: [org, posSoftwareJsonLd(), buildFaqJsonLd(POS_FAQ)],
    updatedAt: '2026-11-03',
    sitemap: true,
  },
  // One landing per vertical, prerendered from the shared template the way
  // Довідка is. The full SoftwareApplication (offers, every feature) stays on
  // /pos — one product; a landing's WebPage points at it by `@id` and lists
  // the features this business uses.
  ...VERTICAL_PAGES.map(({ fact, content }): SiteRoute => ({
    path: fact.path,
    template: 'vertical.html',
    out: `pos/${fact.slug}/index.html`,
    Component: () => <VerticalPage page={{ fact, content }} />,
    head: {
      title: content.head.title,
      description: content.head.description,
      path: fact.path,
      ogImage: '/og/pos.png',
    },
    jsonLd: [
      org,
      verticalPageJsonLd(fact, { ...content.head, updatedAt: content.updatedAt }),
      buildFaqJsonLd(content.faq),
      breadcrumbJsonLd([POS_CRUMB, { name: fact.eyebrow, path: fact.path }]),
    ],
    updatedAt: content.updatedAt,
    sitemap: true,
  })),
  {
    path: '/yaku-kasu-obraty',
    template: 'compare.html',
    out: 'compare.html',
    Component: ComparePage,
    jsonLd: [
      org,
      buildFaqJsonLd(COMPARE_FAQ),
      breadcrumbJsonLd([POS_CRUMB, { name: 'Яку касу обрати', path: '/yaku-kasu-obraty' }]),
    ],
    updatedAt: '2026-11-03',
    sitemap: true,
  },
  {
    path: '/dovidka',
    template: 'dovidka.html',
    out: 'dovidka/index.html',
    Component: DovidkaIndexPage,
    head: {
      title: 'Довідка — каса, ПРРО і TikTok LIVE | The Live Shop',
      description:
        'Посібники для власника, касира, ресторану й квіткового магазину та короткі відповіді: фіскалізація ПРРО, офлайн-режим каси, зміни і Z-звіт, продажі в TikTok LIVE.',
      path: '/dovidka',
      ogImage: '/og/pos.png',
    },
    jsonLd: [org, breadcrumbJsonLd([DOVIDKA_CRUMB])],
    updatedAt: '2026-09-30',
    sitemap: true,
  },
  {
    path: '/about',
    template: 'dovidka.html',
    out: 'about/index.html',
    Component: AboutPage,
    head: {
      title: 'Про сервіс — LiveShop: каса для магазину, продуктів, квітів, кафе і ресторану',
      description:
        'Хто робить LiveShop: ТОВ «Технології», код ЄДРПОУ 46288273. Каса з ПРРО для п\'яти бізнесів і бот для продажу в TikTok LIVE — реквізити, умови, зв\'язок.',
      path: '/about',
      ogImage: '/og/home.png',
    },
    jsonLd: [org, aboutPageJsonLd(), breadcrumbJsonLd([{ name: 'Про сервіс', path: '/about' }])],
    updatedAt: '2026-09-23',
    sitemap: true,
  },
  {
    path: '/privacy',
    template: 'dovidka.html',
    out: 'privacy/index.html',
    Component: PrivacyPage,
    head: {
      title: 'Політика конфіденційності — LiveShop',
      description:
        'Які персональні дані збирають сайт the-live.shop, каса LiveShop POS і продажі в TikTok LIVE, навіщо, кому передаються і як їх виправити чи видалити.',
      path: '/privacy',
      ogImage: '/og/home.png',
    },
    jsonLd: [org, breadcrumbJsonLd([{ name: 'Політика конфіденційності', path: '/privacy' }])],
    updatedAt: PRIVACY_UPDATED,
    sitemap: true,
  },
  ...ARTICLES.map((article): SiteRoute => {
    const { meta } = article;
    const path = `/dovidka/${meta.slug}`;
    return {
      path,
      template: 'dovidka.html',
      out: `dovidka/${meta.slug}/index.html`,
      Component: () => <ArticlePage article={article} />,
      head: {
        title: `${meta.title} | The Live Shop`,
        description: meta.description,
        path,
        ogImage: meta.ogImage,
        ogType: 'article',
      },
      jsonLd: [
        org,
        techArticleJsonLd(meta),
        buildFaqJsonLd(meta.faq),
        breadcrumbJsonLd([DOVIDKA_CRUMB, { name: meta.title, path }]),
      ],
      updatedAt: meta.updatedAt,
      sitemap: true,
    };
  }),
  {
    path: '/404',
    template: 'dovidka.html',
    out: '404.html',
    Component: NotFoundPage,
    head: {
      title: 'Сторінку не знайдено | The Live Shop',
      description: 'Такої сторінки немає. Перейдіть на головну, до POS каси, TikTok LIVE або довідки.',
      path: '/404',
      ogImage: '/og/home.png',
      noindex: true,
    },
    jsonLd: [],
    updatedAt: '2026-09-11',
    sitemap: false,
  },
];
