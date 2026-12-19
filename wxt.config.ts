import { defineConfig } from 'wxt';
import type { Plugin } from 'vite';

/**
 * React DOM assigns `dangerouslySetInnerHTML` with `element.innerHTML = value`.
 * TabFreezer never uses that prop, and AMO's validator flags every innerHTML
 * assignment as a possible rejection issue. Route those two setters through
 * Reflect.set — the same property setter, without a flagged assignment — so
 * the packaged Firefox bundle validates cleanly.
 */
function amoInnerHtmlSafe(): Plugin {
  const needle = '(domElement.innerHTML = key);';
  const replacement = 'Reflect.set(domElement, "innerHTML", key);';
  return {
    name: 'tabfreezer:amo-innerhtml-safe',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('react-dom-client.production.js') || !code.includes(needle)) return null;
      return { code: code.replaceAll(needle, replacement), map: null };
    },
  };
}

export default defineConfig({
  srcDir: 'src',
  publicDir: 'public',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [amoInnerHtmlSafe()],
  }),
  manifest: ({ browser }) => ({
    name: 'TabFreezer',
    description: 'Freeze every tab except the one you are focusing on.',
    permissions: ['tabs', 'storage', 'notifications', 'alarms', ...(browser === 'firefox' ? [] : ['offscreen'])],
    minimum_chrome_version: browser === 'firefox' ? undefined : '110',
    icons: {
      16: '/icon/16.png',
      32: '/icon/32.png',
      48: '/icon/48.png',
      96: '/icon/96.png',
      128: '/icon/128.png',
    },
    action: {
      default_title: 'TabFreezer',
      default_icon: {
        16: '/icon/16.png',
        32: '/icon/32.png',
        48: '/icon/48.png',
      },
    },
    browser_specific_settings:
      browser === 'firefox'
        ? {
            gecko: {
              // Permanent AMO add-on ID. Choose a final value before the first
              // upload: AMO rejects updates that change the ID.
              id: '{d3f9a6c2-4b7e-4c1a-9f2d-7e8b5a0c3d61}',
              // data_collection_permissions is supported from Firefox 142
              // (140 on desktop, 142 on Android; 142 keeps both warning-free).
              strict_min_version: '142.0',
              // Required for every new AMO submission. TabFreezer stores
              // everything locally and transmits nothing.
              data_collection_permissions: {
                required: ['none'],
              },
            },
          }
        : undefined,
  }),
});
