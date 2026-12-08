/**
 * Screenshots of the web demo for the README (docs/screenshots). Needs the web build and an
 * internet connection (the demo loads champion data and icons from Data Dragon):
 *
 *   npm run build:web
 *   npm run screenshots              # all of them
 *   npm run screenshots -- recap     # only the files whose name contains "recap"
 *
 * Runs the built demo in Electron windows, so nothing else has to be installed. Shots that click
 * through the page first open a visible window for a moment: a hidden one does not always repaint.
 * Not part of the list: overlay-cards.png, a real in-game augment choice.
 */
const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '..')
const out = join(root, 'docs', 'screenshots')

// helpers every `run` script can use
const PRELUDE = `
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const button = (text) => [...document.querySelectorAll('button')].find((element) => element.textContent.trim().startsWith(text))
  const exact = (text) => [...document.querySelectorAll('button')].find((element) => element.textContent.trim() === text)
`
// the ARAM side of the Ranked/ARAM switch in the title bar; the demo keeps the choice for the next
// window, so `reset` switches back to Ranked after the picture
const ARAM = { run: `exact('ARAM').click()`, after: 2500, reset: `exact('Ranked').click()` }
// the recap's story: Play, skip the flight, then jump to a slide counted from the end (1 = the last).
// The demo's clips are FFmpeg test pictures, so they are taken out: the tesseract stays behind.
const story = (fromEnd) => `(async () => {
  button('Play').click(); await pause(1500)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); await pause(2500)
  for (const element of document.querySelectorAll('.recap-slide video, .recap-scrim')) element.remove()
  const slides = [...document.querySelectorAll('.recap-slide')]
  slides[slides.length - ${fromEnd}].scrollIntoView({ block: 'start' })
})()`

const PAGE = { width: 1400, height: 880, wait: 7000 }
const SHOTS = [
  // the pages, in the order of the side bar
  { file: 'home.png', hash: '/', ...PAGE },
  { file: 'tierlist.png', hash: '/tierlist', ...PAGE },
  { file: 'aram-tierlist.png', hash: '/tierlist', ...PAGE, ...ARAM },
  { file: 'champions.png', hash: '/champions', ...PAGE },
  { file: 'champion.png', hash: '/champion/103', ...PAGE },
  { file: 'aram-champion.png', hash: '/champion/103', ...PAGE, ...ARAM },
  { file: 'live.png', hash: '/live', ...PAGE },
  { file: 'mayhem.png', hash: '/mayhem', ...PAGE },
  { file: 'profile.png', hash: '/profile', ...PAGE, run: `button('Search').click()`, after: 4000 },
  { file: 'data.png', hash: '/data', ...PAGE },
  { file: 'settings.png', hash: '/settings', ...PAGE },
  // the loading-screen panel with one stranger of every kind of encounter, at 1.8 times the pixels (twice is wider than a 1080p screen)
  { file: 'loading-encounters.png', hash: '/overlay/loading?demo', width: 1040, height: 340, wait: 5000, scale: 1.8 },
  { file: 'achievements.png', hash: '/games/achievements', ...PAGE },
  // every achievement lit, zoomed out a little so several constellations are in view
  { file: 'constellations.png', hash: '/games/map?demo-unlocked', ...PAGE, wait: 9000, zoom: 4 },
  // the month recap (1.4/1.5): the page, a slide of the story (your title of the month) and the receipt
  { file: 'recap.png', hash: '/games/recap', ...PAGE },
  { file: 'recap-story.png', hash: '/games/recap', ...PAGE, run: story(3), after: 3500 },
  { file: 'recap-receipt.png', hash: '/games/recap', ...PAGE, run: story(2), after: 3500 },
  // Clips (1.3): the library, the editor with text, a sticker, the stats overlay and music, the export dialog
  { file: 'clips-library.png', hash: '/clips', width: 1320, height: 840, wait: 7000 },
  {
    file: 'clips-editor.png',
    hash: '/clips/edit/200',
    width: 1320,
    height: 840,
    wait: 7000,
    run: `(async () => {
      button('Text').click(); await pause(300)
      button('PENTAKILL').click(); await pause(300)
      button('Stickers').click(); await pause(300)
      document.querySelector('.grid.grid-cols-6 button').click(); await pause(300)
      button('Stats').click(); await pause(300)
      document.querySelector('input[type=checkbox]').click(); await pause(300)
      button('Music').click(); await pause(300)
      button('Nebula').click()
    })()`,
    after: 2500
  },
  {
    file: 'clips-export.png',
    hash: '/clips/edit/199',
    width: 1320,
    height: 840,
    wait: 7000,
    run: `exact('Export').click()`,
    after: 1500
  }
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function shoot(shot) {
  const scale = shot.scale ?? 1
  const win = new BrowserWindow({
    width: Math.round(shot.width * scale),
    height: Math.round(shot.height * scale),
    show: !!shot.run,
    useContentSize: true,
    backgroundColor: '#07050f',
    paintWhenInitiallyHidden: true,
    webPreferences: { backgroundThrottling: false }
  })
  // the demo's own router can cut the first load short; the page is there all the same
  await win.loadFile(join(root, 'dist-web', 'index.html'), { hash: shot.hash }).catch(() => undefined)
  if (scale !== 1) win.webContents.setZoomFactor(scale)
  await sleep(shot.wait)
  if (shot.zoom) {
    await win.webContents.executeJavaScript(`(async () => {
      const canvas = document.querySelector('canvas.cursor-grab')
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      for (let i = 0; i < ${shot.zoom}; i++) {
        canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 240, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2, bubbles: true, cancelable: true }))
        await new Promise((resolve) => setTimeout(resolve, 120))
      }
    })()`)
    await sleep(2500)
  }
  // a few clicks before the picture is taken
  if (shot.run) {
    await win.webContents.executeJavaScript(`(async () => { ${PRELUDE}; return ${shot.run} })()`).catch((error) => console.error(shot.file, error))
    await sleep(shot.after ?? 1500)
  }
  const image = await win.webContents.capturePage()
  writeFileSync(join(out, shot.file), image.toPNG())
  console.log(`docs/screenshots/${shot.file}  ${image.getSize().width}×${image.getSize().height}`)
  // undo what the demo would carry over into the next window
  if (shot.reset) {
    await win.webContents.executeJavaScript(`(async () => { ${PRELUDE}; return ${shot.reset} })()`).catch((error) => console.error(shot.file, error))
    await sleep(1000)
  }
  win.destroy()
}

// the same pixels on every screen, whatever Windows' scaling
app.commandLine.appendSwitch('force-device-scale-factor', '1')
// one window after the other: closing the last one must not end the app
app.on('window-all-closed', () => undefined)

app.whenReady().then(async () => {
  mkdirSync(out, { recursive: true })
  const only = process.argv.slice(2).find((arg) => !arg.startsWith('-') && !arg.endsWith('.cjs'))
  try {
    // the demo remembers Ranked/ARAM between runs too: start every run on Ranked
    const start = new BrowserWindow({ width: 1400, height: 880, show: false, webPreferences: { backgroundThrottling: false } })
    await start.loadFile(join(root, 'dist-web', 'index.html'), { hash: '/' }).catch(() => undefined)
    await sleep(3000)
    await start.webContents.executeJavaScript(`(async () => { ${PRELUDE}; exact('Ranked')?.click() })()`)
    await sleep(1000)
    start.destroy()
    for (const shot of SHOTS) if (!only || shot.file.includes(only)) await shoot(shot)
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
  app.quit()
})
