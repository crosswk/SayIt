// The question pages (server/site/guides.mjs). Runs after app.js and shares its `turns`: one thing moves at a time.
// The wait is played at its measured length, then the whole text lands at once, as it does in the app.
{
  const box = document.querySelector('[data-land]')
  if (box && !reduceMotion.matches) {
    const secs = Number(box.dataset.land)
    const digits = Number(box.dataset.digits)
    const n = box.querySelector('[data-land-n]')
    box.style.setProperty('--secs', `${secs}s`)
    let frame = 0
    let timer = 0
    const show = (s) => { n.textContent = s.toFixed(digits) }
    const finish = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      box.classList.remove('is-waiting', 'is-rec')
      show(secs)
    }
    const run = () => {
      finish()
      show(0)
      // The end of the talking first, then the wait.
      box.classList.add('is-waiting', 'is-rec')
      timer = setTimeout(() => {
        box.classList.remove('is-rec')
        const t0 = performance.now()
        const tick = (now) => {
          const s = Math.max(0, now - t0) / 1000
          if (s < secs) {
            show(s)
            frame = requestAnimationFrame(tick)
            return
          }
          finish()
          timer = setTimeout(run, 6000)
        }
        frame = requestAnimationFrame(tick)
      }, 1500)
    }
    turns.add(box, run, finish)
  }
}
