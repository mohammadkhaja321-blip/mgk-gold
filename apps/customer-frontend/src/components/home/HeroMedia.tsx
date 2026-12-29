import Image from "next/image";

const FALLBACK_IMAGE_SRC =
  "https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=1200&q=85";

export default function HeroMedia({ imageSrc }: { imageSrc?: string | null }) {
  const posterSrc = imageSrc || FALLBACK_IMAGE_SRC;

  return (
    <div className="home-hero-media" aria-label="MGK jewellery showcase">
      <Image
        src={posterSrc}
        alt="Gold covering jewellery from MGK"
        fill
        priority
        loading="eager"
        sizes="(max-width: 767px) 100vw, 48vw"
        className="object-cover"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#211D1A]/75 via-transparent to-[#211D1A]/10" />
      <div className="absolute bottom-5 left-5 right-5 flex items-end justify-between gap-4 text-white">
        <div>
          <p className="text-[0.65rem] font-semibold uppercase tracking-[0.24em] text-[#E3C46B]">
            Crafted to be remembered
          </p>
          <p className="mt-1 text-sm text-white/85">Temple-inspired pieces, made for today.</p>
        </div>
      </div>
    </div>
  );
}
