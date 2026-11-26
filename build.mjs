import { mkdir, readFile, writeFile } from 'node:fs/promises'

const [html, style, ...modules] = await Promise.all(
  ['index.html', 'style.css', 'catalog.mjs', 'rules.mjs', 'solver.mjs', 'app.mjs'].map(file =>
    readFile(new URL(`src/${file}`, import.meta.url), 'utf8')),
)

// Each module has an explicit boundary so the built page can run from disk.
const localImport = /^import \{[^}]*\} from '\.\/(?:catalog|rules|solver)\.mjs'\n/gm
const script = modules.map(source => source.replace(localImport, '').replace(/^export /gm, '')).join('\n')
const output = html
  .replace('<link rel="stylesheet" href="./style.css">', () => `<style>\n${style}</style>`)
  .replace('<script type="module" src="./app.mjs"></script>', '')
  .replace('</body>', () => `<script type="module">\n${script}</script>\n</body>`)

const destination = new URL('dist/', import.meta.url)
await mkdir(destination, { recursive: true })
await writeFile(new URL('index.html', destination), output)
