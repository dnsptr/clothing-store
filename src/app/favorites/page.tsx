import Header from "../../components/Header";
import Footer from "../../components/Footer";
import FavoritesClient from "./FavoritesClient";

export const metadata = { title: "Избранное | Mario Mikke", robots: { index: false, follow: false } };

export default function FavoritesPage() {
  return (
    <>
      <Header />
      <FavoritesClient />
      <Footer />
    </>
  );
}
