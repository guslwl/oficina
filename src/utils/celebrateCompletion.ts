const COLORS = ["#60a5fa", "#34d399", "#fbbf24", "#a78bfa", "#f472b6"];

export function celebrateCompletion() {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  if (typeof Element.prototype.animate !== "function") return;

  const burst = document.createElement("div");
  burst.className =
    "pointer-events-none fixed inset-0 z-[130] overflow-hidden motion-reduce:hidden print:hidden";
  burst.setAttribute("aria-hidden", "true");
  document.body.append(burst);

  const animations = Array.from({ length: 24 }, (_, index) => {
    const piece = document.createElement("span");
    piece.className = "absolute left-1/2 top-[42%] h-2 w-1.5 rounded-xs";
    piece.style.backgroundColor = COLORS[index % COLORS.length];
    burst.append(piece);

    const angle = (index / 24) * 2 * Math.PI;
    const distance = 45 + Math.random() * 75;
    const x = Math.cos(angle) * distance;
    const y = Math.sin(angle) * distance;
    const spin = (index % 2 === 0 ? 1 : -1) * (150 + Math.random() * 190);

    return piece.animate(
      [
        { transform: "translate(0, 0)", opacity: 1 },
        { transform: `translate(${x}px, ${y - 45}px) rotate(${spin / 2}deg)`, offset: 0.45 },
        { transform: `translate(${x * 1.3}px, ${y + 90}px) rotate(${spin}deg)`, opacity: 0 },
      ],
      { duration: 650 + Math.random() * 220 },
    ).finished;
  });
  void Promise.allSettled(animations).then(() => burst.remove());
}
