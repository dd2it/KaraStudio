async page => {
  await page.goto((process.env.HASS_PUBLIC_URL || 'https://homeassistant.local:8123') + '/karaoke_storage_assets/receiver/index.html');
  await page.setViewportSize({ width: 637, height: 884 });
  await page.evaluate(() => { document.body.replaceChildren(); document.body.style.background = '#111827'; });
  await page.addScriptTag({ url: (process.env.HASS_PUBLIC_URL || 'https://homeassistant.local:8123') + '/karaoke_storage_assets/karaoke.js?v=1.5.0' });
  await page.evaluate(() => {
    window.testCalls = [];
    const widget = document.createElement('karaoke-panel');
    document.body.append(widget);
    widget.hass = {
      user: { is_admin: true }, states: { 'media_player.screen': { state: 'idle' } },
      callApi: async (_method, path) => path.endsWith('projects') ? { projects: [{ id: 'a'.repeat(32), title: 'Dison — Test', mime_type: 'audio/mpeg' }] } : { app_url: '', discovered: [], players: [{ entity_id: 'media_player.screen', name: 'Salon', state: 'idle' }] },
      callService: async (...args) => window.testCalls.push(args),
    };
  });
  await page.getByRole('button', { name: 'Lancer le karaoké' }).waitFor();
  if (await page.locator('#url, #save, #instances, #scan').count()) throw new Error('Configuration fields still visible');
  if (await page.getByText('Parcourir les médias').count()) throw new Error('Old redirect still visible');
  await page.getByRole('button', { name: 'Lancer le karaoké' }).click();
  if (!(await page.locator('#notice').textContent()).includes('Choisissez un écran')) throw new Error('Missing target guidance');
  await page.locator('#screen').selectOption('media_player.screen');
  await page.getByRole('button', { name: 'Lancer le karaoké' }).click();
  const calls = await page.evaluate(() => window.testCalls);
  if (calls.length !== 1 || calls[0][1] !== 'play_project' || calls[0][2].project_id !== 'a'.repeat(32)) throw new Error('Incorrect playback action');
  await page.getByText('Mes musiques karaoké').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'home-assistant/checks/library-mobile.png', fullPage: true });
  console.log('PASS: mobile library, no media redirect, target required, selected project playback.');
}
