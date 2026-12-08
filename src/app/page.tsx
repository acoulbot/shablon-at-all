import Header from "@/components/Header";
import Footer from "@/components/Footer";
import ProductCard from "@/components/ProductCard";
import ScrollReveal from "@/components/ScrollReveal";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { SortableCategories } from "@/components/EditableSection";
import { EditableText } from "@/components/InlineEdit";

export const revalidate = 60;

export default async function HomePage() {
  const [categoriesRaw, featuredProducts, totalProducts, latestNews] = await Promise.all([
    prisma.category.findMany({
      where: { parentId: null },
      orderBy: { order: "asc" },
      include: {
        _count: { select: { products: true } },
        children: { select: { _count: { select: { products: true } } } },
      },
    }),
    prisma.product.findMany({
      take: 8,
      orderBy: [{ isFeatured: "desc" }, { updatedAt: "desc" }],
      include: { category: true },
    }),
    prisma.product.count(),
    prisma.news.findMany({
      where: { published: true, type: "article" },
      take: 3,
      orderBy: { createdAt: "desc" },
      select: { id: true, title: true, slug: true, excerpt: true, image: true, createdAt: true },
    }),
  ]);

  const categories = categoriesRaw
    .map((category) => ({
      id: category.id,
      name: category.name,
      slug: category.slug,
      icon: category.icon,
      _count: {
        products: category._count.products + category.children.reduce((sum, child) => sum + child._count.products, 0),
      },
    }))
    .filter((category) => category._count.products > 0)
    .slice(0, 8);

  const featured = featuredProducts.filter((product) => product.category);

  const websiteLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "CloudStuff",
    url: process.env.NEXT_PUBLIC_BASE_URL || "https://cloudstuff.ru",
    potentialAction: {
      "@type": "SearchAction",
      target: `${process.env.NEXT_PUBLIC_BASE_URL || "https://cloudstuff.ru"}/catalog?search={search_term_string}`,
      "query-input": "required name=search_term_string",
    },
  };

  return (
    <>
      <Header />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteLd) }} />
      <main className="flex-1 bg-[#F7F9FB]">
        <section className="cs-hero-wrap">
          <div className="cs-container">
            <div className="cs-hero">
              <div className="cs-hero-copy">
                <div className="cs-eyebrow"><span className="cs-eyebrow-dot" /> CLOUDSTUFF / КАТАЛОГ</div>
                <h1><EditableText contentKey="home_hero_title" defaultValue="Всё нужное для ваших устройств" as="span" className="" /> — <span>в одном месте</span></h1>
                <EditableText contentKey="home_hero_description" defaultValue="Понятный каталог, подробные карточки и удобная навигация. Найдите нужную категорию или воспользуйтесь поиском." as="p" className="max-w-[490px]" />
                <div className="cs-hero-actions">
                  <Link href="/catalog" className="cs-button-primary">Перейти в каталог <span aria-hidden="true">↗</span></Link>
                  <Link href="/about" className="cs-button-secondary">О CloudStuff</Link>
                </div>
                <div className="cs-hero-meta">
                  <span><strong>{totalProducts.toLocaleString("ru-RU")}</strong> позиций в базе каталога</span>
                  <span className="cs-meta-separator" />
                  <span><strong>{categories.length}</strong> основных разделов</span>
                </div>
              </div>
              <div className="cs-hero-art" aria-label="Абстрактная векторная иллюстрация CloudStuff" role="img">
                <div className="cs-art-orbit cs-art-orbit-one" />
                <div className="cs-art-orbit cs-art-orbit-two" />
                <div className="cs-art-cloud"><span /><span /><span /></div>
                <div className="cs-art-tile cs-art-tile-top"><span className="cs-art-tile-icon">⌁</span><span>Cloud</span></div>
                <div className="cs-art-device">
                  <div className="cs-art-device-screen"><div className="cs-art-screen-line" /><div className="cs-art-screen-line short" /><div className="cs-art-screen-chip" /></div>
                  <div className="cs-art-device-button" />
                </div>
                <div className="cs-art-tile cs-art-tile-bottom"><span className="cs-art-tile-mark">CS</span><span>CloudStuff</span></div>
                <div className="cs-art-spark spark-one">✳</div><div className="cs-art-spark spark-two">✦</div>
              </div>
            </div>
          </div>
        </section>

        <section className="cs-container cs-section-tight">
          <div className="cs-info-strip">
            <div><span className="cs-info-icon">⌕</span><div><strong>Удобный поиск</strong><small>Находите позиции по названию</small></div></div>
            <div><span className="cs-info-icon">▦</span><div><strong>Структурированный каталог</strong><small>Разделы и подкатегории</small></div></div>
            <div><span className="cs-info-icon">↗</span><div><strong>Подробные карточки</strong><small>Информация о товарах</small></div></div>
          </div>
        </section>

        {categories.length > 0 && (
          <ScrollReveal>
            <section className="cs-container cs-section">
              <div className="cs-section-heading">
                <div><span className="cs-kicker">НАВИГАЦИЯ</span><h2>Выберите раздел</h2><p>Основные категории каталога CloudStuff</p></div>
                <Link href="/catalog" className="cs-text-link">Все категории <span aria-hidden="true">→</span></Link>
              </div>
              <SortableCategories categories={categories} />
            </section>
          </ScrollReveal>
        )}

        {featured.length > 0 && (
          <ScrollReveal>
            <section className="cs-container cs-section">
              <div className="cs-section-heading">
                <div><span className="cs-kicker">КАТАЛОГ</span><h2>Подборка товаров</h2><p>Карточки из существующего каталога</p></div>
                <Link href="/catalog" className="cs-text-link">Открыть каталог <span aria-hidden="true">→</span></Link>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
                {featured.map((product) => (
                  <ProductCard
                    key={product.id}
                    id={product.id}
                    name={product.name}
                    slug={product.slug}
                    description={product.description}
                    image={product.image}
                    categorySlug={product.category.slug}
                    categoryName={product.category.name}
                    brand={product.brand}
                  />
                ))}
              </div>
            </section>
          </ScrollReveal>
        )}

        <ScrollReveal>
          <section className="cs-container cs-section">
            <div className="cs-editorial-panel">
              <div className="cs-editorial-symbol" aria-hidden="true"><span>CS</span><i /><b /></div>
              <div className="cs-editorial-copy">
                <span className="cs-kicker">CLOUDSTUFF</span>
                <h2>Каталог без лишних шагов</h2>
                <p>Мы обновляем структуру магазина, чтобы навигация, поиск и информация о позициях были понятными на любом устройстве.</p>
                <Link href="/catalog" className="cs-button-primary">Изучить каталог <span aria-hidden="true">↗</span></Link>
              </div>
            </div>
          </section>
        </ScrollReveal>

        {latestNews.length > 0 && (
          <ScrollReveal>
            <section className="cs-container cs-section cs-section-bottom">
              <div className="cs-section-heading">
                <div><span className="cs-kicker">ИНФОРМАЦИЯ</span><h2>Новости и материалы</h2><p>Последние публикации CloudStuff</p></div>
                <Link href="/news" className="cs-text-link">Все публикации <span aria-hidden="true">→</span></Link>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {latestNews.map((item) => (
                  <Link key={item.id} href={`/news/${item.slug}`} className="cs-news-card">
                    <div className="cs-news-image">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {item.image ? <img src={item.image.startsWith("/uploads/") ? `/api${item.image}` : item.image.startsWith("/") ? `/api/static${item.image}` : item.image} alt="" loading="lazy" /> : <span>CS</span>}
                    </div>
                    <div className="cs-news-body"><time>{new Date(item.createdAt).toLocaleDateString("ru-RU")}</time><h3>{item.title}</h3><p>{item.excerpt || "Открыть публикацию и прочитать подробнее."}</p><span>Читать материал ↗</span></div>
                  </Link>
                ))}
              </div>
            </section>
          </ScrollReveal>
        )}
      </main>
      <Footer />
    </>
  );
}
