import { useCallback, useLayoutEffect, useState } from 'react';
import { readAppearance, writeAppearance, type Appearance } from '../lib/appearance';
import { commitInstantThemeChange } from '../lib/theme';

/** Display-only, independent of the native light/dark preference and document state. */
export function useAppearance() {
  const [appearance, setAppearance] = useState(readAppearance);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (root.dataset.appearance === appearance) return;
    if (!root.dataset.appearance) {
      root.dataset.appearance = appearance;
      return;
    }
    commitInstantThemeChange(() => {
      root.dataset.appearance = appearance;
    });
  }, [appearance]);

  const changeAppearance = useCallback((value: Appearance) => {
    setAppearance(value);
    writeAppearance(value);
  }, []);

  return { appearance, changeAppearance };
}
