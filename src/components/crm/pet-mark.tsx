import { Icon } from "./icons";

/** A pet's round mark in lists and headers: a paw, where a person has their initials. */
export function PetMark({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const dims = size === "lg" ? "size-14" : size === "sm" ? "size-7" : "size-9";
  const icon = size === "lg" ? "size-7" : size === "sm" ? "size-3.5" : "size-[18px]";
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full bg-mint/25 text-[#135c62] ${dims}`}>
      <Icon name="paw" className={icon} />
    </span>
  );
}
