import AppIcon from './Icon.jsx'
import { currency, slugify } from './constants.js'

export function Notice({ notice }) {
  if (!notice) return null
  return (
    <p className={`product-message ${notice.tone}`} role="status">
      {notice.text}
    </p>
  )
}

export function StatCard({ title, icon, tone = '', caption, children }) {
  return (
    <div className="stat-card">
      <div className="stat-top">
        <span>{title}</span>
        <span className={`stat-icon ${tone}`.trim()} aria-hidden="true">
          {typeof icon === 'string' ? <AppIcon name={icon} size={18} /> : icon}
        </span>
      </div>
      {children}
      <p>{caption}</p>
    </div>
  )
}

export function ListingTable({ listings, emptyText = 'No listings yet.', actions }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">LISTING</th>
            <th scope="col">PRICE</th>
            <th scope="col">STATUS</th>
            {actions && <th scope="col">ACTIONS</th>}
          </tr>
        </thead>
        <tbody>
          {listings.map((item) => (
            <tr key={item.id}>
              <td>
                <strong>{item.title}</strong>
                <small>
                  {item.id}
                  {item.productId ? ` · ${item.productId}` : ''}
                </small>
              </td>
              <td>{currency.format(Number(item.price) || 0)}</td>
              <td>
                <span className={`status ${slugify(item.status)}`}>{item.status}</span>
              </td>
              {actions && <td className="mp-actions">{actions(item)}</td>}
            </tr>
          ))}
          {listings.length === 0 && (
            <tr>
              <td colSpan={actions ? 4 : 3} className="empty">
                {emptyText}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
