import Footer from "@/components/Footer";
import Header from "@/components/Header";
import HeroSlider from "@/components/HeroSlider";
import { SortableCategories } from "@/components/EditableSection";
import { EditableText } from "@/components/InlineEdit";
import { resolveImageSrc } from "@/lib/image-src";
import { prisma } from "@/lib/prisma";
import Link from "next/link";
import styles from "./home.module.css";

export const revalidate = 60;

export default async function HomePage() {
  const [categoryRows, selected, news, slides] = await Promise.all([
    prisma.category.findMany({
      where: { parentId: null },
      orderBy: [{ order: "asc" }, { id: "asc" }],
      select: {
        id: true, name: true, slug: true, icon: true,
        _count: { select: { products: true } },
        children: { select: { _count: { select: { products: true } } } },
      },
    }),
    prisma.product.findMany({
      where: { isFeatured: true },
      take: 8,
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      select: { id: true, name: true, slug: true, image: true, brand: true, category: { select: { name: true } } },
    }),
    prisma.news.findMany({
      where: { published: true, type: "article" },
      take: 3,
      orderBy: { createdAt: "desc" },
      select: { id: true, title: true, slug: true, image: true, createdAt: true },
    }),
    prisma.sliderImage.findMany({
      where: { active: true },
      orderBy: [{ order: "asc" }, { id: "asc" }],
      select: { id: true, title: true, subtitle: true, imageUrl: true, link: true },
    }),
  ]);

  const products = selected.length ? selected : await prisma.product.findMany({
    where: { image: { not: "" } },
    take: 4,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: { id: true, name: true, slug: true, image: true, brand: true, category: { select: { name: true } } },
  });
  const categories = categoryRows.map(({ children, ...category }) => ({
    ...category,
    _count: { products: children.reduce((sum, child) => sum + child._count.products, category._count.products) },
  })).filter((category) => category._count.products > 0).slice(0, 8);
  const heroProduct = products.find((product) => product.image);
  const homeUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://cloudstuff.ru";
  const websiteLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "CloudStuff",
    url: homeUrl,
    potentialAction: {
      "@type": "SearchAction",
      target: `${homeUrl}/catalog?search={search_term_string}`,
      "query-input": "required name=search_term_string",
    },
  };

  return (
    <>
      <Header />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteLd).replace(/</g, "\\u003c") }} />
      <main className={styles.home}>
        {categories.length > 0 && (
          <section aria-labelledby="home-categories" className="cs-container">
            <div className={styles.sectionHeading}>
              <h2 id="home-categories">Категории</h2>
              <Link href="/catalog">Весь каталог <span aria-hidden="true">↗</span></Link>
            </div>
            <SortableCategories categories={categories} compact />
          </section>
        )}

        {slides.length > 0 ? (
          <section id="home-slider" className="cs-container" aria-label="Баннеры главной страницы">
            <h1 className="sr-only">Каталог CloudStuff</h1>
            <HeroSlider slides={slides} />
          </section>
        ) : <div className="cs-container">
          <section className={styles.hero} aria-labelledby="home-title">
            <div className={styles.heroCopy}>
              <h1 id="home-title">
                <EditableText contentKey="home_hero_title" defaultValue="Каталог CloudStuff" as="span" className="" />
              </h1>
              <EditableText contentKey="home_hero_description" defaultValue="Устройства, картриджи и аксессуары в одном каталоге." as="p" className="" />
              <Link href="/catalog" className={styles.heroAction}>Открыть каталог <span aria-hidden="true">↗</span></Link>
            </div>
            {heroProduct ? (
              <Link href={`/product/${heroProduct.slug}`} className={styles.heroMedia}>
                {/* The catalog can store both local uploads and externally hosted images. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={resolveImageSrc(heroProduct.image)} alt="" fetchPriority="high" />
                <span>{heroProduct.name}</span>
                <span aria-hidden="true">↗</span>
              </Link>
            ) : <div className={styles.heroMark} aria-hidden="true">CS</div>}
          </section>
        </div>}

        {products.length > 0 && (
          <section aria-labelledby="home-products" className="cs-container">
            <div className={styles.sectionHeading}>
              <h2 id="home-products">{selected.length ? "Главные товары" : "Новинки каталога"}</h2>
              <Link href="/catalog">Смотреть все <span aria-hidden="true">↗</span></Link>
            </div>
            <div className={styles.products}>
              {products.map((product) => (
                <Link key={product.id} href={`/product/${product.slug}`} className={styles.product}>
                  <div className={styles.productImage}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {product.image ? <img src={resolveImageSrc(product.image)} alt="" loading="lazy" /> : <span aria-hidden="true">CS</span>}
                  </div>
                  <div className={styles.productInfo}>
                    <p>{product.brand || product.category.name}</p>
                    <h3>{product.name}</h3>
                    <span aria-hidden="true">↗</span>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        {news.length > 0 && (
          <section aria-labelledby="home-news" className="cs-container">
            <div className={styles.sectionHeading}>
              <h2 id="home-news">Новости</h2>
              <Link href="/news">Все новости <span aria-hidden="true">↗</span></Link>
            </div>
            <div className={styles.news}>
              {news.map((item) => (
                <Link key={item.id} href={`/news/${item.slug}`} className={styles.newsItem}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {item.image && <img src={resolveImageSrc(item.image)} alt="" loading="lazy" />}
                  <div>
                    <time dateTime={item.createdAt.toISOString()}>{item.createdAt.toLocaleDateString("ru-RU")}</time>
                    <h3>{item.title}</h3>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </main>
      <Footer />
    </>
  );
}
