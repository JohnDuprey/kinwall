/** The colors and font on screen now, for an activity's frame (Plugins.tsx sends them; kinwall.js
 * applies them as --kw-*). */
export function themeForPlugin() {
  // Resolve each token to a real color: some are expressions (color-mix, var()) a plugin can't use.
  const probe = document.createElement('span')
  // With Reduce Motion on, styles.css gives every element a 0.01ms transition: each color after the
  // first would read as the first (the background), and the activity would draw itself invisible.
  probe.style.setProperty('transition', 'none', 'important')
  document.body.append(probe)
  const color = (name: string) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color }
  const theme = {
    bg: color('--bg'), card: color('--card'), text: color('--text'), dim: color('--text-dim'),
    accent: color('--accent-strong'), accentInk: color('--accent-ink'), // the pair Kinwall's own buttons use
    border: color('--border'),
    font: getComputedStyle(document.body).fontFamily,
    dark: document.documentElement.getAttribute('data-theme') === 'dark',
  }
  probe.remove()
  return theme
}
