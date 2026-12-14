import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { SITE } from "@/lib/config";
import { getAllPages } from "@/lib/content";
import { MobileMenu } from "@/components/MobileMenu";

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: `${SITE.title} | ${SITE.tagline}`, template: `%s | ${SITE.title}` },
  description: SITE.description,
  // Bench builds get noindex until the DNS cutover flips SITE.url back to kbeezie.com.
  robots:
    SITE.url.includes("bench")
      ? { index: false, follow: false }
      : undefined,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const pages = getAllPages();

  const navItems = [
    { slug: "", title: "Home", href: "/" },
    ...pages
      .filter((p) => !["privacy", "disclaimer"].includes(p.slug))
      .map((p) => ({ slug: p.slug, title: p.title, href: `/${p.slug}/` })),
  ];

  return (
    <html lang="en">
      <body className="site-width">
        <div id="page" className="site">
          <header id="masthead" className="sheader site-header">
            <div className="container header-row">
              <div className="site-branding">
                <h1 className="site-title">{SITE.title}</h1>
              </div>
              <MobileMenu items={navItems} />
            </div>
            <div id="mobile-menu-overlay"></div>
          </header>

          <main id="main">
            <div id="content" className="site-content container py-4">
              {children}
            </div>
          </main>

          <footer id="colophon" className="site-footer">
            <div className="site-info">
              ©{new Date().getFullYear()}{" "}
              <a href="https://karlblessing.com" target="_blank" rel="noopener noreferrer">
                Karl Blessing
              </a>{" "}
              | <Link href="/disclaimer/">Disclaimer</Link> |{" "}
              <Link href="/privacy/">Privacy Notice</Link>
            </div>
          </footer>
        </div>
      </body>
    </html>
  );
}
