import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/mermaidTheme', () => ({ refreshMermaidTheme: refresh }));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture(initialTheme?: string) {
  let flushes = 0;
  const seenDuringFlush: (string | undefined)[] = [];
  const dataset: { theme?: string; themeSwitching?: string } = { theme: initialTheme };
  const root = {
    dataset,
    get offsetHeight() {
      flushes += 1;
      seenDuringFlush.push(dataset.themeSwitching);
      return 0;
    },
  };
  vi.stubGlobal('document', { documentElement: root });
  return { root, getFlushes: () => flushes, seenDuringFlush };
}

beforeEach(() => {
  refresh.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('nonblocking theme updates', () => {
  it.each(['light', 'dark'] as const)('applies the first %s theme synchronously', async (theme) => {
    const { root } = fixture();
    const { applyTheme } = await import('../src/lib/theme');
    applyTheme(theme);
    expect(root.dataset.theme).toBe(theme);
    expect(root.dataset.themeSwitching).toBeUndefined();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it.each(['light', 'dark'] as const)('does not rerender an unchanged %s theme', async (theme) => {
    const { getFlushes } = fixture(theme);
    const { applyTheme } = await import('../src/lib/theme');
    applyTheme(theme);
    expect(getFlushes()).toBe(0);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('suppresses transitions during a synchronous flush before diagrams refresh', async () => {
    const { root, getFlushes, seenDuringFlush } = fixture('light');
    const { applyTheme } = await import('../src/lib/theme');
    const order: string[] = [];
    refresh.mockImplementation(() => {
      order.push(`refresh:${root.dataset.theme}:${String(root.dataset.themeSwitching)}`);
      return Promise.resolve();
    });
    applyTheme('dark');
    applyTheme('dark');
    expect(getFlushes()).toBe(1);
    expect(seenDuringFlush).toEqual(['1']);
    expect(root.dataset.themeSwitching).toBeUndefined();
    expect(order).toEqual(['refresh:dark:undefined']);
  });

  it('does not wait for slow diagrams before applying another theme', async () => {
    const { root } = fixture('light');
    const { applyTheme } = await import('../src/lib/theme');
    refresh.mockReturnValue(new Promise(() => {}));
    applyTheme('dark');
    expect(root.dataset.theme).toBe('dark');
    applyTheme('light');
    expect(root.dataset.theme).toBe('light');
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('keeps the requested theme and handles a failed diagram refresh', async () => {
    const { root } = fixture('light');
    const { applyTheme } = await import('../src/lib/theme');
    const error = new Error('diagram unavailable');
    refresh.mockRejectedValue(error);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      applyTheme('dark');
      await Promise.resolve();
      expect(root.dataset.theme).toBe('dark');
      expect(warning).toHaveBeenCalledWith('图表主题刷新失败', error);
    } finally {
      warning.mockRestore();
    }
  });

  it('does not let older diagram completions restore an obsolete theme', async () => {
    const { root } = fixture('light');
    const { applyTheme } = await import('../src/lib/theme');
    const older = deferred();
    const newer = deferred();
    refresh.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    applyTheme('dark');
    applyTheme('light');
    newer.resolve();
    await newer.promise;
    older.resolve();
    await older.promise;
    expect(root.dataset.theme).toBe('light');
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('uses the effective DOM theme rather than a stale cached request', async () => {
    const { root } = fixture('light');
    const { applyTheme } = await import('../src/lib/theme');
    applyTheme('dark');
    root.dataset.theme = 'light';
    applyTheme('dark');
    expect(root.dataset.theme).toBe('dark');
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
