import { useEffect } from 'react';

export function useDialogViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const root = document.documentElement;
    const touch = window.matchMedia('(pointer: coarse)');
    function clearViewport() {
      root.removeAttribute('data-dialog-viewport');
      root.style.removeProperty('--dialog-viewport-height');
      root.style.removeProperty('--dialog-viewport-center');
    }

    const updateViewport = () => {
      if (!touch.matches || viewport.scale !== 1 || window.innerHeight - viewport.height < 80) {
        clearViewport();
        return;
      }

      root.style.setProperty('--dialog-viewport-height', viewport.height + 'px');
      root.style.setProperty('--dialog-viewport-center', viewport.offsetTop + viewport.height / 2 + 'px');
      root.setAttribute('data-dialog-viewport', '');
    };

    updateViewport();
    viewport.addEventListener('resize', updateViewport);
    viewport.addEventListener('scroll', updateViewport);
    return () => {
      viewport.removeEventListener('resize', updateViewport);
      viewport.removeEventListener('scroll', updateViewport);
      clearViewport();
    };
  }, []);
}
