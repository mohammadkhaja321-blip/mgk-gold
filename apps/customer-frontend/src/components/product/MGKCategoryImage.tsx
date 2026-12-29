"use client";

import { useState } from "react";
import Image from "next/image";

interface MGKCategoryImageProps {
  src: string | null;
  fallbackSrc?: string | null;
  alt: string;
  className: string;
}

export default function MGKCategoryImage({
  src,
  fallbackSrc,
  alt,
  className,
}: MGKCategoryImageProps) {
  const [imageSrc, setImageSrc] = useState(src || fallbackSrc || "");
  const [showImage, setShowImage] = useState(Boolean(src || fallbackSrc));

  if (!showImage || !imageSrc) return null;

  return (
    <Image
      src={imageSrc}
      alt={alt}
      fill
      sizes="(max-width: 639px) 50vw, (max-width: 1023px) 33vw, (max-width: 1279px) 25vw, 16.67vw"
      loading="lazy"
      className={className}
      onError={() => {
        if (fallbackSrc && imageSrc !== fallbackSrc) {
          setImageSrc(fallbackSrc);
        } else {
          setShowImage(false);
        }
      }}
    />
  );
}
