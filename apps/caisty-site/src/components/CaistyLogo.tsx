/** Official Caisty symbol (orange layered C). Wordmarks live at call sites. */
import symbolUrl from "../assets/brand/caisty-symbol.svg";

export type CaistyLogoProps = {
  className?: string;
};

export function CaistyLogo({ className }: CaistyLogoProps) {
  return (
    <img
      src={symbolUrl}
      alt="Caisty"
      draggable={false}
      className={["block shrink-0 object-contain", className].filter(Boolean).join(" ")}
    />
  );
}
