import { ArrowDown, ArrowUp, X } from 'lucide-react'
import type { AsteriskExtension } from '@wisecall/types'
import IconButton from '@/components/ui/IconButton'
import Button from '@/components/ui/Button'
import { extensionLabel } from '@/lib/extensions'

/**
 * A ring group's ordered member list. `extensions` are the ones that may join (the caller
 * leaves out fax extensions); `siteId` + `siteName` offer adding every extension at that site
 * in one go (a one-time fill: later site changes don't follow).
 */
export default function RingGroupMembers({
  memberIds,
  onChange,
  extensions,
  siteId,
  siteName,
}: {
  memberIds: string[]
  onChange: (memberIds: string[]) => void
  extensions: AsteriskExtension[]
  siteId: string
  siteName: string | null
}) {
  const byId = new Map(extensions.map((ext) => [ext.id, ext]))
  const members = memberIds.flatMap((id) => byId.get(id) || [])
  const available = extensions.filter((ext) => !memberIds.includes(ext.id))
  const siteAdditions = siteId ? available.filter((ext) => ext.siteId === siteId) : []

  const move = (index: number, offset: number) => {
    const next = [...memberIds]
    ;[next[index], next[index + offset]] = [next[index + offset], next[index]]
    onChange(next)
  }

  return (
    <div className="members">
      {members.length === 0 ? (
        <p className="none">No members yet.</p>
      ) : (
        <ol className="list">
          {members.map((ext, index) => (
            <li key={ext.id} className="member">
              <span className="position">{index + 1}</span>
              <span className="name">{extensionLabel(ext)}</span>
              <IconButton title="Move up" onClick={() => move(index, -1)} disabled={index === 0}>
                <ArrowUp size={13} />
              </IconButton>
              <IconButton title="Move down" onClick={() => move(index, 1)} disabled={index === members.length - 1}>
                <ArrowDown size={13} />
              </IconButton>
              <IconButton title="Remove" danger onClick={() => onChange(memberIds.filter((id) => id !== ext.id))}>
                <X size={13} />
              </IconButton>
            </li>
          ))}
        </ol>
      )}

      <div className="add-row">
        <select
          className="text-input"
          value=""
          aria-label="Add an extension"
          onChange={(e) => e.target.value && onChange([...memberIds, e.target.value])}
          disabled={available.length === 0}
        >
          <option value="">{available.length ? 'Add an extension...' : 'All extensions are members'}</option>
          {available.map((ext) => (
            <option key={ext.id} value={ext.id}>{extensionLabel(ext)}</option>
          ))}
        </select>
        {siteAdditions.length > 0 && (
          <Button variant="ghost" onClick={() => onChange([...memberIds, ...siteAdditions.map((ext) => ext.id)])}>
            Add {siteName || 'site'} extensions ({siteAdditions.length})
          </Button>
        )}
      </div>

      <style jsx>{`
        .none {
          margin: 0 0 8px;
          font-size: 13px;
          color: #a5a5a0;
        }
        .list {
          list-style: none;
          margin: 0 0 8px;
          padding: 0;
          border: 1px solid #e9e9e7;
          border-radius: 7px;
        }
        .member {
          display: flex;
          align-items: center;
          gap: 4px;
          padding: 4px 6px 4px 12px;
          font-size: 13px;
          color: #37352f;
        }
        .member + .member {
          border-top: 1px solid #f1f1ef;
        }
        .position {
          width: 20px;
          color: #a5a5a0;
          font-variant-numeric: tabular-nums;
        }
        .name {
          flex: 1;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .add-row {
          display: flex;
          gap: 8px;
        }
      `}</style>
    </div>
  )
}
