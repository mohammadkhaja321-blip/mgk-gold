"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";

export default function HomeIntro() {
  const pathname = usePathname();
  const [initialPathname] = useState(pathname);
  const [hasNavigatedAway, setHasNavigatedAway] = useState(false);
  const [isVisible, setIsVisible] = useState(true);

  if (pathname !== "/" && !hasNavigatedAway) {
    setHasNavigatedAway(true);
  }

  if (
    initialPathname !== "/" ||
    pathname !== "/" ||
    hasNavigatedAway ||
    !isVisible
  ) {
    return null;
  }

  const finishIntro = () => setIsVisible(false);

  return (
    <>
      <div className="home-intro-backdrop" aria-hidden="true" />
      <video
        className="home-intro-video"
        autoPlay
        muted
        playsInline
        preload="auto"
        aria-hidden="true"
        onCanPlay={(event) => {
          event.currentTarget.play().catch((error: unknown) => {
            console.error("Unable to play the homepage intro video.", error);
            finishIntro();
          });
        }}
        onEnded={finishIntro}
        onError={() => {
          console.error("The homepage intro video failed to load.");
          finishIntro();
        }}
      >
        <source src="/videos/loading-animation.mp4" type="video/mp4" />
      </video>
      <button
        type="button"
        className="home-intro-skip"
        onClick={finishIntro}
        autoFocus
      >
        Skip intro
      </button>
    </>
  );
}
