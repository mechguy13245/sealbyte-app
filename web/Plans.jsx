const plans = [
  { name: 'Starter', price: 99, audience: 'For your first release review workflows.' },
  { name: 'Business', price: 499, audience: 'For teams reviewing releases regularly.' },
  { name: 'Enterprise', price: 999, audience: 'For organizations coordinating release evidence.' },
]

const features = [
  'Upload evidence documents or add review notes',
  'Review AI observations alongside their source references',
  'Record lead decisions and invite an independent peer',
  'Export signed reports as PDF and JSON',
]

export default function Plans() {
  return (
    <div className="plans-page stack">
      <div className="heading">
        <div>
          <h1>Plans & pricing</h1>
          <p>Planned monthly subscriptions for the SealByte review workspace.</p>
        </div>
        <a className="btn secondary" href="#new">
          Open review workspace
        </a>
      </div>

      <div className="plans-availability panel pane stack">
        <h2>Checkout is not available yet</h2>
        <p>
          Prices are in US dollars per month. Subscriptions are planned; the current workspace remains
          available without a paid plan. Plan allowances will be published before checkout opens.
        </p>
      </div>

      <section className="plans-grid" aria-label="Planned monthly subscriptions">
        {plans.map((plan) => (
          <article className="plan-card panel pane stack" key={plan.name}>
            <p className="fine">Planned subscription</p>
            <h2>{plan.name}</h2>
            <p>{plan.audience}</p>
            <p className="plan-price">
              <strong>${plan.price}</strong> <span>USD / month</span>
            </p>
          </article>
        ))}
      </section>

      <section className="panel pane stack" aria-labelledby="workspace-features">
        <h2 id="workspace-features">Explore the current workspace</h2>
        <p>These review tools are available now, before subscriptions launch.</p>
        <ul className="plan-features">
          {features.map((feature) => (
            <li key={feature}>{feature}</li>
          ))}
        </ul>
        <p className="fine">
          Professional audit engagements are quoted separately.{' '}
          <a href="https://www.sealbyte.org/#service-pricing">View professional services</a>.
        </p>
      </section>
    </div>
  )
}
