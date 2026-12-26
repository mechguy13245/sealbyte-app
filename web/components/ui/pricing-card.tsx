import type { ReactNode } from "react";
import styles from "./pricing-section.module.css";

interface PricingCardProps {
  name: string;
  price: ReactNode;
  period: string;
  description?: string;
  features?: readonly string[];
  badge?: string;
  action?: ReactNode;
  heading?: "h2" | "h3" | "h4";
}

export function PricingCard({
  name, price, period, description, features, badge, action, heading: Heading = "h3",
}: PricingCardProps) {
  return (
    <article className={styles.card} aria-label={name + " plan"} data-featured={Boolean(badge)}>
      <div className={styles.title}>
        <Heading>{name}</Heading>
        {badge && <span className={styles.badge}>{badge}</span>}
      </div>
      <p className={styles.price}><strong>{price}</strong> <span>{period}</span></p>
      {description && <p className={styles.description}>{description}</p>}
      {features && (
        <ul className={styles.features}>
          {features.map((feature) => (
            <li key={feature}>
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
                <path d="m3.5 8 3 3 6-6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>{feature}</span>
            </li>
          ))}
        </ul>
      )}
      {action && <div className={styles.action}>{action}</div>}
    </article>
  );
}
