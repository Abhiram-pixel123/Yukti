import type { DashboardSummary } from "../lib/types";

type DashboardPanelsProps = {
  dashboard: DashboardSummary;
};

function formatCurrency(value: string): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value));
}

export function DashboardPanels({ dashboard }: DashboardPanelsProps) {
  return (
    <section aria-label="Business dashboard" className="grid">
      <article className="metric">
        <p className="metric-label">Today&apos;s sales</p>
        <p className="metric-value">{formatCurrency(dashboard.today_sales_total)}</p>
        <p className="muted">{dashboard.today_paid_orders_count} paid orders</p>
      </article>
      <article className="metric">
        <p className="metric-label">Pending approvals</p>
        <p className="metric-value">{dashboard.pending_approvals.length}</p>
        <p className="muted">Items needing a manager review</p>
      </article>

      <article className="panel">
        <div className="panel-heading">
          <h2>Recent orders</h2>
          <span className="muted">{dashboard.orders.length}</span>
        </div>
        {dashboard.orders.length ? (
          <ul className="list">
            {dashboard.orders.slice(0, 6).map((order) => (
              <li className="list-item" key={order.id}>
                <div>
                  <p className="list-title">{order.reference_label}</p>
                  <span className="muted">{formatCurrency(order.total_amount)}</span>
                </div>
                <span className="badge">{order.status}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No orders yet.</p>
        )}
      </article>

      <article className="panel">
        <div className="panel-heading">
          <h2>Stock overview</h2>
          <span className="muted">{dashboard.products.length} products</span>
        </div>
        {dashboard.products.length ? (
          <ul className="list">
            {dashboard.products.slice(0, 6).map((product) => {
              const isLow = Number(product.stock_qty) <= Number(product.low_threshold);
              return (
                <li className="list-item" key={product.id}>
                  <div>
                    <p className="list-title">{product.name}</p>
                    <span className="muted">
                      {product.stock_qty} {product.unit}
                    </span>
                  </div>
                  <span className="badge" style={isLow ? { background: "#fff0ed", color: "#a33b35" } : undefined}>
                    {isLow ? "Low stock" : "In stock"}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">No products yet.</p>
        )}
      </article>

      <article className="panel">
        <div className="panel-heading">
          <h2>Approvals</h2>
          <span className="muted">{dashboard.pending_approvals.length} pending</span>
        </div>
        {dashboard.pending_approvals.length ? (
          <ul className="list">
            {dashboard.pending_approvals.slice(0, 6).map((approval) => (
              <li className="list-item" key={approval.id}>
                <div>
                  <p className="list-title">{approval.type.replaceAll("_", " ")}</p>
                  <span className="muted">{approval.tier} tier</span>
                </div>
                <span className="badge">{approval.status}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Nothing needs approval right now.</p>
        )}
      </article>
    </section>
  );
}
