/**
 * Maps an IANA timezone (as stored on a site, e.g. "America/New_York") to the
 * values Yealink phones expect for their `local_time.*` provisioning keys.
 *
 * - `timeZone`   : signed UTC offset of STANDARD (non-DST) time, e.g. "-5", "+1", "+5.5".
 * - `timeZoneName`: Yealink's named-zone string. Combined with automatic summer time,
 *                   the phone applies the correct DST rules for that region.
 * - `summerTime` : Yealink `local_time.summer_time` — 0 = disabled, 2 = automatic (DST).
 *
 * The table covers every zone offered in the WiseCall site timezone picker
 * (frontend `getCommonTimezones()`). Anything outside the table falls back to a
 * computed offset with DST disabled so provisioning never fails.
 */

interface YealinkTimezone {
  timeZone: string;
  timeZoneName: string;
  summerTime: number;
}

const YEALINK_TZ_MAP: Record<string, YealinkTimezone> = {
  UTC: { timeZone: '0', timeZoneName: 'GMT Time', summerTime: 0 },

  // North America
  'America/New_York': { timeZone: '-5', timeZoneName: 'United States-Eastern Time', summerTime: 2 },
  'America/Chicago': { timeZone: '-6', timeZoneName: 'United States-Central Time', summerTime: 2 },
  'America/Denver': { timeZone: '-7', timeZoneName: 'United States-Mountain Time', summerTime: 2 },
  'America/Los_Angeles': { timeZone: '-8', timeZoneName: 'United States-Pacific Time', summerTime: 2 },
  'America/Anchorage': { timeZone: '-9', timeZoneName: 'United States-Alaska Time', summerTime: 2 },
  'Pacific/Honolulu': { timeZone: '-10', timeZoneName: 'United States-Hawaii Time', summerTime: 0 },
  'America/Phoenix': { timeZone: '-7', timeZoneName: 'United States-Arizona', summerTime: 0 },
  'America/Toronto': { timeZone: '-5', timeZoneName: 'Canada(Montreal,Ottawa,Quebec)', summerTime: 2 },
  'America/Vancouver': { timeZone: '-8', timeZoneName: 'Canada(Vancouver,Whitehorse)', summerTime: 2 },
  'America/Mexico_City': { timeZone: '-6', timeZoneName: 'Mexico(Mexico City,Acapulco)', summerTime: 0 },

  // South America
  'America/Sao_Paulo': { timeZone: '-3', timeZoneName: 'Brazil(no DST)', summerTime: 0 },
  'America/Buenos_Aires': { timeZone: '-3', timeZoneName: 'Argentina(Buenos Aires)', summerTime: 0 },

  // Europe
  'Europe/London': { timeZone: '0', timeZoneName: 'United Kingdom(London)', summerTime: 2 },
  'Europe/Paris': { timeZone: '+1', timeZoneName: 'France(Paris)', summerTime: 2 },
  'Europe/Berlin': { timeZone: '+1', timeZoneName: 'Germany(Berlin)', summerTime: 2 },
  'Europe/Rome': { timeZone: '+1', timeZoneName: 'Italy(Rome)', summerTime: 2 },
  'Europe/Madrid': { timeZone: '+1', timeZoneName: 'Spain(Madrid)', summerTime: 2 },
  'Europe/Amsterdam': { timeZone: '+1', timeZoneName: 'Netherlands(Amsterdam)', summerTime: 2 },
  'Europe/Brussels': { timeZone: '+1', timeZoneName: 'Belgium(Brussels)', summerTime: 2 },
  'Europe/Moscow': { timeZone: '+3', timeZoneName: 'Russia(Moscow)', summerTime: 0 },
  'Europe/Istanbul': { timeZone: '+3', timeZoneName: 'Turkey(Ankara,Istanbul)', summerTime: 0 },

  // Asia
  'Asia/Dubai': { timeZone: '+4', timeZoneName: 'United Arab Emirates(Dubai)', summerTime: 0 },
  'Asia/Kolkata': { timeZone: '+5.5', timeZoneName: 'India(Delhi,Kolkata,Mumbai,Chennai)', summerTime: 0 },
  'Asia/Bangkok': { timeZone: '+7', timeZoneName: 'Thailand(Bangkok)', summerTime: 0 },
  'Asia/Singapore': { timeZone: '+8', timeZoneName: 'Singapore(Singapore)', summerTime: 0 },
  'Asia/Hong_Kong': { timeZone: '+8', timeZoneName: 'Hong Kong(Hong Kong)', summerTime: 0 },
  'Asia/Shanghai': { timeZone: '+8', timeZoneName: 'China(Beijing)', summerTime: 0 },
  'Asia/Tokyo': { timeZone: '+9', timeZoneName: 'Japan(Tokyo)', summerTime: 0 },
  'Asia/Seoul': { timeZone: '+9', timeZoneName: 'Korea(Seoul)', summerTime: 0 },

  // Oceania
  'Australia/Sydney': { timeZone: '+10', timeZoneName: 'Australia(Sydney)', summerTime: 2 },
  'Australia/Melbourne': { timeZone: '+10', timeZoneName: 'Australia(Melbourne)', summerTime: 2 },
  'Pacific/Auckland': { timeZone: '+12', timeZoneName: 'New Zealand(Wellington)', summerTime: 2 },
};

/**
 * Compute the current UTC offset (in hours, may be fractional) for an IANA zone.
 * Used only as a fallback for zones not present in YEALINK_TZ_MAP.
 * @param {string} timezone
 * @returns {string|null} signed offset like "-5" / "+5.5", or null if invalid.
 */
function computeOffsetHours(timezone: string): string | null {
  try {
    const now = new Date();
    const tzDate = new Date(now.toLocaleString('en-US', { timeZone: timezone }));
    const utcDate = new Date(now.toLocaleString('en-US', { timeZone: 'UTC' }));
    const offsetHours = Math.round(((tzDate.getTime() - utcDate.getTime()) / 3600000) * 2) / 2;
    const sign = offsetHours < 0 ? '-' : '+';
    return `${sign}${Math.abs(offsetHours)}`;
  } catch {
    return null;
  }
}

/**
 * Resolve Yealink `local_time` values for a given IANA timezone.
 * Always returns a usable object (defaults to UTC).
 * @param {string} timezone IANA identifier, e.g. "America/New_York".
 * @returns {{ timeZone: string, timeZoneName: string, summerTime: number }}
 */
export function resolveYealinkTimezone(timezone: unknown): YealinkTimezone {
  const tz = String(timezone || '').trim();
  if (tz && YEALINK_TZ_MAP[tz]) {
    return YEALINK_TZ_MAP[tz];
  }

  const computed = tz ? computeOffsetHours(tz) : null;
  if (computed !== null) {
    return { timeZone: computed, timeZoneName: '', summerTime: 0 };
  }

  return YEALINK_TZ_MAP.UTC;
}
