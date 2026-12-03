"use client";

import { useRef, useState } from "react";
import ProductPhoto from "./ProductPhoto";
import Link from "next/link";
import { STOREFRONT_OUTFITS } from "../lib/collections";
import { withBasePath } from "../lib/assets";
import EditorialCursor, { useEditorialCursor } from "./EditorialCursor";
import styles from "./CollectionsSlider.module.css";

export default function CollectionsSlider({ covers }: { covers: Record<string, string> }) {
  const sliderRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [startX, setStartX] = useState(0);
  const [scrollLeftState, setScrollLeftState] = useState(0);
  const [draggedDistance, setDraggedDistance] = useState(0);
  const { cursorRef, cursorHandlers } = useEditorialCursor();

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!sliderRef.current) return;
    setIsDragging(true);
    setStartX(e.pageX - sliderRef.current.offsetLeft);
    setScrollLeftState(sliderRef.current.scrollLeft);
    setDraggedDistance(0);
  };

  const handleMouseLeave = () => setIsDragging(false);
  const handleMouseUp = () => setIsDragging(false);

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || !sliderRef.current) return;
    e.preventDefault();
    const x = e.pageX - sliderRef.current.offsetLeft;
    const distance = x - startX;
    setDraggedDistance(Math.abs(distance));
    sliderRef.current.scrollLeft = scrollLeftState - distance * 1.15;
  };

  const handleLinkClick = (e: React.MouseEvent) => {
    if (draggedDistance > 5) e.preventDefault();
  };

  return (
    <section id="collections" className={styles.section}>
      <div className={styles.titleSection}>
        <h2 className={styles.title}>Коллекции</h2>
      </div>

      <div
        ref={sliderRef}
        className={`${styles.slider} ${isDragging ? styles.sliderActive : ""}`}
        onMouseDown={handleMouseDown}
        onMouseLeave={handleMouseLeave}
        onMouseUp={handleMouseUp}
        onMouseMove={handleMouseMove}
      >
        {STOREFRONT_OUTFITS.map((outfit) => (
          <Link
            key={outfit.id}
            href={`/collection/${outfit.id}`}
            className={styles.card}
            onClick={handleLinkClick}
            draggable={false}
            {...cursorHandlers}
          >
            <ProductPhoto
              src={withBasePath(covers[outfit.id] ?? outfit.image)}
              alt={outfit.title}
              fill
              sizes="(max-width: 900px) 76vw, (min-width: 1920px) 423px, (min-width: 1272px) 23vw, 280px"
              className={styles.image}
              draggable={false}
            />
            <div className={styles.overlay} />
            <div className={styles.info}>
              <h3 className={styles.cardTitle}>{outfit.title}</h3>
              <p className={styles.cardSubtitle}>{outfit.subtitle}</p>
            </div>
          </Link>
        ))}
      </div>
      <EditorialCursor cursorRef={cursorRef} isDragging={isDragging} />
    </section>
  );
}
