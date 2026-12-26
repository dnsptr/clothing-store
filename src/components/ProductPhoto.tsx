import Image, { type ImageProps } from "next/image";

const catalogMediaHosts = new Set(["api.mariomikke.ru", "api.mariomikke.shop"]);

function isPreparedCatalogPhoto(src: ImageProps["src"]) {
  if (typeof src !== "string" || !src.startsWith("https://")) return false;
  try {
    const url = new URL(src);
    return catalogMediaHosts.has(url.host) &&
      url.pathname.startsWith("/static/") && url.pathname.endsWith(".webp");
  } catch {
    return false;
  }
}

export default function ProductPhoto({ alt, ...props }: ImageProps) {
  return <Image {...props} alt={alt} unoptimized={props.unoptimized ?? isPreparedCatalogPhoto(props.src)} />;
}
