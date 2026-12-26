import type { ReactNode } from "react";
import styles from "./pricing-section.module.css";

export function PricingSection({ children }: { children: ReactNode }) {
  return <div className={styles.grid}>{children}</div>;
}
