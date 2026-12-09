/* global process */
async page => {
  const room = 'e'.repeat(32), key = 'f'.repeat(32)
  await page.goto(`${process.env.KARAOKE_URL || "https://karaoke.local"}/dev/?room=${room}#presenter=${key}`)
  await page.reload()
  await page.getByRole('button', { name: /Jouer/ }).click()
  await page.locator('#play-audio').setInputFiles('D:/dev/karaoke-react/.tools/cast-sync-test/audio.wav')
  await page.locator('#play-level').setInputFiles('D:/dev/karaoke-react/.tools/cast-sync-test/lyrics.json')
  await page.getByRole('button', { name: 'Lancer le karaoké' }).click()
  const screen = await page.context().newPage()
  try {
    await screen.goto(`${process.env.KARAOKE_URL || "https://karaoke.local"}/dev/?room=${room}&cast=1`)
    await screen.waitForFunction(() => document.querySelector('.cast-current')?.textContent.includes('Première phrase'))
    if (await screen.locator('audio, button, input').count()) throw new Error('Receiver includes controls or audio')
    await page.locator('audio').evaluate(audio => { audio.currentTime = 4.5 })
    await screen.waitForFunction(() => document.querySelector('.cast-current')?.textContent.includes('Deuxième phrase'))
    await page.locator('audio').evaluate(audio => { audio.currentTime = 3.5; audio.pause() })
    await screen.waitForFunction(() => document.querySelector('.cast-current')?.textContent.includes('Première phrase'))
    await screen.evaluate(() => new Promise(resolve => setTimeout(resolve, 1000)))
    if (!(await screen.locator('.cast-current').innerText()).includes('Première phrase')) throw new Error('Paused receiver advanced')
    await page.locator('audio').evaluate(audio => audio.play())
    await screen.waitForFunction(() => document.querySelector('.cast-current')?.textContent.includes('Deuxième phrase'))
    await page.locator('audio').evaluate(audio => audio.pause())
    console.log('PASS: real presenter/receiver synchronization, seek, pause, resume, lyrics-only screen.')
  } finally { await screen.close() }
}
