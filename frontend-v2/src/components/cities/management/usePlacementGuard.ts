import { useCallback, useContext, useLayoutEffect } from 'react';
import { UNSAFE_NavigationContext } from 'react-router-dom';

let popGuard: ((event: PopStateEvent) => void) | null = null;
const forwardPop = (event: PopStateEvent): void => { popGuard?.(event); };
// Register before BrowserRouter: its earlier listener can unmount the workspace
// before a later window listener runs, even when that listener uses capture.
window.addEventListener('popstate', forwardPop, true);
if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener('popstate', forwardPop, true));

export default function usePlacementGuard(dirty: boolean, saving: boolean, register: (guard: () => boolean) => void): () => boolean {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const canLeave = useCallback((): boolean => !saving && (!dirty || window.confirm('Discard unsaved city positions?')), [dirty, saving]);
  useLayoutEffect(() => {
    register(canLeave);
    return () => register(() => true);
  }, [canLeave, register]);
  useLayoutEffect(() => {
    if (!dirty && !saving) return;
    const unload = (event: BeforeUnloadEvent): void => { event.preventDefault(); event.returnValue = ''; };
    // BrowserRouter has no data-router blocker. Keep this guard local to the placement workspace.
    const push = navigator.push, replace = navigator.replace;
    navigator.push = (...args) => { if (canLeave()) push.apply(navigator, args); };
    navigator.replace = (...args) => { if (canLeave()) replace.apply(navigator, args); };
    let index: number = window.history.state?.idx ?? 0;
    let restoring = false;
    const pop = (event: PopStateEvent): void => {
      if (restoring) { restoring = false; return; }
      const next: unknown = event.state?.idx;
      if (typeof next !== 'number' || next === index) return;
      if (canLeave()) { index = next; return; }
      event.stopImmediatePropagation();
      restoring = true;
      window.history.go(index - next);
    };
    window.addEventListener('beforeunload', unload);
    popGuard = pop;
    return () => {
      navigator.push = push; navigator.replace = replace;
      window.removeEventListener('beforeunload', unload);
      if (popGuard === pop) popGuard = null;
    };
  }, [dirty, saving, canLeave, navigator]);
  return canLeave;
}
