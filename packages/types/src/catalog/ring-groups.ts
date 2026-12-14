/** How a ring group rings its members: all at once, or one after another in order. */
export const RING_GROUP_STRATEGIES = ['ring_all', 'hunt'] as const

export type RingGroupStrategy = (typeof RING_GROUP_STRATEGIES)[number]

export const RING_GROUP_STRATEGY_LABELS: Record<RingGroupStrategy, string> = {
  ring_all: 'Ring all',
  hunt: 'Hunt (one by one)',
}

/** Seconds a ring group rings: the whole group for Ring all, each member for Hunt. */
export const RING_GROUP_RING_TIME = { min: 5, max: 120, default: 20 } as const

/** Letters, digits, spaces and . : ' & - only, so it is safe inside the dialplan. */
export const RING_GROUP_CID_PREFIX_PATTERN = /^[A-Za-z0-9 .:'&-]{0,20}$/

export function isRingGroupStrategy(value: unknown): value is RingGroupStrategy {
  return (RING_GROUP_STRATEGIES as readonly unknown[]).includes(value)
}
