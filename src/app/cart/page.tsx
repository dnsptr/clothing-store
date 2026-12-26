import Footer from "../../components/Footer";
import Header from "../../components/Header";
import CartPageClient from "./CartPageClient";

export const metadata = { title: "Корзина | Mario Mikke", robots: { index: false, follow: false } };

export default function CartPage() {
  return (
    <>
      <Header />
      <CartPageClient />
      <Footer />
    </>
  );
}
