export function taskTextColor(status: string, notes = false): string {
  if (status === "archived") return "text-sub";
  return notes || status === "completed" ? "text-hint" : "text-body";
}
