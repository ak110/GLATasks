export const draftKeys = {
  taskAdd: (listId: number) => `task-add:${listId}`,
  taskAttachments: (taskId: number) => `task-attachments:${taskId}`,
  taskEdit: (taskId: number) => `task-edit:${taskId}`,
  scheduleAdd: (listId: number) => `schedule-add:${listId}`,
  scheduleEdit: (scheduleId: number) => `schedule-edit:${scheduleId}`,
  timerAdd: (ephemeral: boolean) =>
    ephemeral ? "timer-add-ephemeral" : "timer-add",
  timerEdit: (timerId: number) => `timer-edit:${timerId}`,
  recordAdd: "calorie-record-add",
  recordEdit: (recordId: number) => `calorie-record-edit:${recordId}`,
  itemAdd: "calorie-item-add",
  itemEdit: (itemId: number) => `calorie-item-edit:${itemId}`,
  autoRecordAdd: "calorie-auto-record-add",
  autoRecordEdit: (autoRecordId: number) =>
    `calorie-auto-record-edit:${autoRecordId}`,
  failedRecords: "calorie-record-failed",
  failedItems: "calorie-item-failed",
  failedAutoRecords: "calorie-auto-record-failed",
  translateSource: "translate-source",
};
