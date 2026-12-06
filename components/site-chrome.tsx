"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { SiteInstallButton } from "@/components/site-install-button";

const links = [["About", "/about"], ["Departments", "/departments"], ["Admissions", "/admissions"], ["How it works", "/how-it-works"], ["Community", "/#join-community"], ["Assessments", "/assessments"]];

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const path = usePathname();

  return (
    <header className="site-header">
      <Link href="/" className="brand" aria-label="T4SC home">
        <span className="brand-mark">T</span>
        <span>T4SC<span className="brand-period">.</span></span>
      </Link>
      <nav className={open ? "main-nav nav-open" : "main-nav"} aria-label="Main navigation">
        {links.map(([label, href]) => (
          <Link key={href} href={href} onClick={() => setOpen(false)} className={path === href ? "nav-active" : ""}>{label}</Link>
        ))}
      </nav>
      <div className="header-actions">
        <SiteInstallButton />
        <Link href="/login" className="nav-login">Team sign in</Link>
        <Link href="/portal" className="nav-portal">Applicant portal</Link>
        <Link href="/apply" className="button button-small">Apply now <ArrowUpRight size={15} /></Link>
      </div>
      <button type="button" className="mobile-nav-toggle" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <X /> : <Menu />}
      </button>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-main">
        <Link href="/" className="brand"><span className="brand-mark">T</span><span>T4SC<span className="brand-period">.</span></span></Link>
        <p>Tech 4 Skill Community<br /><span>Learn. Build. Play.</span></p>
        <div className="footer-links">
          <Link href="/#join-community">Join the community</Link>
          <Link href="/privacy-policy">Privacy</Link>
          <Link href="/accessibility">Accessibility</Link>
          <Link href="/code-of-conduct">Community conduct</Link>
          <Link href="/portal">Applicant portal</Link>
        </div>
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} T4SC</span>
        <span>Applications are screened. Submission does not guarantee admission.</span>
      </div>
    </footer>
  );
}
