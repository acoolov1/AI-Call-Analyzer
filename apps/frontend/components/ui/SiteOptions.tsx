type SiteOption = { id: string; name: string; isPrimary?: boolean }

/** The site a picker starts on: the account's primary site. */
export function defaultSiteId(sites: SiteOption[]): string {
  return sites.find((site) => site.isPrimary)?.id || sites[0]?.id || ''
}

/**
 * The `<option>`s of every site picker, so they read the same in each modal. The `<select>` stays
 * with the caller, which styles it. Pass `noneLabel` only where a record may have no site.
 */
export default function SiteOptions({ sites, noneLabel }: { sites: SiteOption[]; noneLabel?: string }) {
  return (
    <>
      {noneLabel && <option value="">{noneLabel}</option>}
      {!noneLabel && sites.length === 0 && <option value="">Loading sites...</option>}
      {sites.map((site) => (
        <option key={site.id} value={site.id}>
          {site.isPrimary ? `${site.name} (primary)` : site.name}
        </option>
      ))}
    </>
  )
}
