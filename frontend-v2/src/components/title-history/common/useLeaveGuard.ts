import { useEffect } from 'react';

const isInternalNavigation = (event: MouseEvent): boolean => {
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!(link instanceof HTMLAnchorElement)) return false;
  const newTab = link.target === '_blank' || event.ctrlKey || event.metaKey || event.shiftKey;
  if (newTab || link.hasAttribute('download')) return false;
  return link.origin === window.location.origin && link.pathname !== window.location.pathname;
};

/**
 * Warns before leaving the page. While busy, in-app links are blocked outright;
 * with unsaved work they ask for confirmation first.
 */
export function useLeaveGuard(unsaved: boolean, busy: boolean, message: string): void {
  useEffect(() => {
    if (!unsaved && !busy) return;
    const unload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    const navigate = (event: MouseEvent): void => {
      if (!isInternalNavigation(event)) return;
      if (busy || !window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', navigate, true);
    return () => {
      window.removeEventListener('beforeunload', unload);
      document.removeEventListener('click', navigate, true);
    };
  }, [unsaved, busy, message]);
}
