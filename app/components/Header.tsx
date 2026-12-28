import { useState, useRef, useEffect } from 'react';
import { Logo } from '~/images/icons';
import AccountHub from './AccountHub';
import Sidebar from './Sidebar';
import type { TeamSummary } from '~/server/team_model';
import type { HostingConfig } from '~/server/db_config';

interface HeaderProps {
  user?: {
    id: string;
    username: string;
  };
  isAdmin?: boolean;
  teams?: TeamSummary[];
  unassignedCount?: number;
  isSubscribed?: boolean;
  /** How this deployment is hosted (ADR-0017). Required, so no layout can
   *  forget it and silently show a self-hosted user dead marketing links. */
  hosting: HostingConfig;
  /** Draws the header on the marketing site's night sky (SiteLayout sets it). */
  night?: boolean;
}

// The marketing pages' night sky: solid airglow green in place of the app's
// brighter green.
const NIGHT_ACCOUNT_BUTTON =
  "bg-airglow-300 font-semibold text-night-950 hover:bg-airglow-300 hover:brightness-110 dark:bg-airglow-300 dark:hover:bg-airglow-300";

export default function Header({ user, isAdmin, teams, unassignedCount, isSubscribed, hosting, night = false }: HeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const siteLogo = hosting.siteLogo;


  // Close on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        mobileOpen &&
        menuRef.current &&
        !menuRef.current.contains(event.target as Node) &&
        !buttonRef.current?.contains(event.target as Node)
      ) {
        setMobileOpen(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [mobileOpen]);

  // Close on ESC
  useEffect(() => {
    function handleEsc(event: KeyboardEvent) {
      if (mobileOpen && event.key === 'Escape') {
        setMobileOpen(false);
        buttonRef.current?.focus();
      }
    }

    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [mobileOpen]);

  // Lock body scroll when menu open
  useEffect(() => {
    document.body.style.overflow = mobileOpen ? 'hidden' : '';
  }, [mobileOpen]);

  function closeMenu() {
    setMobileOpen(false);
  }

  return (
    <header
      className={`relative flex items-center px-4 py-3 ${night
        ? 'bg-night-950 text-slate-100'
        : 'bg-gradient-to-b from-sky-400 to-white dark:from-black dark:to-gray-900'
        }`}
    >
      {/* Logo */}
      <a href="/" className="flex items-center">
        <Logo size="2xl" className="mr-2" />
        <div className={`text-2xl font-bold ${siteLogo ? "hidden sm:block" : ""}`}>
          Retrograde
        </div>

        {siteLogo && (
          <div className="ml-4 border-l-2 border-gray-900 dark:border-gray-100 px-4 py-1">
            <img
              src={siteLogo.light}
              alt={siteLogo.alt}
              className="h-8 dark:hidden"
            />
            <img
              src={siteLogo.dark}
              alt={siteLogo.alt}
              className="h-8 hidden dark:block"
            />
          </div>
        )}
      </a>

      <div className="flex-grow" />

      {/* Desktop Nav */}
      <nav className="hidden sm:flex items-center gap-6 mr-4">
        {/* A self-hosted instance has no marketing site to link to. */}
        {!hosting.selfHosted && (
          <>
            <a href="/about" className="hover:underline">
              About
            </a>
            <a href="/contact" className="hover:underline">
              Contact
            </a>
          </>
        )}
        {user && (
          <a href="/app/dashboard" className="hover:underline">
            Dashboard
          </a>
        )}
        <AccountHub
          user={user}
          hideLogout={hosting.hideLogout}
          passwordSignIn={hosting.passwordSignIn}
          buttonClassName={night ? NIGHT_ACCOUNT_BUTTON : undefined}
        />
      </nav>

      {/* Hamburger */}
      <button
        ref={buttonRef}
        className="sm:hidden relative z-50"
        onClick={() => setMobileOpen(!mobileOpen)}
        aria-expanded={mobileOpen}
        aria-controls="mobile-menu"
        aria-label="Toggle navigation menu"
      >
        <svg
          className="w-6 h-6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          viewBox="0 0 24 24"
        >
          {mobileOpen ? (
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M6 18L18 6M6 6l12 12"
            />
          ) : (
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M4 6h16M4 12h16M4 18h16"
            />
          )}
        </svg>
      </button>

      {/* Overlay */}
      <div className={`fixed inset-0 bg-black/30 backdrop-blur-sm transition-opacity duration-200 sm:hidden ${mobileOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`} />

      {/* Mobile Menu */}
      <div
        id="mobile-menu"
        ref={menuRef}
        className={`fixed top-0 right-0 h-full w-72 bg-white text-gray-900 dark:bg-gray-900 dark:text-gray-100 shadow-xl transform transition-transform duration-300 ease-in-out sm:hidden z-50 flex flex-col gap-6 p-6 overflow-y-auto ${mobileOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
        role="menu"
      >
        <AccountHub user={user} hideLogout={hosting.hideLogout} passwordSignIn={hosting.passwordSignIn} closeMenu={closeMenu} />
        {user && (
          <>
            <Sidebar isAdmin={isAdmin} teams={teams} unassignedCount={unassignedCount} isSubscribed={isSubscribed} onNavigate={closeMenu} />
            <div className="border-t border-gray-200 dark:border-gray-700" />
          </>
        )}
        {!hosting.selfHosted && (
          <>
            <a href="/about" className="hover:underline" onClick={closeMenu}>
              About
            </a>
            <a href="/contact" className="hover:underline" onClick={closeMenu}>
              Contact
            </a>
          </>
        )}
      </div>
    </header>
  );
}
