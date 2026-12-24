export const UI_LAYERS = {
  header: "z-10",
  menu: "z-20",
  banner: "z-40",
  dialog: "z-50",
  notification: "z-[60]",
} as const;

export const FAVICON_BADGE_COLOR = "#ef4444";

export const menuFrameClass = `absolute top-full right-0 min-w-max rounded border border-gray-200 bg-white py-1 text-left shadow-lg dark:border-gray-600 dark:bg-gray-800 ${UI_LAYERS.menu}`;
export const menuItemClass =
  "block w-full cursor-pointer px-4 py-1.5 text-left hover:bg-gray-100 disabled:cursor-not-allowed disabled:text-gray-400 dark:text-gray-100 dark:hover:bg-gray-700 dark:disabled:text-gray-500";
export const menuBlueItemClass =
  "block w-full cursor-pointer px-4 py-1.5 text-left text-blue-600 hover:bg-gray-100 dark:text-blue-400 dark:hover:bg-gray-700";
export const menuDangerItemClass =
  "block w-full cursor-pointer px-4 py-1.5 text-left text-red-600 hover:bg-red-50 disabled:cursor-default disabled:text-gray-400 disabled:hover:bg-transparent dark:text-red-400 dark:hover:bg-red-900/30 dark:disabled:text-gray-500";

export const nameAreaClass = "min-w-0 flex-1 wrap-anywhere";
export const actionAreaClass = "shrink-0";

export const pageTitleClass =
  "text-xl font-bold text-gray-800 dark:text-gray-100";
export const sectionTitleClass =
  "text-lg font-bold text-gray-800 dark:text-gray-100";
export const subsectionTitleClass = "text-base font-semibold";

export const cardClass =
  "rounded border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
export const rowCardClass =
  "rounded border border-gray-200 px-3 py-2 dark:border-gray-600";

export const comparedTextClass =
  "rounded border border-gray-200 bg-gray-50 p-2 wrap-anywhere whitespace-pre-wrap dark:border-gray-600 dark:bg-gray-700";

export const inputClass =
  "min-h-9.5 rounded border border-gray-300 bg-white px-2 py-1.5 text-base text-gray-800 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100";
export const labelTextClass =
  "cursor-pointer text-base font-medium text-gray-700 dark:text-gray-200";
export const fieldLabelClass = `mb-1 block ${labelTextClass}`;
export const sideFieldsClass =
  "grid gap-3 @sm:grid-cols-[4rem_minmax(0,1fr)] @sm:items-center";
export const sideFieldClass = "grid gap-1 @sm:contents";
export const choiceLabelClass =
  "flex cursor-pointer items-center gap-2 text-base text-gray-700 dark:text-gray-200";
export const choiceInputClass =
  "size-4 shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50";

export const leadTextClass = "text-base text-gray-600 dark:text-gray-300";
export const hintTextClass = "text-sm text-gray-600 dark:text-gray-300";
export const errorTextClass = "text-base text-red-600 dark:text-red-400";
export const errorToneClass =
  "border-red-300 bg-red-50 text-red-700 dark:border-red-700 dark:bg-red-950 dark:text-red-200";
export const errorBoxClass = `rounded border p-3 text-base ${errorToneClass}`;
export const emptyTextClass =
  "p-4 text-center text-base text-gray-600 dark:text-gray-300";
export const linkClass = "text-base text-blue-600 underline dark:text-blue-400";

export const tableClass = "w-full table-fixed text-left text-base";
export const tableHeadClass =
  "border-b border-gray-200 text-gray-600 dark:border-gray-700 dark:text-gray-300";
export const tableRowClass =
  "border-b border-gray-200 text-gray-800 last:border-0 dark:border-gray-700 dark:text-gray-100";
export const chipClass =
  "inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-sm leading-tight wrap-anywhere";
