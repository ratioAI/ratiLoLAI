/**
 * Whether full-window films (the flight to the next game, the month recap) may play: not with the
 * static background and not when the system asks for reduced motion.
 */
export function filmAllowed(background: string | undefined): boolean {
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  return (background ?? 'animated') !== 'static' && !reducedMotion
}
