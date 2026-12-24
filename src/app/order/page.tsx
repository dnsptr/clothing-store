import Header from "@/components/Header";
import Footer from "@/components/Footer";
import OrderStatus from "./OrderStatus";

export const metadata = { title: "Статус заказа", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default function OrderPage() {
  return <><Header /><OrderStatus /><Footer /></>;
}
