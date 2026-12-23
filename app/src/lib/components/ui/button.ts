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
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500";
const bannerFocusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

const variantClasses: Record<ButtonVariant, string> = {
  primary: `border-transparent bg-blue-600 text-white hover:bg-blue-700 ${focusRing}`,
  secondary: `border-gray-300 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700 ${focusRing}`,
  danger: `border-transparent bg-red-600 text-white hover:bg-red-700 ${focusRing}`,
  banner: `border-white bg-white text-blue-700 hover:bg-blue-50 dark:bg-blue-100 dark:hover:bg-white ${bannerFocusRing}`,
  bannerSecondary: `border-white text-white hover:bg-blue-700 dark:hover:bg-blue-800 ${bannerFocusRing}`,
  timerStart: `border-transparent bg-green-100 text-green-700 hover:bg-green-200 ${focusRing}`,
  timerPause: `border-transparent bg-yellow-100 text-yellow-700 hover:bg-yellow-200 ${focusRing}`,
  timerAdjust: `border-transparent bg-blue-50 text-blue-600 hover:bg-blue-100 hover:text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 dark:hover:bg-blue-900/50 ${focusRing}`,
};

const sizeClasses: Record<ButtonSize, string> = {
  md: "px-3 py-1.5",
  // 画面やダイアログの作業を終える確定・取り消しを押しやすくする
  lg: "px-6 py-2",
};

/** `<label>`など`Button.svelte`を使えない要素を、同じ見た目にするためのクラスを返す。 */
export function buttonClass(
  variant: ButtonVariant,
  size: ButtonSize = "md",
): string {
  return `cursor-pointer rounded border text-base disabled:cursor-not-allowed disabled:opacity-50 ${sizeClasses[size]} ${variantClasses[variant]}`;
}
