import Image from "next/image";
import Link from "next/link";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { withBasePath } from "../lib/assets";
import styles from "./not-found.module.css";

export default function NotFound() {
  return <>
    <Header />
    <main className={styles.page}>
      <div className={styles.photo}>
        <Image src={withBasePath("/images/hero.png")} alt="" fill sizes="(max-width: 700px) 100vw, 52vw" unoptimized />
      </div>
      <section className={styles.copy}>
        <p className={styles.label}>Ошибка 404</p>
        <h1>Страница<br />не найдена</h1>
        <p>Возможно, ссылка устарела или в адресе есть опечатка.</p>
        <Link className={styles.catalog} href="/catalog">Перейти в каталог</Link>
        <Link className={styles.home} href="/">На главную</Link>
      </section>
    </main>
    <Footer />
  </>;
}
