import { activeUserOptions, listTasks } from "@services/projects";
import { hasPermission } from "@services/rbac";
import { NewTask, TaskBoard, type BoardTask } from "@/components/task-board";
import { toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";

export default async function MyTasksPage() {
  const user = await requireUser("tasks.read");
  const [tasks, users] = await Promise.all([listTasks(db, user, { assigneeId: user.id }), activeUserOptions(db)]);
  const canWrite = hasPermission(user, "tasks.write");
  const people = users.map((u) => ({ value: u.id, label: u.name ?? u.email }));
  return (
    <>
      {canWrite && <div className="mb-4 flex justify-end"><NewTask people={people} /></div>}
      <TaskBoard tasks={toClient(tasks) as unknown as BoardTask[]} canWrite={canWrite} people={people} showProject />
    </>
  );
}
