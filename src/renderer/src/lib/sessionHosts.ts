// Every console session has one xterm, rendered into a stable host element of its own. The console and
// Dev mode's agent tiles only show slots; the slot that mounts last takes the host, so moving a session between
// them keeps the terminal, its scrollback and the program's screen (the same idea as App's area hosts).

import { useLayoutEffect, useRef } from 'react'

const hosts = new Map<string, HTMLDivElement>()
let parking: HTMLDivElement | null = null

/** Where hosts wait while no slot shows them (hidden: xterm skips refits there and keeps its last size). */
function park(): HTMLDivElement {
  if (parking) return parking
  parking = Object.assign(document.createElement('div'), { className: 'session-parking' })
  parking.setAttribute('aria-hidden', 'true')
  document.body.appendChild(parking)
  return parking
}

export function sessionHost(id: string): HTMLDivElement {
  let host = hosts.get(id)
  if (!host) {
    host = Object.assign(document.createElement('div'), { className: 'session-host' })
    hosts.set(id, host)
    park().appendChild(host)
  }
  return host
}

export function forgetHost(id: string): void {
  hosts.get(id)?.remove()
  hosts.delete(id)
}

/** A ref for the element that shows the session: it takes the host on mount and parks it again on unmount. */
export function useSessionSlot(id: string): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const slot = ref.current
    const host = sessionHost(id)
    if (!slot) return
    slot.appendChild(host)
    return () => {
      // Another slot may have taken it already in the same commit.
      if (host.parentNode === slot) park().appendChild(host)
    }
  }, [id])
  return ref
}
