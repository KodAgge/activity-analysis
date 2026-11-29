import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * The plan snapshot's template: `plan-snapshot.html` and `src/snapshot/`,
 * built after the app into `dist/plan-snapshot.html` as one file that
 * loads nothing, which `activity-analysis plan snapshot` fills with the
 * plan's data (`src/activity_analysis/plan/snapshot.py`).
 *
 * A page opened from a file can load no second module, script or font, so
 * every asset is inlined as a data URL and the script and stylesheet into
 * the page by `inlineIntoPage` below.
 */
export default defineConfig({
  plugins: [react(), inlineIntoPage()],
  build: {
    // The app's own build has just written `dist/`, and this adds one file to it.
    emptyOutDir: false,
    copyPublicDir: false,
    modulePreload: false,
    assetsInlineLimit: () => true,
    rolldownOptions: {
      input: 'plan-snapshot.html',
      output: { codeSplitting: false },
    },
  },
})

/** The page this build writes, and `snapshot.py`'s `TEMPLATE_NAME`. */
const PAGE = 'plan-snapshot.html'

/**
 * Moves the built script and stylesheet into the page and drops their
 * files, and fails the build on anything else it would have to load.
 *
 * In an inline script, `</script` would end the element and `<!--` can
 * change how the rest of it is parsed, so both are written with `\x3C` for
 * the `<`: the same character in a string, a template or a regular
 * expression, where the only occurrences in a bundle can be.
 */
function inlineIntoPage(): Plugin {
  return {
    name: 'inline-into-page',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const page = bundle[PAGE]
      if (page?.type !== 'asset') this.error(`no ${PAGE} in the bundle`)
      let html = String(page.source)
      for (const [fileName, file] of Object.entries(bundle)) {
        if (fileName === PAGE) continue
        if (file.type === 'chunk') {
          if (!file.isEntry) this.error(`the snapshot must be one script, and ${fileName} is a second`)
          const code = file.code.replace(/<(\/script|!--)/gi, '\\x3C$1')
          html = replaceTag(html, new RegExp(`<script[^>]*src="/${escape(fileName)}"[^>]*></script>`), () => `<script type="module">${code}</script>`)
        } else if (fileName.endsWith('.css')) {
          const css = String(file.source).replace(/<\/style/gi, '\\3C/style')
          html = replaceTag(html, new RegExp(`<link[^>]*href="/${escape(fileName)}"[^>]*>`), () => `<style>${css}</style>`)
        } else {
          this.error(`${fileName} would be a second file the snapshot loads; inline it`)
        }
        delete bundle[fileName]
      }
      page.source = html
    },
  }
}

/** Replaces the one tag `pattern` matches, through a function, since a bundle holds `$` freely. */
function replaceTag(html: string, pattern: RegExp, by: () => string): string {
  if (!pattern.test(html)) throw new Error(`${PAGE} has no tag matching ${String(pattern)}`)
  return html.replace(pattern, by)
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
