export const TASK_STATUSES = Object.freeze(['Pending', 'In Progress', 'Completed']);

export function getEffectiveTaskStatus(task, now = new Date()) {
  if (task.status === 'Completed') return 'Completed';
  if (TASK_STATUSES.includes(task.status) && task.dueDate instanceof Date && task.dueDate < now) {
    return 'Overdue';
  }
  return task.status;
}
