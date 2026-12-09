async page => {
  await page.evaluate(async () => {
    await import('/home-assistant/custom_components/karaoke_storage/frontend/karaoke.js')
    const panel = document.createElement('karaoke-panel')
    document.body.replaceChildren(panel)
    window.widgetCalls = []
    panel.hass = {
      user: { is_admin: true },
      states: { 'media_player.test_tv': { state: 'idle' } },
      callApi: async (method, path, data) => {
        window.widgetCalls.push({ method, path, data })
        return { app_url: '', players: [{ entity_id: 'media_player.test_tv', name: 'TV de test', state: 'idle' }], discovered: [{ name: 'Karaoke - PC', url: 'http://192.168.0.20:5173/' }] }
      },
      callService: async (domain, service, data) => { window.widgetCalls.push({ domain, service, data }) },
    }
  })
  await page.getByLabel('Découverte réseau').selectOption('http://192.168.0.20:5173/')
  if (await page.getByLabel('Adresse de l’application').inputValue() !== 'http://192.168.0.20:5173/') throw new Error('Discovery selection failed')
  await page.getByRole('button', { name: 'Enregistrer l’adresse' }).click()
  await page.getByLabel('Chromecast / Google TV').selectOption('media_player.test_tv')
  await page.getByRole('button', { name: 'Caster la page' }).click()
  const calls = await page.evaluate(() => window.widgetCalls)
  if (!calls.some(call => call.method === 'POST' && call.data.app_url === 'http://192.168.0.20:5173/')) throw new Error('Save failed')
  if (!calls.some(call => call.service === 'cast_page' && call.data.entity_id === 'media_player.test_tv')) throw new Error('Cast failed')
  await page.getByLabel('Adresse de l’application').fill('javascript:alert(1)')
  await page.getByRole('button', { name: 'Afficher ici', exact: true }).click()
  if (await page.locator('#page').getAttribute('src')) throw new Error('Unsafe URL loaded')
  console.log('PASS: discovered URL selection, save, Cast service call, unsafe URL rejected.')
}
