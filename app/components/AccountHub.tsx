import { useCallback, useState, useRef, useEffect } from 'react';
import { MoonIcon, SunIcon, UserIcon, ComputerIcon, KeyboardIcon, LogoutIcon } from '~/images/icons';
import { useTheme } from '~/hooks/useTheme';
import Button from './Button';
import { HotkeysModal } from './HotkeysModal';

interface AccountHubProps {
  user?: {
    id: string;
    username: string;
  };
  closeMenu?: () => void;
  /** HIDE_LOGOUT (ADR-0017): an SSO deployment that signs users straight back
   *  in hides logout, since the button would only bounce them. */
  hideLogout: boolean;
  /** Offers a password change, where Retrograde keeps the accounts (ADR-0030). */
  passwordSignIn?: boolean;
  /** Restyles the account button for a page with its own palette. */
  buttonClassName?: string;
}

export default function AccountHub({ user, closeMenu, hideLogout, passwordSignIn, buttonClassName }: AccountHubProps) {
  const [open, setOpen] = useState(false);
  const [hotkeysOpen, setHotkeysOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { theme, resolvedTheme, setTheme } = useTheme();

  // Close on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        open &&
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
        closeMenu?.();
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  // Close on ESC
  useEffect(() => {
    function handleEsc(e: KeyboardEvent) {
      if (open && e.key === 'Escape') {
        setOpen(false);
        closeMenu?.();
        buttonRef.current?.focus();
      }
    }

    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [open]);

  function openHotkeys() {
    setOpen(false);
    closeMenu?.();
    setHotkeysOpen(true);
  }

  const closeHotkeys = useCallback(() => {
    setHotkeysOpen(false);
    buttonRef.current?.focus();
  }, []);

  return (
    <div className={`relative ${open ? 'z-60' : 'z-30'}`} ref={containerRef}>
      {user ? (
        <Button
          ref={buttonRef}
          onClick={() => setOpen(!open)}
          color='secondary'
          text={user?.username}
          icon={<UserIcon size="md" />}
          className={`px-4 py-2 ${buttonClassName ?? ""}`}
          aria-expanded={open}
          aria-haspopup="menu"
        />
      ) : (
        <Button
          as="a"
          href="/auth/login"
          variant='solid'
          color='secondary'
          text={"Log In"}
          icon={<UserIcon size="md" />}
          className={`px-4 py-2 ${buttonClassName ?? ""}`}
        />
      )}

      {/* Dropdown */}
      <div
        className={`absolute right-0 mt-2 w-60 bg-white dark:bg-gray-900 shadow-lg rounded-lg border border-green-500 transition-all duration-200 origin-top-right ${open
          ? 'opacity-100 scale-100'
          : 'opacity-0 scale-95 pointer-events-none'
          }`}
        role="menu"
      >
        <div className="py-4 px-2 flex flex-col gap-2">
          <div className="inline-flex justify-between items-center w-full px-4 py-2">
            <div className="text-sm font-semibold mr-1">
              Theme
            </div>
            <Button
              onClick={() => setTheme('light')}
              variant="text"
              icon={<SunIcon size="sm" />}
              title="Light Mode"
            />
            <Button
              onClick={() => setTheme('dark')}
              variant="text"
              icon={<MoonIcon size="sm" />}
              title="Dark Mode"
            />
            <Button
              onClick={() => setTheme('system')}
              variant="text"
              icon={<ComputerIcon size="sm" />}
              title="System Default"
            />
          </div>

          <Button
            onClick={openHotkeys}
            variant="text"
            text="Hotkeys"
            icon={<KeyboardIcon size="sm" />}
            className="w-full justify-start"
          />

          {passwordSignIn && user && (
            <Button
              as="a"
              href="/auth/change-password"
              variant="text"
              text="Change password"
              icon={<UserIcon size="sm" />}
              className="w-full justify-start"
            />
          )}

          {/* Log Out */}
          {!hideLogout &&
            <>
              <div className="border-t border-gray-200 dark:border-gray-700" />
              <Button
                as="a"
                href="/auth/logout"
                variant="text"
                color="danger"
                text="Logout"
                icon={<LogoutIcon size="sm" />}
                className="w-full justify-start"
              />
            </>
          }
        </div>
      </div>

      <HotkeysModal isOpen={hotkeysOpen} onClose={closeHotkeys} />
    </div>
  );
}
