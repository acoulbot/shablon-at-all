"use client";

import Link from "next/link";
import Image from "next/image";
import { EditableText } from "@/components/InlineEdit";

export default function Footer() {
  return (
    <footer className="cs-site-footer">
      <div className="cs-container">
        <div className="cs-footer-main">
          <div className="cs-footer-brand">
            <Link href="/" className="cs-brand cs-brand-footer"><Image src="/logo.svg" alt="" width={44} height={44}/><span><strong>CloudStuff</strong><small>каталог и информация</small></span></Link>
            <EditableText contentKey="footer_description_v2" defaultValue="Каталог CloudStuff: информация о товарах, разделах и обновлениях проекта." as="p" className="cs-footer-description" multiline />
          </div>
          <div><h3>Каталог</h3><Link href="/catalog">Все категории</Link><Link href="/wholesale">Оптовым клиентам</Link><Link href="/news">Новости и материалы</Link></div>
          <div><h3>Информация</h3><Link href="/about">О компании</Link><Link href="/returns">Возврат и обмен</Link><Link href="/privacy">Конфиденциальность</Link></div>
          <div><h3>Контакты</h3><a href="mailto:info@cloudstuff.ru">info@cloudstuff.ru</a><a href="https://t.me/cloudstuff_ru" target="_blank" rel="noopener noreferrer">Telegram</a><EditableText contentKey="footer_hours" defaultValue="ПН–ВС, 10:00–22:00" as="p" className="cs-footer-hours" /></div>
        </div>
        <div className="cs-footer-bottom"><span>© {new Date().getFullYear()} CloudStuff. Все права защищены.</span><EditableText contentKey="footer_legal_v2" defaultValue="Информация на сайте носит ознакомительный характер. Сведения о товарах и условиях их оборота должны соответствовать действующим требованиям законодательства." as="p" className="cs-footer-legal" multiline /></div>
      </div>
    </footer>
  );
}
