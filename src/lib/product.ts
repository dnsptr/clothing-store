export interface ProductOption {
  title: string;
  values: string[];
}

export interface ProductVariant {
  variantId: string;
  sku: string | null;
  options: Record<string, string>;
  price: number;
  available: boolean;
}

export interface Product {
  id: string;
  productId: string;
  handle: string;
  name: string;
  /**
   * Описание товара из Medusa. Необязательное: скрипт импорта каталога его не
   * заполняет, текст появляется только когда его напишут в админке. Отсутствие
   * описания — валидное состояние, витрина в этом случае не показывает блок.
   */
  description?: string;
  characteristics?: { label: string; value: string }[];
  measurements?: { size: string; label: string; value: string }[];
  registryUrl?: string;
  labelImages?: { name: string; url: string }[];
  categorySlugs?: string[];
  price: number;
  category: string;
  categorySlug: string;
  materialSlugs: string[];
  availableSizes: string[];
  images: string[];
  colorGalleries?: Record<string, string[]>;
  colors: { name: string; hex: string }[];
  options: ProductOption[];
  variants: ProductVariant[];
  available: boolean;
  isNew?: boolean;
  isPreview?: boolean;
  isSoldOut?: boolean;
}
