import { useEffect, useState } from "react";
import { Package } from "lucide-react";

type ProductImageProps = {
  src: string | null | undefined;
  alt: string;
  className?: string;
};

export function ProductImage({ src, alt, className }: ProductImageProps) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [src]);
  const usable = Boolean(src && /^https?:\/\//i.test(src) && !broken);

  if (!usable) {
    return (
      <span className={`portal-product-thumb portal-product-thumb--placeholder ${className ?? ""}`} aria-hidden="true">
        <Package size={18} />
      </span>
    );
  }

  return (
    <img
      src={src!}
      alt={alt}
      className={`portal-product-thumb ${className ?? ""}`}
      onError={() => setBroken(true)}
    />
  );
}
