export function taskTextColor(status: string, notes = false): string {
  if (status === "archived")
    return "text-gray-600 dark:text-gray-300 dark:[&_a]:text-blue-300";
  if (status === "completed") return "text-gray-400 dark:text-gray-500";
  return notes ? "text-gray-500 dark:text-gray-400" : "dark:text-gray-100";
}
