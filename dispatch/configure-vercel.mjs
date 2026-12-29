import { readFile, writeFile } from 'node:fs/promises'

const value = process.argv[2]
const backend = new URL(value)
if (backend.protocol !== 'https:' || backend.origin !== value || backend.username || backend.password) throw new Error('Provide the public HTTPS backend origin, without a trailing slash')
const path = new URL('../vercel.json', import.meta.url)
const config = JSON.parse(await readFile(path, 'utf8'))
const routes = ['/solicitar', '/seguimiento', '/panel', '/dispatch-assets/:path*', '/api/dispatch/:path*']
config.rewrites = [...(config.rewrites || []).filter(rule => !routes.includes(rule.source)), ...routes.map(source => ({ source, destination: backend.origin + source }))]
await writeFile(path, JSON.stringify(config, null, 2) + '\n')
console.log('Dispatch routing configured. Verify HTTPS, credentials, proxy cookies and end-to-end operation before deploying.')
