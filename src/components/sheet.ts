import type { MouseEvent } from 'react'

/**
 * A tap on the dimmed area around a bottom sheet closes it, like Escape does. Clicks inside the
 * sheet (its padding included) are left alone: only a click outside the sheet's box counts.
 */
export function closeOnBackdrop(event: MouseEvent<HTMLDialogElement>) {
  const dialog = event.currentTarget
  if (event.target !== dialog) return
  const box = dialog.getBoundingClientRect()
  const outside =
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  if (outside) dialog.close()
}
