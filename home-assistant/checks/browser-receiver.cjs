async page => {
  await page.goto('about:blank');
  const id = 'a'.repeat(32);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/karaoke_storage/projects/*/project?*', route => route.fulfill({ json: {
    songInfo: { title: 'Test de synchronisation' },
    lyrics: [{ text: 'Première phrase', start: 0, end: 5 }, { text: 'Deuxième phrase', start: 5, end: 10 }],
  } }));
  await page.route('**/api/karaoke_storage/projects/*/audio?*', route => route.fulfill({ path: 'home-assistant/checks/silence.wav', contentType: 'audio/wav' }));
  const fragment = `project=${encodeURIComponent(`/api/karaoke_storage/projects/${id}/project?authSig=test`)}&audio=${encodeURIComponent(`/api/karaoke_storage/projects/${id}/audio?authSig=test`)}`;
  await page.goto(`http://127.0.0.1:8766/receiver/index.html#${fragment}`);
  await page.getByText('Test de synchronisation').waitFor();
  // Route fulfillment has no HTTP range support. Buffer this synthetic WAV for seeks.
  await page.locator('audio').evaluate(async audio => {
    const response = await fetch(audio.src);
    audio.src = URL.createObjectURL(await response.blob());
    await audio.play();
  });
  await page.waitForFunction(() => document.querySelector('audio').currentTime > .2);
  await page.locator('audio').evaluate(audio => { audio.pause(); audio.currentTime = 6; });
  await page.waitForFunction(() => document.querySelector('.cast-current').textContent.includes('Deuxième phrase'));
  await page.locator('audio').evaluate(audio => { audio.currentTime = 1; });
  await page.waitForFunction(() => document.querySelector('.cast-current').textContent.includes('Première phrase'));
  if (errors.length) throw new Error(errors.join('; '));
  await page.screenshot({ path: 'home-assistant/checks/receiver.png' });
  console.log('PASS: standalone audio playback, lyrics, pause and seeks share the audio clock.');
}
