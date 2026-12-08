"use client";

import Link from "next/link";
import Image from "next/image";
import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

interface SearchResult {
  id: string;
  name: string;
  slug: string;
  price: number;
  image: string;
  inStock: number;
  category: { name: string; slug: string };
}

export default function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [cartCount, setCartCount] = useState(0);
  const [suggestions, setSuggestions] = useState<SearchResult[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();

  useEffect(() => {
    const syncCart = () => {
      try {
        const raw = localStorage.getItem("cart");
        const items = raw ? JSON.parse(raw) as { quantity: number }[] : [];
        setCartCount(items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0));
      } catch { setCartCount(0); }
    };
    syncCart();
    window.addEventListener("cart-updated", syncCart);
    const interval = window.setInterval(syncCart, 3000);
    return () => { window.clearInterval(interval); window.removeEventListener("cart-updated", syncCart); };
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) setShowSuggestions(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current); }, []);

  const handleSearchInput = (value: string) => {
    setSearchQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (value.trim().length < 2) { setSuggestions([]); setShowSuggestions(false); return; }
    debounceRef.current = setTimeout(async () => {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(value.trim())}`);
        if (!response.ok) return;
        const data = await response.json();
        setSuggestions(Array.isArray(data) ? data : []);
        setShowSuggestions(Array.isArray(data) && data.length > 0);
      } catch { setSuggestions([]); }
    }, 280);
  };

  const handleSearch = () => {
    const query = searchQuery.trim();
    if (!query) return;
    router.push(`/catalog?search=${encodeURIComponent(query)}`);
    setSearchQuery(""); setMenuOpen(false); setShowSuggestions(false);
  };

  const goToProduct = (slug: string) => {
    router.push(`/product/${slug}`);
    setSearchQuery(""); setShowSuggestions(false); setMenuOpen(false);
  };

  const getImageSrc = (image: string) => {
    if (!image) return "";
    if (image.startsWith("http")) return image;
    if (image.startsWith("/uploads/")) return `/api${image}`;
    if (image.startsWith("/")) return `/api/static${image}`;
    return image;
  };

  const renderSearchBox = (compact = false) => (
    <div className={`cs-search relative ${compact ? "w-full" : "w-full max-w-[560px]"}`} ref={compact ? undefined : searchRef}>
      <form onSubmit={(event) => { event.preventDefault(); handleSearch(); }}>
        <input value={searchQuery} onChange={(event) => handleSearchInput(event.target.value)} onFocus={() => suggestions.length > 0 && setShowSuggestions(true)} placeholder="Поиск по каталогу" aria-label="Поиск по каталогу" />
        <button type="submit" aria-label="Найти"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" strokeWidth="1.7"/><path d="m16 16 4.2 4.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg></button>
      </form>
      {showSuggestions && suggestions.length > 0 && (
        <div className="cs-search-results">
          {suggestions.slice(0, 6).map((item) => (
            <button type="button" key={item.id} onClick={() => goToProduct(item.slug)}>
              <span className="cs-search-thumb">{item.image ? <Image src={getImageSrc(item.image)} alt="" fill sizes="40px" className="object-contain"/> : "CS"}</span>
              <span className="min-w-0 flex-1"><strong>{item.name}</strong><small>{item.category?.name || "Каталог"}</small></span>
              <span className="cs-search-price">{Number(item.price || 0).toLocaleString("ru-RU")} ₽</span>
            </button>
          ))}
          <button type="button" className="cs-search-all" onClick={handleSearch}>Все результаты →</button>
        </div>
      )}
    </div>
  );

  return (
    <header className="cs-site-header">
      <div className="cs-topline"><div className="cs-header-container"><span>Каталог аксессуаров и товаров CloudStuff</span><span className="hidden sm:inline">Информация и поддержка: <a href="mailto:info@cloudstuff.ru">info@cloudstuff.ru</a></span></div></div>
      <div className="cs-header-container cs-header-main">
        <Link href="/" className="cs-brand" aria-label="CloudStuff — главная">
          <Image src="/logo.svg" alt="" width={48} height={48} priority />
          <span><strong>CloudStuff</strong><small>каталог и информация</small></span>
        </Link>
        <div className="hidden md:block flex-1">{renderSearchBox()}</div>
        <div className="cs-header-actions">
          <Link href="/wishlist" className="cs-header-action" aria-label="Избранное"><span>♡</span><small>Избранное</small></Link>
          <Link href="/compare" className="cs-header-action hidden sm:flex" aria-label="Сравнение"><span>⇄</span><small>Сравнение</small></Link>
          <Link href="/cart" className="cs-header-action cs-cart-action" aria-label={`Корзина, ${cartCount} товаров`}><span><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3.5 4.5h2l1.8 10.1a2 2 0 0 0 2 1.65h7.9a2 2 0 0 0 1.95-1.55L21 8H7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/><circle cx="10" cy="20" r="1.35" fill="currentColor"/><circle cx="18" cy="20" r="1.35" fill="currentColor"/></svg>{cartCount > 0 && <i>{cartCount > 99 ? "99+" : cartCount}</i>}</span><small>Корзина</small></Link>
          <button type="button" className="cs-mobile-menu-button md:hidden" onClick={() => setMenuOpen((open) => !open)} aria-label={menuOpen ? "Закрыть меню" : "Открыть меню"}>{menuOpen ? "×" : "☰"}</button>
        </div>
      </div>
      <nav className="cs-desktop-nav hidden md:block"><div className="cs-header-container"><Link href="/catalog">Каталог</Link><Link href="/wholesale">Оптовым клиентам</Link><Link href="/about">О компании</Link><Link href="/news">Новости и материалы</Link></div></nav>
      {menuOpen && <div className="cs-mobile-panel md:hidden">{renderSearchBox(true)}<nav><Link href="/catalog" onClick={() => setMenuOpen(false)}>Каталог</Link><Link href="/wholesale" onClick={() => setMenuOpen(false)}>Оптовым клиентам</Link><Link href="/about" onClick={() => setMenuOpen(false)}>О компании</Link><Link href="/news" onClick={() => setMenuOpen(false)}>Новости и материалы</Link><Link href="/wishlist" onClick={() => setMenuOpen(false)}>Избранное</Link></nav></div>}
    </header>
  );
}
