const activeRenderers = new Set<() => Promise<void>>();

export function registerMermaidRenderer(render: () => Promise<void>): () => void {
  activeRenderers.add(render);
  return () => activeRenderers.delete(render);
}

/** Refresh mounted diagrams without loading the rich editor on the welcome page. */
export async function refreshMermaidTheme(): Promise<void> {
  await Promise.all([...activeRenderers].map((render) => render()));
}
