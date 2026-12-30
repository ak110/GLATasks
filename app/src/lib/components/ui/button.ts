export type ButtonVariant =
  | "primary"
  | "secondary"
  | "danger"
  | "banner"
  | "bannerSecondary"
  | "timerStart"
  | "timerPause"
  | "timerAdjust";
export type ButtonSize = "md" | "lg";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const bannerFocusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-primary";

const variantClasses: Record<ButtonVariant, string> = {
  primary: `border-transparent bg-primary text-on-primary hover:bg-primary-hover ${focusRing}`,
  secondary: `border-transparent bg-button text-body hover:bg-button-hover ${focusRing}`,
  danger: `border-transparent bg-danger-fill text-on-danger hover:bg-danger-fill-hover ${focusRing}`,
  banner: `border-transparent bg-surface text-primary hover:bg-primary-quiet ${bannerFocusRing}`,
  bannerSecondary: `border-current text-on-primary hover:bg-primary-hover ${bannerFocusRing}`,
  timerStart: `border-transparent bg-success-quiet text-success hover:bg-success/15 ${focusRing}`,
  timerPause: `border-transparent bg-warning-quiet text-warning hover:bg-warning/15 ${focusRing}`,
  timerAdjust: `border-transparent bg-primary-quiet text-primary hover:bg-primary/15 hover:text-primary-hover ${focusRing}`,
};

const sizeClasses: Record<ButtonSize, string> = {
  md: "px-3 py-1.5",
  lg: "px-6 py-2",
};

export function buttonClass(
  variant: ButtonVariant,
  size: ButtonSize = "md",
): string {
  return `inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-control border text-base font-medium disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:not-focus-visible:opacity-50 ${sizeClasses[size]} ${variantClasses[variant]}`;
}

export const filePickerClass = `${buttonClass("secondary")} has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus has-aria-disabled:cursor-not-allowed has-aria-disabled:not-has-focus-visible:opacity-50`;

export function blockBusyClick(event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();
}
