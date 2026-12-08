"use client";

import Image from "next/image";
import Link from "next/link";

interface ProductCardProps {
  id: string;
  name: string;
  slug: string;
  description?: string;
  image: string;
  categorySlug: string;
  categoryName?: string;
  brand?: string;
}

export default function ProductCard({ name, slug, description, image, categoryName, brand }: ProductCardProps) {
  const imageSrc = image?.startsWith("/uploads/") ? `/api${image}` : image?.startsWith("/") ? `/api/static${image}` : image;

  return (
    <article className="cs-product-card group">
      <Link href={`/product/${slug}`} className="block" aria-label={`Открыть карточку: ${name}`}>
        <div className="cs-product-image">
          {imageSrc ? (
            <Image src={imageSrc} alt={name} fill sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 280px" className="object-contain p-4 transition-transform duration-500 group-hover:scale-105" />
          ) : (
            <div className="cs-product-placeholder"><span>CS</span><small>Изображение отсутствует</small></div>
          )}
          <span className="cs-product-arrow" aria-hidden="true">↗</span>
        </div>
      </Link>
      <div className="cs-product-content">
        <div className="cs-product-meta">{categoryName || brand || "Каталог CloudStuff"}</div>
        <Link href={`/product/${slug}`}><h3>{name}</h3></Link>
        {description && <p>{description}</p>}
        <Link href={`/product/${slug}`} className="cs-product-link">Открыть карточку <span aria-hidden="true">→</span></Link>
      </div>
    </article>
  );
}
