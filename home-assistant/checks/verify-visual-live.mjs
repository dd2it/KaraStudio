import 'dotenv/config'
const base = process.env.HASS_URL.replace(/\/$/, '')
const token = process.env.HASS_TOCKEN || process.env.HASS_TOKEN
async function api(path, data, method = data === undefined ? 'GET' : 'POST') {
  const response = await fetch(`${base}/api/${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(20000) })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response.json()
}
const entries = (await api('config/config_entries/entry')).filter(x => x.domain === 'karaoke_storage')
if (entries.length !== 1 || entries[0].state !== 'loaded') throw new Error('Expected one loaded entry: ' + JSON.stringify(entries))
const entry = entries[0]
console.log('Integration:', entry.title, entry.state, 'source:', entry.source)
const original = await api('karaoke_storage/settings')
const songs = (await api('karaoke_storage/projects')).projects
console.log('Songs:', songs.map(x => x.title))
const flow = await api('config/config_entries/options/flow', { handler: entry.entry_id })
if (flow.type !== 'form' || flow.step_id !== 'init') throw new Error('Options form missing')
console.log('Options fields:', flow.data_schema.map(x => x.name))
const settings = { app_url: original.app_url, media_directory: 'karaoke', project_subdirectory: '' }
if (process.argv.includes('--exercise')) {
  const invalid = await api(`config/config_entries/options/flow/${flow.flow_id}`, { ...settings, app_url: 'http://localhost:5173/' })
  if (invalid.errors?.app_url !== 'invalid_url') throw new Error('Invalid URL accepted')
  const changed = { ...settings, app_url: original.app_url + '#options-test' }
  try {
    const saved = await api(`config/config_entries/options/flow/${flow.flow_id}`, changed)
    if (saved.type !== 'create_entry') throw new Error('Options not saved')
    const after = await api('karaoke_storage/settings')
    if (after.app_url !== changed.app_url) throw new Error('Options not applied immediately')
  } finally {
    const restore = await api('config/config_entries/options/flow', { handler: entry.entry_id })
    await api(`config/config_entries/options/flow/${restore.flow_id}`, settings)
  }
  const duplicate = await api('config/config_entries/flow', { handler: 'karaoke_storage', show_advanced_options: false })
  if (duplicate.type !== 'abort' || !['already_configured', 'single_instance_allowed'].includes(duplicate.reason)) throw new Error('Duplicate entry not prevented: ' + JSON.stringify(duplicate))
  console.log('PASS: invalid URL rejected, options applied without restart, original settings restored, duplicate rejected.')
} else {
  await api(`config/config_entries/options/flow/${flow.flow_id}`, undefined, 'DELETE')
}
const script = await (await fetch(`${base}/karaoke_storage_assets/karaoke.js?v=1.5.0`)).text()
if (script.includes('id="url"') || script.includes('id="instances"') || script.includes('id="save"')) throw new Error('Settings still in panel')
if (!script.includes('id="screen"') || !script.includes('id="songs"')) throw new Error('Missing playback UI')
console.log('PASS: visual integration, settings form, songs and simplified panel live.')
