/**
 * The coloured status label ("Active" green, "Inactive" grey), used by the
 * list and the detail page. One component, so both always look the same.
 *
 * A missing or odd status (null, a number from a bad row) shows as an
 * empty grey badge rather than crashing the page.
 */
export default function StatusBadge({ status }) {
  const text = typeof status === 'string' ? status : ''
  return <span className={text ? `badge badge-${text.toLowerCase()}` : 'badge'}>{text}</span>
}
