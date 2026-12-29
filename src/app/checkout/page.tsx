import Header from "../../components/Header";
import Footer from "../../components/Footer";
import { isCheckoutEnabled, isMedusaConfigured, medusaRequest } from "@/lib/medusa";
import CheckoutClient from "./CheckoutClient";
import styles from "./checkout.module.css";

export const metadata = { title: "Оформление заказа | Mario Mikke", robots: { index: false, follow: false } };

export default async function CheckoutPage() {
  const publication = isMedusaConfigured && isCheckoutEnabled
    ? (await medusaRequest<{ publicationId: string | null }>("/store/content/site", { revalidate: 0 })).publicationId
    : null;
  return (
    <div className={styles.page}>
      <Header />
      <div className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Оформление заказа</h1>
      </div>
      <CheckoutClient key={publication} publication={publication ?? "bundled-20261229"} />
      <Footer />
    </div>
  );
}
