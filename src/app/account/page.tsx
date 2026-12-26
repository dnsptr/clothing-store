import Footer from "../../components/Footer";
import Header from "../../components/Header";
import AccountClient from "./AccountClient";

export const metadata = { title: "Личный кабинет | Mario Mikke", robots: { index: false, follow: false } };

export default function AccountPage() {
  return (
    <>
      <Header />
      <AccountClient />
      <Footer />
    </>
  );
}
