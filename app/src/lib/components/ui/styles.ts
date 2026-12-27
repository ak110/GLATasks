export const UI_LAYERS = {
  header: "z-10",
  menu: "z-20",
  banner: "z-40",
  dialog: "z-50",
  notification: "z-[60]",
} as const;

export const FAVICON_BADGE_COLOR = "#c9372c";

export const menuFrameClass = `absolute top-full right-0 min-w-max rounded-block border border-line bg-surface py-1 text-left text-body shadow-overlay ${UI_LAYERS.menu}`;
export const menuItemClass =
  "block w-full cursor-pointer px-4 py-1.5 text-left hover:bg-hover focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:text-hint";
export const menuDangerItemClass =
  "block w-full cursor-pointer px-4 py-1.5 text-left text-danger hover:bg-danger-quiet focus-visible:-outline-offset-2 disabled:cursor-default disabled:text-hint disabled:hover:bg-transparent";

export const nameAreaClass = "min-w-0 flex-1 wrap-anywhere";
export const actionAreaClass = "shrink-0";

export const pageTitleClass = "text-2xl font-bold text-body";
export const sectionTitleClass = "text-xl font-bold text-body";
export const subsectionTitleClass = "text-base font-semibold text-body";

export const cardClass = "rounded-block border border-line bg-surface p-4";
export const rowCardClass = "rounded-control border border-line px-3 py-2";

export const comparedTextClass =
  "rounded-control border border-line bg-page p-2 wrap-anywhere whitespace-pre-wrap";

export const inputClass =
  "min-h-9.5 rounded-control border border-control bg-surface px-2 py-1.5 text-base text-body focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus placeholder:text-hint disabled:cursor-not-allowed disabled:opacity-50";
export const labelTextClass = "cursor-pointer text-base font-medium text-body";
export const fieldLabelClass = `mb-1 block ${labelTextClass}`;
export const sideFieldsClass =
  "grid gap-x-2 gap-y-3 @sm:grid-cols-[3rem_minmax(0,1fr)]";
export const sideFieldClass = "grid gap-1 @sm:contents @sm:[&>label]:pt-1.75";
export const inlineFieldsClass = "flex flex-wrap items-center gap-3";
export const inlineFieldClass = "flex items-center gap-1.5 whitespace-nowrap";
export const choiceLabelClass =
  "flex cursor-pointer items-center gap-2 text-base text-body";
export const choiceInputClass =
  "size-4 shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50";

export const leadTextClass = "text-base text-sub";
export const hintTextClass = "text-sm text-hint";
export const errorTextClass = "text-base text-danger";
export const errorToneClass = "border-danger/30 bg-danger-quiet text-danger";
export const errorBoxClass = `rounded-control border p-3 text-base ${errorToneClass}`;
export const emptyTextClass = "p-4 text-center text-base text-sub";
export const linkClass = "text-base text-primary underline";

export const tableClass = "w-full table-fixed text-left text-base";
export const stackedTableClass = `${tableClass} stacked-table`;
export const tableHeadClass = "border-b border-line text-sub";
export const tableRowClass = "border-b border-line text-body last:border-0";
export const chipClass =
  "inline-flex max-w-full items-center gap-1 rounded-chip px-1.5 py-0.5 text-sm leading-tight wrap-anywhere";
