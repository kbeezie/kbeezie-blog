"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

type NavItem = { slug: string; title: string; href: string };

export function MobileMenu({ items }: { items: NavItem[] }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  return (
    <nav id="primary-site-navigation" className="primary-menu main-navigation">
      <button
        type="button"
        id="pull"
        className="smenu-hide toggle-mobile-menu menu-toggle"
        aria-controls="primary-menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Menu
      </button>
      <div className="center-main-menu">
        <ul id="primary-menu" className={`pmenu ${open ? "mobile-open" : ""}`}>
          {items.map((item) => (
            <li key={item.href} className="menu-item">
              <Link
                href={item.href}
                aria-current={pathname === item.href ? "page" : undefined}
              >
                {item.title}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
